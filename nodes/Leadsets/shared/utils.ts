import type { IDataObject } from 'n8n-workflow';

export const BASE_URL = 'https://api.leadsets.ai/v1';
export const CLIENT_HEADER = 'n8n';
export const SUPPORT_EMAIL = 'support@leadsets.ai';
export const PRICING_URL = 'https://www.leadsets.ai/pricing';

/** "a, b ,c" or ["a", "b"] to a clean list. Empty input gives undefined so the field is not sent. */
export function toList(value: unknown): string[] | undefined {
	if (value === undefined || value === null) return undefined;
	const raw = Array.isArray(value) ? value : String(value).split(',');
	const out = raw.map((v) => String(v).trim()).filter((v) => v.length > 0);
	return out.length ? out : undefined;
}

/** Drop undefined, null, empty strings and empty arrays so only set fields reach the API. */
export function compact(body: IDataObject): IDataObject {
	const out: IDataObject = {};
	for (const [key, value] of Object.entries(body)) {
		if (value === undefined || value === null) continue;
		if (typeof value === 'string' && value.trim() === '') continue;
		if (Array.isArray(value) && value.length === 0) continue;
		out[key] = value;
	}
	return out;
}

/** A number option that n8n may hand back as 0 when the user cleared it. */
export function positive(value: unknown): number | undefined {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}
