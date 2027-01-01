import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LeadsetsApi } from '../credentials/LeadsetsApi.credentials';
import { buildEnrichPersonBody, buildPersonSearchBody } from '../nodes/Leadsets/resources/person';
import { buildCompanySearchBody } from '../nodes/Leadsets/resources/company';
import { batchEmails } from '../nodes/Leadsets/resources/email';
import { simplifyCompany, simplifyPerson } from '../nodes/Leadsets/shared/output';
import { toList } from '../nodes/Leadsets/shared/utils';
import { fail, fakeContext, ok, people, person, run } from './helpers';

vi.mock('n8n-workflow', async (importOriginal) => {
	const actual = await importOriginal<typeof import('n8n-workflow')>();
	return { ...actual, sleep: vi.fn(async () => {}) };
});

const sleepMock = vi.mocked(sleep);
beforeEach(() => sleepMock.mockClear());

const API = 'https://api.leadsets.ai/v1';

// ---- Request bodies ------------------------------------------------------------------------

describe('request bodies', () => {
	it('splits comma lists and sends only set fields for person search', () => {
		const body = buildPersonSearchBody(
			{ title: 'VP Sales, Head of Growth ,', country: 'US', employees: ' 50-200 ', seniority: ['vp'], industry: '' },
			{ includeCompany: false, maxAgeDays: 0 },
		);
		expect(body).toEqual({
			title: ['VP Sales', 'Head of Growth'],
			country: ['US'],
			employees: '50-200',
			seniority: ['vp'],
			include_company: false,
		});
	});

	it('never sends include_emails false next to has_verified_email', () => {
		expect(buildPersonSearchBody({ hasVerifiedEmail: true }, { includeEmails: false })).toEqual({
			has_verified_email: true,
		});
		expect(buildPersonSearchBody({}, { includeEmails: true })).toEqual({ include_emails: true });
	});

	it('builds the company search body', () => {
		expect(
			buildCompanySearchBody(
				{ keywords: 'lead generation, appointment setting', technology: 'hubspot', domain: 'quillford.io' },
				{ excludeStale: true, prompt: '' },
			),
		).toEqual({
			keywords: ['lead generation', 'appointment setting'],
			technology: ['hubspot'],
			domain: ['quillford.io'],
			exclude_stale: true,
		});
	});

	it('validates the person enrich identifier before calling', () => {
		expect(buildEnrichPersonBody('linkedinUrl', { linkedinUrl: 'https://quillford.io' }, {})).toMatch(/LinkedIn profile/);
		expect(buildEnrichPersonBody('email', { email: 'not-an-email' }, {})).toMatch(/Work Email/);
		expect(buildEnrichPersonBody('nameAndDomain', { fullName: 'Maya Chen' }, {})).toMatch(/Company Domain/);
		expect(
			buildEnrichPersonBody('nameAndDomain', { fullName: 'Maya Chen', companyDomain: 'quillford.io' }, { includePersonalEmail: true }),
		).toEqual({ full_name: 'Maya Chen', company_domain: 'quillford.io', include_personal_email: true });
	});

	it('toList handles strings, arrays and empties', () => {
		expect(toList(' a , b,, c ')).toEqual(['a', 'b', 'c']);
		expect(toList(['x', ' '])).toEqual(['x']);
		expect(toList('')).toBeUndefined();
		expect(toList(undefined)).toBeUndefined();
	});
});

// ---- Paging -----------------------------------------------------------------------------------

