import { randomUUID } from 'crypto';
import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	INode,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';
import { BASE_URL, CLIENT_HEADER, PRICING_URL, SUPPORT_EMAIL } from './utils';

export interface RetrySettings {
	/** Wait and retry on 429 window_full and too_many_concurrent. */
	retryOnRateLimit: boolean;
	/** Retries after the first attempt, for 429, 500, 503 and 409 "still running". */
	maxRetries: number;
	/** Longest single wait. A longer Retry-After stops instead of holding the workflow open. */
	maxWaitSeconds: number;
}

export const DEFAULT_RETRY: RetrySettings = {
	retryOnRateLimit: true,
	maxRetries: 3,
	maxWaitSeconds: 60,
};

export interface LeadsetsRequest {
	method: IHttpRequestMethods;
	path: string;
	body?: IDataObject;
	/** Send an Idempotency-Key (every POST that can use records or scrape units). */
	idempotent: boolean;
	retry: RetrySettings;
	itemIndex?: number;
	/** Return 404 not_found to the caller instead of throwing. */
	allowNotFound?: boolean;
}

export interface RateLimitInfo {
	recordsRemaining?: number;
	requestsRemaining?: number;
	weeklyRemaining?: number;
	freeRemaining?: number;
	retryAfter?: number;
}

export interface LeadsetsResponse {
	statusCode: number;
	body: IDataObject;
	rateLimit: RateLimitInfo;
	notFound: boolean;
	idempotencyKey?: string;
	replayed: boolean;
}

interface LeadsetsErrorBody {
	type?: string;
	message?: string;
	param?: string;
	meter?: string;
	resets_at?: string;
	upgrade_url?: string;
}

/** Wait between 5xx retries when the API gives no Retry-After: 1s, 2s, 4s, ... */
const backoffSeconds = (attempt: number) => Math.min(2 ** attempt, 30);

/**
 * Too many concurrent searches clears as soon as another search finishes, which can take a while
 * (a live search can run for tens of seconds). So these waits have their own budget and do not use
 * up Max Retries: 1, 2, 4, 8, then 15 seconds, about two minutes in all.
 */
export const CONCURRENCY_MAX_WAITS = 12;
const CONCURRENCY_WAIT_CAP_SECONDS = 15;

/** Up to half a second of random spread, so parallel runs do not retry at the same moment. */
const jitterMs = () => Math.floor(Math.random() * 500);

/** The API holds a key for up to 120 seconds while the first call runs. */
const STILL_RUNNING_WAIT_SECONDS = 5;

function header(headers: IDataObject | undefined, name: string): string | undefined {
	if (!headers) return undefined;
	const v = headers[name.toLowerCase()] ?? headers[name];
	if (v === undefined || v === null) return undefined;
	return Array.isArray(v) ? String(v[0]) : String(v);
}

function numberHeader(headers: IDataObject | undefined, name: string): number | undefined {
	const v = header(headers, name);
	if (v === undefined) return undefined;
	const n = Number(v);
	return Number.isFinite(n) ? n : undefined;
}

export function readRateLimit(headers: IDataObject | undefined): RateLimitInfo {
	const info: RateLimitInfo = {
		recordsRemaining: numberHeader(headers, 'x-leadsets-records-remaining'),
		requestsRemaining: numberHeader(headers, 'x-leadsets-requests-remaining'),
		weeklyRemaining: numberHeader(headers, 'x-leadsets-weekly-remaining'),
		freeRemaining: numberHeader(headers, 'x-leadsets-free-remaining'),
		retryAfter: numberHeader(headers, 'retry-after'),
	};
	for (const k of Object.keys(info) as (keyof RateLimitInfo)[]) {
		if (info[k] === undefined) delete info[k];
	}
	return info;
}

function asObject(body: unknown): IDataObject {
	if (body && typeof body === 'object' && !Array.isArray(body)) return body as IDataObject;
	if (typeof body === 'string' && body.trim().startsWith('{')) {
		try {
			return JSON.parse(body) as IDataObject;
		} catch {
			return { raw: body };
		}
	}
	return body === undefined || body === null || body === '' ? {} : { raw: body as string };
}

const FREE_METERS: Record<string, string> = {
	free_search_records: 'the 100 free search records',
	free_enrich_records: 'the 1,000 free enrichment records',
	free_calls: 'the 1,000 free data calls',
};

