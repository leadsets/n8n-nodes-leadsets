import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { vi } from 'vitest';
import { Leadsets } from '../nodes/Leadsets/Leadsets.node';

export interface FakeResponse {
	statusCode: number;
	body: unknown;
	headers?: IDataObject;
}

export const ok = (body: IDataObject, headers: IDataObject = {}): FakeResponse => ({ statusCode: 200, body, headers });

export const fail = (
	statusCode: number,
	type: string,
	message: string,
	extra: IDataObject = {},
	headers: IDataObject = {},
): FakeResponse => ({
	statusCode,
	body: { error: { type, message, ...extra, charged: 0 }, request_id: 'req_test123' },
	headers,
});

export interface Call {
	credential: string;
	method: string;
	url: string;
	headers: IDataObject;
	body?: IDataObject;
}

type Params = Record<string, unknown> | ((itemIndex: number) => Record<string, unknown>);

function lookup(params: Record<string, unknown>, name: string): unknown {
	if (name in params) return params[name];
	return name.split('.').reduce<unknown>((acc, key) => (acc && typeof acc === 'object' ? (acc as IDataObject)[key] : undefined), params);
}

/**
 * A minimal IExecuteFunctions. Responses are served in order; each request is recorded
 * (a deep copy, so later retries can't change what an earlier call sent).
 */
export function fakeContext(opts: {
	params: Params;
	responses: FakeResponse[] | ((call: Call, n: number) => FakeResponse);
	items?: INodeExecutionData[];
	continueOnFail?: boolean;
}) {
	const calls: Call[] = [];
	const hints: unknown[] = [];
	const queue = Array.isArray(opts.responses) ? [...opts.responses] : null;
	const items = opts.items ?? [{ json: {} }];

	const httpRequestWithAuthentication = vi.fn(async (credential: string, req: IDataObject) => {
		const call: Call = JSON.parse(
			JSON.stringify({ credential, method: req.method, url: req.url, headers: req.headers ?? {}, body: req.body }),
		);
		calls.push(call);
		const res = queue ? queue.shift() : (opts.responses as (c: Call, n: number) => FakeResponse)(call, calls.length - 1);
		if (!res) throw new Error(`No fake response left for call ${calls.length}: ${call.method} ${call.url}`);
		return { statusCode: res.statusCode, body: res.body, headers: res.headers ?? {} };
	});

	const ctx = {
		getInputData: () => items,
		getNodeParameter: (name: string, itemIndex: number, fallback?: unknown) => {
			const p = typeof opts.params === 'function' ? opts.params(itemIndex) : opts.params;
			const v = lookup(p, name);
			return v === undefined ? fallback : v;
		},
		getNode: () => ({
			id: 'node-1',
			name: 'Leadsets',
			type: '@leadsetsai/n8n-nodes-leadsets.leadsets',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		continueOnFail: () => opts.continueOnFail === true,
		addExecutionHints: (...h: unknown[]) => hints.push(...h),
		logger: { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() },
		helpers: { httpRequestWithAuthentication },
	} as unknown as IExecuteFunctions;

	return { ctx, calls, hints, httpRequestWithAuthentication };
}

export async function run(ctx: IExecuteFunctions) {
	const node = new Leadsets();
	const [out] = await node.execute.call(ctx);
	return out;
}

export const person = (n: number): IDataObject => ({
	person_id: `p_${n}`,
	full_name: `Demo Person ${n}`,
	first_name: 'Demo',
	last_name: `Person ${n}`,
	title: 'VP Sales',
	headline: null,
	seniority: 'vp',
	seniority_detail: 'vp',
	function: 'revenue',
	function_detail: 'sales',
	linkedin_url: `https://www.linkedin.com/in/demo-person-${n}`,
	location: { country: 'US', region: 'Texas', city: 'Austin', timezone: 'America/Chicago' },
	company: {
		company_id: 'c_1',
		name: 'Quillford',
		domain: 'quillford.io',
		email_domain: 'quillford.io',
		industry: 'saas',
		employees: 120,
		employee_range: '51-200',
	},
	email: {
		address: `demo${n}@quillford.io`,
		status: 'verified',
		type: 'business',
		confidence: 0.95,
		checked_at: '2026-12-01T10:00:00Z',
		mx_provider: 'google',
		matches_current_company: true,
	},
	match_reasons: ['title', 'country'],
	refreshed_at: '2026-12-01T10:00:00Z',
	confirmed_at: null,
	stale_after_at: '2027-03-01T10:00:00Z',
	stale: false,
	sources: {},
});

export const people = (from: number, count: number) => Array.from({ length: count }, (_, k) => person(from + k));