describe('search paging', () => {
	const params = (extra: Record<string, unknown>) => ({
		resource: 'person',
		operation: 'getAll',
		filters: { title: 'VP Sales' },
		options: {},
		output: 'raw',
		...extra,
	});

	it('Return All follows the cursor across 3 pages and stops on a null cursor', async () => {
		const { ctx, calls } = fakeContext({
			params: params({ returnAll: true }),
			responses: [
				ok({ items: people(0, 100), next_cursor: 'c_1' }),
				ok({ items: people(100, 100), next_cursor: 'c_2' }),
				ok({ items: people(200, 40), next_cursor: null }),
			],
		});
		const out = await run(ctx);
		expect(out).toHaveLength(240);
		expect(calls.map((c) => c.body?.limit)).toEqual([100, 100, 100]);
		expect(calls.map((c) => c.body?.cursor)).toEqual([undefined, 'c_1', 'c_2']);
		expect(calls.every((c) => c.url === `${API}/people/search` && c.method === 'POST')).toBe(true);
		// Only the cursor changes between pages.
		expect(calls.map((c) => c.body?.title)).toEqual([['VP Sales'], ['VP Sales'], ['VP Sales']]);
		// One key per page, every page has one.
		const keys = calls.map((c) => c.headers['Idempotency-Key']);
		expect(new Set(keys).size).toBe(3);
		expect(out.every((o) => o.pairedItem && (o.pairedItem as { item: number }).item === 0)).toBe(true);
	});

	it('a Limit across pages asks the last page only for what is left', async () => {
		const { ctx, calls } = fakeContext({
			params: params({ returnAll: false, limit: 250 }),
			responses: [
				ok({ items: people(0, 100), next_cursor: 'c_1' }),
				ok({ items: people(100, 100), next_cursor: 'c_2' }),
				ok({ items: people(200, 50), next_cursor: 'c_3' }),
			],
		});
		const out = await run(ctx);
		expect(out).toHaveLength(250);
		expect(calls.map((c) => c.body?.limit)).toEqual([100, 100, 50]);
	});

	it('a Limit smaller than a page is one call for exactly that many', async () => {
		const { ctx, calls } = fakeContext({
			params: params({ returnAll: false, limit: 7 }),
			responses: [ok({ items: people(0, 7), next_cursor: 'c_1' })],
		});
		const out = await run(ctx);
		expect(out).toHaveLength(7);
		expect(calls).toHaveLength(1);
		expect(calls[0].body?.limit).toBe(7);
	});

	it('keeps asking only for the remainder when the API returns short pages (Free plan, 10 per call)', async () => {
		const { ctx, calls } = fakeContext({
			params: params({ returnAll: false, limit: 25 }),
			responses: [
				ok({ items: people(0, 10), next_cursor: 'c_1' }),
				ok({ items: people(10, 10), next_cursor: 'c_2' }),
				ok({ items: people(20, 5), next_cursor: 'c_3' }),
			],
		});
		const out = await run(ctx);
		expect(out).toHaveLength(25);
		expect(calls.map((c) => c.body?.limit)).toEqual([25, 15, 5]);
	});

	it('stops paging when the usage window is used up and keeps the records already returned', async () => {
		const { ctx, calls, hints } = fakeContext({
			params: params({ returnAll: true }),
			responses: [ok({ items: people(0, 100), next_cursor: 'c_1', usage: { search_records_left_8h: 0 } })],
		});
		const out = await run(ctx);
		expect(out).toHaveLength(100);
		expect(calls).toHaveLength(1);
		expect(JSON.stringify(hints)).toContain('c_1');
	});

	it('returns pages already paid for when a later page hits a long rate limit', async () => {
		const { ctx, calls, hints } = fakeContext({
			params: params({ returnAll: true }),
			responses: [
				ok({ items: people(0, 100), next_cursor: 'c_1' }),
				fail(429, 'window_full', 'Search window is full.', { meter: 'search_records_8h', resets_at: '2026-12-07T18:00:00Z' }, { 'retry-after': '20000' }),
			],
		});
		const out = await run(ctx);
		expect(out).toHaveLength(100);
		expect(calls).toHaveLength(2);
		expect(JSON.stringify(hints)).toContain('2026-12-07T18:00:00Z');
	});

	it('count only returns one item with count and count_capped', async () => {
		const { ctx, calls } = fakeContext({
			params: params({ countOnly: true }),
			responses: [ok({ count: 10000, count_capped: true, request_id: 'req_1' })],
		});
		const out = await run(ctx);
		expect(out).toEqual([{ json: { count: 10000, count_capped: true }, pairedItem: { item: 0 } }]);
		expect(calls[0].body).toMatchObject({ count_only: true, title: ['VP Sales'] });
		expect(calls[0].body?.limit).toBeUndefined();
	});

	it('company search pages the same way', async () => {
		const company = (n: number) => ({ company_id: `c_${n}`, name: `Northwind ${n}`, domain: `northwind${n}.io` });
		const { ctx, calls } = fakeContext({
			params: { resource: 'company', operation: 'getAll', returnAll: false, limit: 120, filters: {}, options: {}, output: 'raw' },
			responses: [
				ok({ items: Array.from({ length: 100 }, (_, k) => company(k)), next_cursor: 'c_1' }),
				ok({ items: Array.from({ length: 20 }, (_, k) => company(100 + k)), next_cursor: null }),
			],
		});
		const out = await run(ctx);
		expect(out).toHaveLength(120);
		expect(calls.map((c) => [c.url, c.body?.limit, c.body?.cursor])).toEqual([
			[`${API}/companies/search`, 100, undefined],
			[`${API}/companies/search`, 20, 'c_1'],
		]);
	});
});