/** Build the n8n error for a Leadsets error response, following the UX guideline structure. */
export function leadsetsError(
	ctx: IExecuteFunctions,
	statusCode: number,
	body: IDataObject,
	itemIndex: number | undefined,
	extra?: { retryAfter?: number; maxWaitSeconds?: number },
): NodeApiError {
	const err = (body.error ?? {}) as LeadsetsErrorBody;
	// A gateway in front of the API (502, 504) answers with HTML, not the Leadsets error shape.
	const gateway = !err.type && (statusCode === 502 || statusCode === 504);
	const type = err.type ?? (gateway ? 'unavailable' : `http_${statusCode}`);
	const apiMessage = err.message ?? `Leadsets answered with HTTP ${statusCode}.`;
	const requestId = typeof body.request_id === 'string' ? body.request_id : undefined;
	const ref = `Type: ${type}.${requestId ? ` Request ID: ${requestId}.` : ''}`;
	const support = `If this keeps happening, send the request ID to ${SUPPORT_EMAIL}.`;

	let message = apiMessage;
	let description = `${ref} ${support}`;

	switch (type) {
		case 'invalid_request':
			message = `Leadsets did not accept the request: ${apiMessage}`;
			description = `${err.param ? `Check the '${err.param}' field. ` : ''}${ref}`;
			break;
		case 'unauthorized':
			message = 'The Leadsets API key was not accepted';
			description = `${apiMessage} Check the API key in the Leadsets API credential, or create a new key in the Leadsets dashboard. ${ref}`;
			break;
		case 'free_records_exhausted': {
			const what = (err.meter && FREE_METERS[err.meter]) ?? 'a free plan allowance';
			message = `The free plan has used up ${what}`;
			description = `${apiMessage} Free records are one-time and do not refill. Pick a plan at ${PRICING_URL} to keep going. ${ref}`;
			break;
		}
		case 'scrape_units_exhausted':
			message = 'No scrape units left';
			description = err.upgrade_url
				? `${apiMessage} The free plan's 50 scrape units are used up and do not refill. Paid plans include scrape units every month: ${err.upgrade_url}. ${ref}`
				: `${apiMessage} Included scrape units start again ${err.resets_at ? `at ${err.resets_at}` : 'next billing month'}. To keep going now, add a scrape unit pack in Billing in the Leadsets dashboard. ${ref}`;
			break;
		case 'forbidden':
			message = apiMessage;
			description = err.upgrade_url
				? `This needs a different plan: ${err.upgrade_url}. ${ref}`
				: `Use an API key with full or data access. Read-only keys can only get usage. ${ref}`;
			break;
		case 'idempotency_conflict':
			message = apiMessage;
			description = `The same request key was sent with a different request. Run the node again to send a fresh request. ${ref}`;
			break;
		case 'weekly_limit':
			message = `Weekly limit reached. Resume after ${err.resets_at ?? 'the weekly window resets'}.`;
			description = `${apiMessage}${err.meter ? ` Meter: ${err.meter}.` : ''} Check what is left with the Account: Get Usage operation. ${ref}`;
			break;
		case 'window_full':
		case 'too_many_concurrent': {
			const resets = err.resets_at ? ` Resume after ${err.resets_at}.` : '';
			message =
				type === 'window_full'
					? `The Leadsets ${err.meter ?? 'usage'} window is full.${resets}`
					: 'Too many Leadsets searches are running at once';
			const waited =
				extra?.retryAfter !== undefined && extra.maxWaitSeconds !== undefined && extra.retryAfter > extra.maxWaitSeconds
					? ` Leadsets asked to wait ${extra.retryAfter} seconds, longer than 'Max Wait Per Retry (Seconds)' (${extra.maxWaitSeconds}).`
					: '';
			description = `${apiMessage}${waited} Add a Wait node and run again later, or raise the wait and retry options. Search cursors stay valid, so a search can resume. ${ref}`;
			break;
		}
		case 'internal_error':
		case 'unavailable':
			message = 'Leadsets is temporarily unavailable';
			description = `${apiMessage} The node retried with the same request key. Try again in a few minutes. Nothing was counted for the failed calls. ${ref} ${support}`;
			break;
		default:
			break;
	}

	return new NodeApiError(ctx.getNode(), body as JsonObject, {
		message,
		description,
		httpCode: String(statusCode),
		itemIndex,
	});
}

