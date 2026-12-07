import type { IDataObject } from 'n8n-workflow';

export type OutputMode = 'simplified' | 'raw' | 'fields';

const obj = (v: unknown): IDataObject => (v && typeof v === 'object' && !Array.isArray(v) ? (v as IDataObject) : {});

/** "Austin, Texas, US" from a Leadsets location object. */
export function flattenLocation(location: unknown): string | null {
	const l = obj(location);
	const parts = [l.city, l.region, l.country].filter((p) => typeof p === 'string' && p.length > 0);
	return parts.length ? parts.join(', ') : null;
}

/** Ten fields, most used first. Search results carry match_reasons, enrich results the person_id. */
export function simplifyPerson(p: IDataObject): IDataObject {
	const company = obj(p.company);
	const email = obj(p.email);
	const out: IDataObject = {
		full_name: p.full_name ?? null,
		title: p.title ?? null,
		company_name: company.name ?? null,
		company_domain: company.domain ?? null,
		email: email.address ?? null,
		email_status: email.status ?? null,
		email_confidence: email.confidence ?? null,
		linkedin_url: p.linkedin_url ?? null,
		location: flattenLocation(p.location),
	};
	if (p.match_reasons !== undefined) out.match_reasons = p.match_reasons;
	else out.person_id = p.person_id ?? null;
	return out;
}

export function simplifyCompany(c: IDataObject): IDataObject {
	const out: IDataObject = {
		name: c.name ?? null,
		domain: c.domain ?? null,
		industry: c.industry ?? null,
		employee_range: c.employee_range ?? null,
		revenue_range: c.revenue_range ?? null,
		location: flattenLocation(c.location),
		technologies: c.technologies ?? [],
		linkedin_url: c.linkedin_url ?? null,
		description: c.description ?? null,
	};
	if (c.match_reasons !== undefined) out.match_reasons = c.match_reasons;
	else out.company_id = c.company_id ?? null;
	return out;
}

/** Website scrape without page text. */
export function simplifyWebsite(w: IDataObject): IDataObject {
	const pages = Array.isArray(w.pages) ? (w.pages as IDataObject[]) : [];
	return {
		domain: w.domain ?? null,
		url: w.url ?? null,
		name: w.name ?? null,
		description: w.description ?? null,
		key_links: w.key_links ?? null,
		social: w.social ?? null,
		pages: pages.map((p) => ({ url: p.url ?? null, title: p.title ?? null })),
	};
}

export function selectFields(record: IDataObject, fields: string[], idField: string): IDataObject {
	const out: IDataObject = { [idField]: record[idField] ?? null };
	for (const f of fields) if (f in record) out[f] = record[f];
	return out;
}

export function shape(
	record: IDataObject,
	mode: OutputMode,
	fields: string[],
	idField: string,
	simplify: (r: IDataObject) => IDataObject,
): IDataObject {
	if (mode === 'raw') return record;
	if (mode === 'fields') return selectFields(record, fields, idField);
	return simplify(record);
}

const LABELS: Record<string, string> = { linkedin_url: 'LinkedIn URL', naics: 'NAICS', url: 'URL' };

/** "full_name" shows as "Full Name"; the value stays the API field name. */
const opt = (value: string) => ({
	name:
		LABELS[value] ??
		value
			.split('_')
			.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
			.join(' '),
	value,
});

export const PERSON_FIELDS = [
	'company',
	'confirmed_at',
	'email',
	'first_name',
	'full_name',
	'function',
	'function_detail',
	'headline',
	'last_name',
	'linkedin_url',
	'location',
	'match_reasons',
	'matched_keywords',
	'personal_email',
	'priority',
	'refreshed_at',
	'seniority',
	'seniority_detail',
	'sources',
	'stale',
	'stale_after_at',
	'title',
].map(opt);

export const COMPANY_FIELDS = [
	'confirmed_at',
	'description',
	'domain',
	'email_domain',
	'employee_range',
	'employees',
	'founded_year',
	'industry',
	'linkedin_url',
	'location',
	'match_reasons',
	'matched_keywords',
	'naics',
	'name',
	'refreshed_at',
	'revenue_range',
	'sources',
	'specialties',
	'stale',
	'stale_after_at',
	'technologies',
].map(opt);

export const WEBSITE_FIELDS = [
	'description',
	'headings',
	'key_links',
	'name',
	'pages',
	'scraped_at',
	'social',
	'units_used',
	'url',
].map(opt);