// ---- 404 not_found -----------------------------------------------------------------------------

describe('404 not_found is not a failure', () => {
	const notFound = () => fail(404, 'not_found', 'No match for that input. Nothing was counted.');

	it.each([
		['person enrich', { resource: 'person', operation: 'enrich', identifyBy: 'email', email: 'maya@quillford.io' }, '/people/enrich'],
		['company enrich', { resource: 'company', operation: 'enrich', identifyBy: 'domain', domain: 'quillford.io' }, '/companies/enrich'],
		['scrape website', { resource: 'company', operation: 'scrapeWebsite', domain: 'quillford.io', options: { maxPages: 1 } }, '/scrape/company'],
		['open roles', { resource: 'company', operation: 'getOpenRoles', domain: 'quillford.io', maxRoles: 25 }, '/scrape/jobs'],
	])('%s returns found: false', async (_name, p, path) => {
		const { ctx, calls } = fakeContext({ params: { options: {}, ...p }, responses: [notFound()] });
		const out = await run(ctx);
		expect(out).toEqual([{ json: { found: false, reason: 'not_found' }, pairedItem: { item: 0 } }]);
		expect(calls[0].url).toBe(`${API}${path}`);
		expect(calls).toHaveLength(1);
	});
});

// ---- 429 and retries ------------------------------------------------------------------------