function retryWait(
	statusCode: number,
	type: string | undefined,
	message: string | undefined,
	retryAfter: number | undefined,
	attempt: number,
	settings: RetrySettings,
): number | null {
	if (statusCode === 429) {
		if (type !== 'window_full') return null;
		if (!settings.retryOnRateLimit) return null;
		return retryAfter ?? 1;
	}
	if (statusCode === 409) {
		return message && /still running/i.test(message) ? (retryAfter ?? STILL_RUNNING_WAIT_SECONDS) : null;
	}
	if (statusCode === 500 || statusCode === 502 || statusCode === 503 || statusCode === 504) {
		return retryAfter ?? backoffSeconds(attempt);
	}
	return null;
}

/**
 * One logical call to the Leadsets API. Every retry reuses the same Idempotency-Key, so a call
 * that succeeds after a retry is never counted twice.
 */
export async function leadsetsRequest(
	this: IExecuteFunctions,
	req: LeadsetsRequest,
): Promise<LeadsetsResponse> {
	const idempotencyKey = req.idempotent ? randomUUID() : undefined;
	const headers: IDataObject = { 'X-Leadsets-Client': CLIENT_HEADER, Accept: 'application/json' };
	if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

	const options: IHttpRequestOptions = {
		method: req.method,
		url: `${BASE_URL}${req.path}`,
		headers,
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	};
	if (req.method !== 'GET') options.body = req.body ?? {};

	let attempt = 0;
	let concurrencyWaits = 0;
	for (;;) {
		let statusCode: number;
		let body: IDataObject;
		let resHeaders: IDataObject | undefined;
		try {
			const res = (await this.helpers.httpRequestWithAuthentication.call(
				this,
				'leadsetsApi',
				options,
			)) as { statusCode: number; body: unknown; headers?: IDataObject };
			statusCode = res.statusCode;
			body = asObject(res.body);
			resHeaders = res.headers;
		} catch (error) {
			// Connection-level trouble (DNS, reset, timeout): retry like a 503, same key.
			if (attempt < req.retry.maxRetries) {
				await sleep(backoffSeconds(attempt) * 1000 + jitterMs());
				attempt++;
				continue;
			}
			throw new NodeApiError(this.getNode(), error as JsonObject, {
				message: 'Could not reach the Leadsets API',
				description: `Check the network connection from n8n to ${BASE_URL}, then run the node again.`,
				itemIndex: req.itemIndex,
			});
		}

		const rateLimit = readRateLimit(resHeaders);
		if (statusCode >= 200 && statusCode < 300) {
			return {
				statusCode,
				body,
				rateLimit,
				notFound: false,
				idempotencyKey,
				replayed: header(resHeaders, 'idempotent-replayed') === 'true',
			};
		}

		const err = (body.error ?? {}) as LeadsetsErrorBody;
		if (statusCode === 404 && req.allowNotFound && (err.type === undefined || err.type === 'not_found')) {
			return { statusCode, body, rateLimit, notFound: true, idempotencyKey, replayed: false };
		}

		if (statusCode === 429 && err.type === 'too_many_concurrent') {
			if (!req.retry.retryOnRateLimit || concurrencyWaits >= CONCURRENCY_MAX_WAITS) {
				throw leadsetsError(this, statusCode, body, req.itemIndex);
			}
			const cap = Math.min(CONCURRENCY_WAIT_CAP_SECONDS, req.retry.maxWaitSeconds);
			const wait = Math.min(Math.max(rateLimit.retryAfter ?? 1, 2 ** concurrencyWaits), cap);
			concurrencyWaits++;
			await sleep(wait * 1000 + jitterMs());
			continue;
		}

		const wait = retryWait(statusCode, err.type, err.message, rateLimit.retryAfter, attempt, req.retry);
		if (wait === null || attempt >= req.retry.maxRetries) {
			throw leadsetsError(this, statusCode, body, req.itemIndex);
		}
		if (wait > req.retry.maxWaitSeconds) {
			throw leadsetsError(this, statusCode, body, req.itemIndex, {
				retryAfter: wait,
				maxWaitSeconds: req.retry.maxWaitSeconds,
			});
		}
		await sleep(wait * 1000 + (rateLimit.retryAfter === undefined ? jitterMs() : 0));
		attempt++;
	}
}

/** Keep n8n errors as they are (they carry the HTTP context); wrap anything else. */
export function asNodeError(node: INode, error: unknown, itemIndex?: number): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) return error;
	return new NodeOperationError(node, error as Error, { itemIndex });
}