describe('rate limits and retries', () => {
	const enrichParams = (options: Record<string, unknown> = {}) => ({
		resource: 'person',
		operation: 'enrich',
		identifyBy: 'linkedinUrl',
		linkedinUrl: 'https://www.linkedin.com/in/mayachen',
		output: 'raw',
		options,
	});

	it('429 window_full with a short Retry-After waits, then succeeds with the same Idempotency-Key', async () => {
		const { ctx, calls } = fakeContext({
			params: enrichParams(),
			responses: [
				fail(429, 'window_full', 'Enrichment window is full.', { meter: 'enrich_records_8h', resets_at: '2026-12-07T10:00:05Z' }, { 'retry-after': '2' }),
				ok({ person: person(1), matched_by: 'linkedin_url', usage: {}, request_id: 'req_2' }),
			],
		});
		const out = await run(ctx);
		expect(sleepMock).toHaveBeenCalledWith(2000);
		expect(calls).toHaveLength(2);
		const [a, b] = calls.map((c) => c.headers['Idempotency-Key']);
		expect(a).toBeTruthy();
		expect(a).toBe(b);
		expect(out[0].json.person_id).toBe('p_1');
		expect(out[0].json.matched_by).toBe('linkedin_url');
	});

	it('429 too_many_concurrent backs off past Max Retries until a slot frees up', async () => {
		const busy = () => fail(429, 'too_many_concurrent', 'Too many searches running at once. Your plan allows 3.', {}, { 'retry-after': '1' });
		const { ctx, calls } = fakeContext({
			params: enrichParams({ maxRetries: 1 }),
			responses: [busy(), busy(), busy(), busy(), busy(), busy(), ok({ person: person(1), matched_by: 'linkedin_url' })],
		});
		const out = await run(ctx);
		expect(out[0].json.person_id).toBe('p_1');
		expect(calls).toHaveLength(7);
		expect(new Set(calls.map((c) => c.headers['Idempotency-Key'])).size).toBe(1);
		const waits = sleepMock.mock.calls.map((c) => Math.floor((c[0] as number) / 1000));
		expect(waits).toEqual([1, 2, 4, 8, 15, 15]);
	});

	it('429 too_many_concurrent gives up after its own wait budget', async () => {
		const { ctx, calls } = fakeContext({
			params: enrichParams(),
			responses: () => fail(429, 'too_many_concurrent', 'Too many searches running at once. Your plan allows 3.', {}, { 'retry-after': '1' }),
		});
		const err = await run(ctx).catch((e) => e);
		expect(err.message).toBe('Too many Leadsets searches are running at once');
		expect(calls).toHaveLength(13);
	});

	it('429 with a Retry-After above the max wait throws with resets_at and does not wait', async () => {
		const { ctx, calls } = fakeContext({
			params: enrichParams({ maxWaitSeconds: 60 }),
			responses: [
				fail(429, 'window_full', 'Enrichment window is full.', { meter: 'enrich_records_8h', resets_at: '2026-12-07T18:00:00Z' }, { 'retry-after': '20000' }),
			],
		});
		const err = await run(ctx).catch((e) => e);
		expect(err).toBeInstanceOf(NodeApiError);
		expect(err.message).toContain('2026-12-07T18:00:00Z');
		expect(err.description).toContain('20000 seconds');
		expect(err.description).toContain('req_test123');
		expect(sleepMock).not.toHaveBeenCalled();
		expect(calls).toHaveLength(1);
	});

	it('429 weekly_limit throws without waiting', async () => {
		const { ctx, calls } = fakeContext({
			params: enrichParams(),
			responses: [
				fail(429, 'weekly_limit', 'Weekly enrichment limit reached.', { meter: 'enrich_records_week', resets_at: '2026-12-10T00:00:00Z' }, { 'retry-after': '30' }),
			],
		});
		const err = await run(ctx).catch((e) => e);
		expect(err.message).toBe('Weekly limit reached. Resume after 2026-12-10T00:00:00Z.');
		expect(sleepMock).not.toHaveBeenCalled();
		expect(calls).toHaveLength(1);
	});

	it('Retry On Rate Limit off throws on the first 429', async () => {
		const { ctx, calls } = fakeContext({
			params: enrichParams({ retryOnRateLimit: false }),
			responses: [fail(429, 'window_full', 'Enrichment window is full.', {}, { 'retry-after': '2' })],
		});
		await expect(run(ctx)).rejects.toBeInstanceOf(NodeApiError);
		expect(calls).toHaveLength(1);
	});

	it.each([500, 503])('%s retries with the same key, then stops after Max Retries', async (status) => {
		const type = status === 500 ? 'internal_error' : 'unavailable';
		const { ctx, calls } = fakeContext({
			params: enrichParams({ maxRetries: 3 }),
			responses: () => fail(status, type, 'Temporarily unavailable.'),
		});
		const err = await run(ctx).catch((e) => e);
		expect(err).toBeInstanceOf(NodeApiError);
		expect(err.message).toBe('Leadsets is temporarily unavailable');
		expect(calls).toHaveLength(4);
		expect(new Set(calls.map((c) => c.headers['Idempotency-Key'])).size).toBe(1);
		const waits = sleepMock.mock.calls.map((c) => c[0] as number);
		expect(waits).toHaveLength(3);
		[1000, 2000, 4000].forEach((base, k) => {
			expect(waits[k]).toBeGreaterThanOrEqual(base);
			expect(waits[k]).toBeLessThan(base + 500);
		});
	});

	it('a 502 from the gateway (HTML body) is retried and reads as temporarily unavailable', async () => {
		const html = { statusCode: 502, body: '<html><head><title>502 Bad Gateway</title></head></html>', headers: {} };
		const { ctx, calls } = fakeContext({ params: enrichParams({ maxRetries: 1 }), responses: [html, html] });
		const err = await run(ctx).catch((e) => e);
		expect(calls).toHaveLength(2);
		expect(err.message).toBe('Leadsets is temporarily unavailable');
		expect(err.httpCode).toBe('502');
	});

	it('503 uses Retry-After when present and succeeds', async () => {
		const { ctx } = fakeContext({
			params: enrichParams(),
			responses: [fail(503, 'unavailable', 'Busy.', {}, { 'retry-after': '30' }), ok({ person: person(1), matched_by: 'email' })],
		});
		await run(ctx);
		expect(sleepMock).toHaveBeenCalledWith(30000);
	});

	it('409 "still running" waits and retries with the same key; other 409s do not', async () => {
		const running = fakeContext({
			params: enrichParams(),
			responses: [
				fail(409, 'idempotency_conflict', 'A request with this Idempotency-Key is still running. Retry shortly.'),
				ok({ person: person(1), matched_by: 'linkedin_url' }),
			],
		});
		await run(running.ctx);
		expect(running.calls).toHaveLength(2);
		expect(running.calls[0].headers['Idempotency-Key']).toBe(running.calls[1].headers['Idempotency-Key']);

		const conflict = fakeContext({
			params: enrichParams(),
			responses: [fail(409, 'idempotency_conflict', 'This Idempotency-Key was used with a different body.')],
		});
		await expect(run(conflict.ctx)).rejects.toBeInstanceOf(NodeApiError);
		expect(conflict.calls).toHaveLength(1);
	});

	it('never retries 400, 401, 402 or 403', async () => {
		for (const [status, type] of [
			[400, 'invalid_request'],
			[401, 'unauthorized'],
			[402, 'free_records_exhausted'],
			[403, 'forbidden'],
		] as const) {
			const { ctx, calls } = fakeContext({ params: enrichParams(), responses: () => fail(status, type, 'No.') });
			await expect(run(ctx)).rejects.toBeInstanceOf(NodeApiError);
			expect(calls).toHaveLength(1);
		}
		expect(sleepMock).not.toHaveBeenCalled();
	});
});

// ---- Error messages ----------------------------------------------------------------------------

describe('error messages', () => {
	const call = async (res: ReturnType<typeof fail>, p: Record<string, unknown> = {}) => {
		const { ctx } = fakeContext({
			params: { resource: 'company', operation: 'enrich', identifyBy: 'domain', domain: 'quillford.io', options: {}, ...p },
			responses: [res],
		});
		return run(ctx).catch((e) => e);
	};

	it('401 tells the user to check the key', async () => {
		const err = await call(fail(401, 'unauthorized', 'This API key was revoked.'));
		expect(err.message).toBe('The Leadsets API key was not accepted');
		expect(err.description).toContain('This API key was revoked.');
		expect(err.description).toContain('Leadsets API credential');
		expect(err.description).toContain('req_test123');
		expect(err.httpCode).toBe('401');
	});

	it('402 free_records_exhausted names the free meter', async () => {
		const err = await call(fail(402, 'free_records_exhausted', 'The 100 free search records are used up.', { meter: 'free_search_records' }));
		expect(err.message).toBe('The free plan has used up the 100 free search records');
		expect(err.description).toContain('one-time');
	});

	it('402 scrape_units_exhausted points to Billing', async () => {
		const err = await call(fail(402, 'scrape_units_exhausted', 'No scrape units left.'), {
			operation: 'scrapeWebsite',
			options: { maxPages: 1 },
		});
		expect(err.message).toBe('No scrape units left');
		expect(err.description).toContain('Billing');
		expect(err.description).toContain('next billing month');
	});

	it('402 scrape_units_exhausted on Free links to plans', async () => {
		const err = await call(
			fail(402, 'scrape_units_exhausted', 'The 50 free scrape units are used up.', { meter: 'scrape_units', upgrade_url: 'https://www.leadsets.ai/pricing' }),
			{ operation: 'getOpenRoles', maxRoles: 25 },
		);
		expect(err.message).toBe('No scrape units left');
		expect(err.description).toContain('https://www.leadsets.ai/pricing');
		expect(err.description).not.toContain('Billing');
	});

	it('403 shows upgrade_url when the plan does not allow a call, and the access level otherwise', async () => {
		const free = await call(
			fail(403, 'forbidden', 'This is not available on your plan.', { upgrade_url: 'https://www.leadsets.ai/pricing' }),
			{ operation: 'getOpenRoles', maxRoles: 25 },
		);
		expect(free.description).toContain('https://www.leadsets.ai/pricing');
		const readOnly = await call(fail(403, 'forbidden', 'This key is read only. enrich_company needs a key with data access.'));
		expect(readOnly.description).toContain('full or data access');
	});

	it('400 names the field', async () => {
		const err = await call(fail(400, 'invalid_request', 'employees: "lots" is not a range.', { param: 'employees' }));
		expect(err.message).toContain('employees');
		expect(err.description).toContain("'employees'");
	});

	it('Continue On Fail outputs the message and keeps going', async () => {
		const { ctx } = fakeContext({
			params: { resource: 'company', operation: 'enrich', identifyBy: 'domain', domain: 'quillford.io', options: {}, output: 'raw' },
			items: [{ json: {} }, { json: {} }],
			responses: [fail(401, 'unauthorized', 'Invalid API key.'), ok({ company: { company_id: 'c_1', name: 'Quillford' } })],
			continueOnFail: true,
		});
		const out = await run(ctx);
		expect(out[0]).toEqual({ json: { error: 'The Leadsets API key was not accepted' }, pairedItem: { item: 0 } });
		expect(out[1].json.company_id).toBe('c_1');
		expect(out[1].pairedItem).toEqual({ item: 1 });
	});

	it('input validation uses NodeOperationError and makes no call', async () => {
		const { ctx, calls } = fakeContext({
			params: { resource: 'person', operation: 'enrich', identifyBy: 'linkedinUrl', linkedinUrl: 'quillford.io', options: {} },
			responses: [],
		});
		await expect(run(ctx)).rejects.toBeInstanceOf(NodeOperationError);
		expect(calls).toHaveLength(0);
	});
});

// ---- Email verify batching ---------------------------------------------------------------------

describe('email verify', () => {
	it('batchEmails groups unique emails by 100', () => {
		const emails = Array.from({ length: 250 }, (_, k) => `user${k}@quillford.io`);
		expect(batchEmails(emails).map((b) => b.length)).toEqual([100, 100, 50]);
		expect(batchEmails(['a@x.io', 'a@x.io', 'b@x.io'])).toEqual([['a@x.io', 'b@x.io']]);
	});

	it('250 items become 3 calls (100, 100, 50) and map back by lower-cased email', async () => {
		const items = Array.from({ length: 250 }, (_, k) => ({ json: { email: k === 3 ? 'User3@Quillford.IO' : `user${k}@quillford.io` } }));
		const { ctx, calls } = fakeContext({
			params: (i) => ({ resource: 'email', operation: 'verify', email: items[i].json.email, options: {} }),
			items,
			responses: (call) => {
				const emails = (call.body?.emails as string[]) ?? [call.body?.email as string];
				return ok({
					results: emails.map((e) =>
						e === 'user249@quillford.io'
							? { email: e, status: null, confidence: null, checked_at: null, mx_provider: null, reason: 'not_checked: limit reached' }
							: { email: e, status: e.endsWith('7@quillford.io') ? 'catch_all' : 'verified', confidence: 0.9, checked_at: '2026-12-07T10:00:00Z', mx_provider: 'google' },
					),
					summary: {},
					usage: { enrich_records_counted: emails.length },
					request_id: 'req_v',
				});
			},
		});
		const out = await run(ctx);
		expect(calls.map((c) => (c.body?.emails as string[]).length)).toEqual([100, 100, 50]);
		expect(calls.every((c) => c.url === `${API}/emails/verify` && typeof c.headers['Idempotency-Key'] === 'string')).toBe(true);
		expect(out).toHaveLength(250);
		expect(out.map((o) => (o.pairedItem as { item: number }).item)).toEqual(items.map((_, k) => k));
		expect(out[3].json).toMatchObject({ email: 'user3@quillford.io', status: 'verified' });
		expect(out[7].json.status).toBe('catch_all');
		expect(out[249].json).toMatchObject({ status: null, reason: 'not_checked: limit reached' });
	});

	it('a single email is sent as email, and empty emails pass through without a call', async () => {
		const items = [{ json: { email: 'maya@quillford.io' } }, { json: { email: '' } }];
		const { ctx, calls } = fakeContext({
			params: (i) => ({ resource: 'email', operation: 'verify', email: items[i].json.email, options: {} }),
			items,
			responses: [ok({ results: [{ email: 'maya@quillford.io', status: 'invalid', confidence: 0, checked_at: null, mx_provider: null }] })],
		});
		const out = await run(ctx);
		expect(calls).toHaveLength(1);
		expect(calls[0].body).toEqual({ email: 'maya@quillford.io' });
		expect(out[0].json.status).toBe('invalid');
		expect(out[1].json).toMatchObject({ status: null, reason: 'no_email' });
	});

	it('503 on verify retries with the same key', async () => {
		const items = [{ json: { email: 'maya@quillford.io' } }];
		const { ctx, calls } = fakeContext({
			params: { resource: 'email', operation: 'verify', email: 'maya@quillford.io', options: {} },
			items,
			responses: [
				fail(503, 'unavailable', 'Email verification is temporarily unavailable. Nothing was counted.', {}, { 'retry-after': '30' }),
				ok({ results: [{ email: 'maya@quillford.io', status: 'verified', confidence: 0.95, checked_at: null, mx_provider: null }] }),
			],
		});
		await run(ctx);
		expect(calls[0].headers['Idempotency-Key']).toBe(calls[1].headers['Idempotency-Key']);
	});
});

// ---- Other operations --------------------------------------------------------------------------

describe('other operations', () => {
	it('get usage is a GET with no Idempotency-Key and returns the body as is', async () => {
		const usage = { plan: 'solo', enrich: { records_8h: [10, 1000] }, concurrent_searches: [0, 3], scrape_units: 0, scraping: true };
		const { ctx, calls } = fakeContext({ params: { resource: 'account', operation: 'getUsage', options: {} }, responses: [ok(usage)] });
		const out = await run(ctx);
		expect(calls[0]).toMatchObject({ method: 'GET', url: `${API}/usage`, credential: 'leadsetsApi' });
		expect(calls[0].headers['Idempotency-Key']).toBeUndefined();
		expect(calls[0].headers['X-Leadsets-Client']).toBe('n8n');
		expect(calls[0].body).toBeUndefined();
		expect(out[0].json).toEqual(usage);
	});

	it('every paid POST sends an Idempotency-Key and the client header', async () => {
		const { ctx, calls } = fakeContext({
			params: { resource: 'company', operation: 'scrapeWebsite', domain: 'quillford.io', options: { maxPages: 3 }, output: 'simplified' },
			responses: [
				ok({
					domain: 'quillford.io',
					url: 'https://quillford.io/',
					name: 'Quillford',
					description: 'Demo',
					headings: [],
					key_links: {},
					social: {},
					pages: [{ url: 'https://quillford.io/', title: 'Quillford', description: 'Demo', text: 'long text' }],
					units_used: 1,
					usage: { scrape_units_counted: 1 },
					request_id: 'req_s',
				}),
			],
		});
		const out = await run(ctx);
		expect(calls[0].body).toEqual({ domain: 'quillford.io', max_pages: 3 });
		expect(calls[0].headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
		expect(calls[0].headers['X-Leadsets-Client']).toBe('n8n');
		expect(out[0].json.pages).toEqual([{ url: 'https://quillford.io/', title: 'Quillford' }]);
		expect(JSON.stringify(out[0].json)).not.toContain('long text');
	});

	it('scrape website reads 1 page when Max Pages is not set in Options', async () => {
		const { ctx, calls } = fakeContext({
			params: { resource: 'company', operation: 'scrapeWebsite', domain: 'quillford.io', options: {}, output: 'raw' },
			responses: [ok({ domain: 'quillford.io', pages: [], units_used: 1, request_id: 'req_s1' })],
		});
		await run(ctx);
		expect(calls[0].body).toEqual({ domain: 'quillford.io', max_pages: 1 });
	});

	it('open roles outputs one item per job with the company context', async () => {
		const { ctx, calls } = fakeContext({
			params: { resource: 'company', operation: 'getOpenRoles', domain: 'quillford.io', maxRoles: 10, options: { maxPages: 2 } },
			responses: [
				ok({
					domain: 'quillford.io',
					company: 'Quillford',
					careers_url: 'https://quillford.io/careers',
					jobs: [
						{ title: 'Account Executive', url: 'https://jobs.example/1', team: 'Sales', location: 'Austin', posted: null, source: 'greenhouse', found_on: 'https://quillford.io/careers' },
						{ title: 'SDR', url: 'https://jobs.example/2', team: 'Sales', location: 'Remote', posted: null, source: 'linkedin', found_on: 'linkedin' },
					],
					count: 2,
					units_used: 2,
				}),
			],
		});
		const out = await run(ctx);
		expect(calls[0].body).toEqual({ domain: 'quillford.io', limit: 10, max_pages: 2 });
		expect(out).toHaveLength(2);
		expect(out[1].json).toMatchObject({ title: 'SDR', domain: 'quillford.io', company: 'Quillford' });
	});

	it('Include Usage Info adds _leadsets with usage, request id and rate limit headers', async () => {
		const { ctx } = fakeContext({
			params: { resource: 'company', operation: 'enrich', identifyBy: 'domain', domain: 'quillford.io', options: { includeUsageInfo: true } },
			responses: [
				ok(
					{ company: { company_id: 'c_1', name: 'Quillford' }, usage: { enrich_records_counted: 1 }, request_id: 'req_u' },
					{ 'x-leadsets-records-remaining': '999', 'x-leadsets-weekly-remaining': '4999' },
				),
			],
		});
		const out = await run(ctx);
		expect(out[0].json._leadsets).toEqual({
			usage: { enrich_records_counted: 1 },
			request_id: 'req_u',
			rateLimit: { recordsRemaining: 999, weeklyRemaining: 4999 },
		});
	});

	it('get best contacts sends priorities and returns priority on each person', async () => {
		const { ctx, calls } = fakeContext({
			params: {
				resource: 'person',
				operation: 'getBestContacts',
				companyDomain: 'quillford.io',
				priorities: { priority: [{ title: 'founder, CEO' }, { title: 'VP Sales', excludeTitle: 'assistant' }] },
				maxContacts: 3,
				options: {},
				output: 'simplified',
			},
			responses: [ok({ company: {}, items: [{ ...person(1), priority: 1 }], next_cursor: null })],
		});
		const out = await run(ctx);
		expect(calls[0].body).toEqual({
			company_domain: 'quillford.io',
			priorities: [{ title: ['founder', 'CEO'] }, { title: ['VP Sales'], exclude_title: ['assistant'] }],
			limit: 3,
		});
		expect(out[0].json.priority).toBe(1);
	});
});

// ---- Output shapes -----------------------------------------------------------------------------

describe('output', () => {
	it('simplified person and company have at most 10 flat fields', () => {
		const p = simplifyPerson(person(1));
		expect(Object.keys(p).length).toBeLessThanOrEqual(10);
		expect(p).toMatchObject({ email: 'demo1@quillford.io', email_status: 'verified', company_domain: 'quillford.io', location: 'Austin, Texas, US' });
		const c = simplifyCompany({ company_id: 'c_1', name: 'Quillford', location: { country: 'US' }, technologies: ['hubspot'] });
		expect(Object.keys(c).length).toBeLessThanOrEqual(10);
		expect(c.company_id).toBe('c_1');
	});

	it('selected fields always include the id', async () => {
		const { ctx } = fakeContext({
			params: { resource: 'person', operation: 'getAll', returnAll: false, limit: 1, filters: {}, options: {}, output: 'fields', fields: ['title'] },
			responses: [ok({ items: [person(1)], next_cursor: null })],
		});
		const out = await run(ctx);
		expect(out[0].json).toEqual({ person_id: 'p_1', title: 'VP Sales' });
	});
});

// ---- Credential ----------------------------------------------------------------------------------

describe('credential', () => {
	const cred = new LeadsetsApi();

	it('tests with GET /usage and maps 401 to a clear message', () => {
		expect(cred.name).toBe('leadsetsApi');
		expect(cred.displayName).toBe('Leadsets API');
		expect(cred.test.request).toMatchObject({ baseURL: API, url: '/usage', method: 'GET' });
		expect(cred.test.request.headers).toMatchObject({ 'X-Leadsets-Client': 'n8n' });
		expect(cred.test.rules?.[0]).toEqual({
			type: 'responseCode',
			properties: { value: 401, message: 'Invalid, revoked or expired API key.' },
		});
	});

	it('sends the Bearer header and X-Leadsets-Client', () => {
		expect(cred.authenticate.properties.headers).toEqual({
			Authorization: '=Bearer {{$credentials.apiKey}}',
			'X-Leadsets-Client': 'n8n',
		});
	});

	it('stores the key in a password field', () => {
		const key = cred.properties.find((p) => p.name === 'apiKey');
		expect(key?.typeOptions?.password).toBe(true);
		expect(key?.placeholder).toBe('e.g. ls_live_...');
	});
});
