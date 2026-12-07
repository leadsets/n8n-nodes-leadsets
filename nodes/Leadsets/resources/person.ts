import type { IDataObject, IExecuteFunctions, INodeExecutionData, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { optionsCollection, outputProperties, readOptions, REQUEST_NOTE, retrySettings, withUsageInfo } from '../shared/options';
import type { OutputMode } from '../shared/output';
import { PERSON_FIELDS, shape, simplifyPerson } from '../shared/output';
import { hintStopped, searchPages } from '../shared/search';
import { leadsetsRequest } from '../shared/transport';
import { compact, positive, toList } from '../shared/utils';

const R = 'person';
const show = (operation: string[], extra: IDataObject = {}) => ({
	show: { resource: [R], operation, ...extra },
});

const SENIORITY = [
	{ name: 'C-Level', value: 'c_level' },
	{ name: 'Director', value: 'director' },
	{ name: 'Head', value: 'head' },
	{ name: 'Individual Contributor', value: 'ic' },
	{ name: 'Manager', value: 'manager' },
	{ name: 'VP', value: 'vp' },
];

const FUNCTIONS = [
	{ name: 'Engineering', value: 'engineering' },
	{ name: 'Finance', value: 'finance' },
	{ name: 'HR', value: 'hr' },
	{ name: 'Marketing', value: 'marketing' },
	{ name: 'Operations', value: 'ops' },
	{ name: 'Product', value: 'product' },
	{ name: 'Revenue', value: 'revenue' },
];

const COUNTRY: INodeProperties = {
	displayName: 'Countries',
	name: 'country',
	type: 'string',
	default: '',
	placeholder: 'e.g. US, GB',
	description: 'Where the person is, as ISO 3166-1 alpha-2 codes, comma-separated',
};

const MATCH_HEADLINE: INodeProperties = {
	displayName: 'Match Headline',
	name: 'matchHeadline',
	type: 'boolean',
	default: false,
	description: 'Whether to also match title words against the LinkedIn headline',
};

const INCLUDE_COMPANY: INodeProperties = {
	displayName: 'Include Company',
	name: 'includeCompany',
	type: 'boolean',
	default: true,
	description:
		'Whether to add full company details to each person. Each company is 1 more search record, even when people share it. Turn off for people only.',
};

const INCLUDE_EMAILS: INodeProperties = {
	displayName: 'Include Emails',
	name: 'includeEmails',
	type: 'boolean',
	default: false,
	description: 'Whether to add the work email to each person when one is found. Uses 1 enrichment record per email returned.',
};

export const personOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [R] } },
	options: [
		{
			name: 'Enrich',
			value: 'enrich',
			description:
				"Get a person's current role, company and best work email from a LinkedIn URL, a work email, or a name and company domain",
			action: 'Enrich person',
		},
		{
			name: 'Get Best Contacts',
			value: 'getBestContacts',
			description: 'Find the best contacts at one company from groups of titles, best first',
			action: 'Get best contacts at company',
		},
		{
			name: 'Get Many',
			value: 'getAll',
			description: 'Search people by title, seniority, function, company, size, industry and country',
			action: 'Get many people',
		},
	],
	default: 'getAll',
};

export const personFields: INodeProperties[] = [
	// ---- Get Many -------------------------------------------------------------------------
	{
		displayName: 'Count Only',
		name: 'countOnly',
		type: 'boolean',
		default: false,
		displayOptions: show(['getAll']),
		description: 'Whether to return only how many people match (up to 10,000), without records. Uses no records.',
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: show(['getAll'], { countOnly: [false] }),
		description: 'Whether to return all results or only up to a given limit',
		hint: 'Each record returned is 1 search record. Each page is 1 request.',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		displayOptions: show(['getAll'], { countOnly: [false], returnAll: [false] }),
		description: 'Max number of results to return',
		hint: 'Pages of up to 100 (10 on Free). The last page asks only for what is left.',
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show(['getAll']),
		options: [
			{
				displayName: 'Company Domains',
				name: 'companyDomain',
				type: 'string',
				default: '',
				placeholder: 'e.g. quillford.io, northwind.io',
				description: 'Only people at these companies, comma-separated',
			},
			{
				displayName: 'Company Keywords',
				name: 'companyKeywords',
				type: 'string',
				default: '',
				placeholder: 'e.g. revenue intelligence, sales engagement',
				description:
					'What their company does, comma-separated. Whole words or phrases in the company description and specialties. Any keyword matches.',
			},
			COUNTRY,
			{
				displayName: 'Employees',
				name: 'employees',
				type: 'string',
				default: '',
				placeholder: 'e.g. 50-200',
				description: 'Company headcount range, such as 50-200, 1000+ or <50',
			},
			{
				displayName: 'Exclude Company Keywords',
				name: 'excludeCompanyKeywords',
				type: 'string',
				default: '',
				placeholder: 'e.g. agency, staffing',
				description: 'Leave out people whose company mentions any of these words or phrases, comma-separated',
			},
			{
				displayName: 'Functions',
				name: 'function',
				type: 'multiOptions',
				default: [],
				options: FUNCTIONS,
				description: 'Departments to include',
			},
			{
				displayName: 'Has Verified Email',
				name: 'hasVerifiedEmail',
				type: 'boolean',
				default: false,
				description:
					'Whether to return only people with a verified work email. The email is then always included (1 enrichment record each).',
			},
			{
				displayName: 'Industries',
				name: 'industry',
				type: 'string',
				default: '',
				placeholder: 'e.g. saas, fintech',
				description: 'Leadsets industry slugs, comma-separated',
			},
			{
				displayName: 'Seniority',
				name: 'seniority',
				type: 'multiOptions',
				default: [],
				options: SENIORITY,
				description: 'Seniority levels to include',
			},
			{
				displayName: 'Titles',
				name: 'title',
				type: 'string',
				default: '',
				placeholder: 'e.g. VP Sales, Head of Growth',
				description: 'Job titles, comma-separated. Fuzzy matched: VP Sales also finds Vice President, Sales.',
			},
		],
	},
	optionsCollection(R, 'getAll', [
		{
			displayName: 'Exclude Stale',
			name: 'excludeStale',
			type: 'boolean',
			default: false,
			description: 'Whether to leave out records that are due for a refresh',
		},
		INCLUDE_COMPANY,
		INCLUDE_EMAILS,
		MATCH_HEADLINE,
		{
			displayName: 'Max Age (Days)',
			name: 'maxAgeDays',
			type: 'number',
			typeOptions: { minValue: 1, maxValue: 3650 },
			default: 365,
			description: 'Only records refreshed within this many days',
		},
		REQUEST_NOTE,
		{
			displayName: 'Start Cursor',
			name: 'startCursor',
			type: 'string',
			default: '',
			description: 'Resume a search from a cursor that an earlier run reported. Use the same filters as that run.',
		},
	]),

	// ---- Get Best Contacts ----------------------------------------------------------------
	{
		displayName: 'Company Domain',
		name: 'companyDomain',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. quillford.io',
		displayOptions: show(['getBestContacts']),
		description: 'The company to find contacts at',
	},
	{
		displayName: 'Priorities',
		name: 'priorities',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true, sortable: true },
		required: true,
		default: {},
		placeholder: 'Add Priority',
		displayOptions: show(['getBestContacts']),
		description: 'Groups of titles, best first (up to 10). Results fill from the first group, then the next.',
		options: [
			{
				displayName: 'Priority',
				name: 'priority',
				values: [
					{
						displayName: 'Titles',
						name: 'title',
						type: 'string',
						default: '',
						placeholder: 'e.g. founder, CEO',
						description: 'Titles for this group, comma-separated. Fuzzy matched.',
					},
					{
						displayName: 'Exclude Titles',
						name: 'excludeTitle',
						type: 'string',
						default: '',
						placeholder: 'e.g. assistant, intern',
						description: 'Titles that rule a person out of this group, comma-separated',
					},
				],
			},
		],
	},
	{
		displayName: 'Max Contacts',
		name: 'maxContacts',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 25 },
		default: 5,
		displayOptions: show(['getBestContacts']),
		description: 'Most contacts to return, 1 to 25',
	},
	optionsCollection(R, 'getBestContacts', [
		COUNTRY,
		{
			displayName: 'Has Verified Email',
			name: 'hasVerifiedEmail',
			type: 'boolean',
			default: false,
			description: 'Whether to return only people with a verified work email (1 enrichment record each)',
		},
		INCLUDE_COMPANY,
		INCLUDE_EMAILS,
		MATCH_HEADLINE,
		REQUEST_NOTE,
	]),

	// ---- Enrich ---------------------------------------------------------------------------
	{
		displayName: 'Identify By',
		name: 'identifyBy',
		type: 'options',
		default: 'linkedinUrl',
		displayOptions: show(['enrich']),
		options: [
			{ name: 'LinkedIn URL', value: 'linkedinUrl' },
			{ name: 'Work Email', value: 'email' },
			{ name: 'Name and Company Domain', value: 'nameAndDomain' },
		],
		description: 'How to find the person',
	},
	{
		displayName: 'LinkedIn URL',
		name: 'linkedinUrl',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. https://www.linkedin.com/in/mayachen',
		displayOptions: show(['enrich'], { identifyBy: ['linkedinUrl'] }),
	},
	{
		displayName: 'Work Email',
		name: 'email',
		type: 'string',
		placeholder: 'e.g. maya@quillford.io',
		required: true,
		default: '',
		displayOptions: show(['enrich'], { identifyBy: ['email'] }),
	},
	{
		displayName: 'Full Name',
		name: 'fullName',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Maya Chen',
		displayOptions: show(['enrich'], { identifyBy: ['nameAndDomain'] }),
	},
	{
		displayName: 'Company Domain',
		name: 'companyDomain',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. quillford.io',
		displayOptions: show(['enrich'], { identifyBy: ['nameAndDomain'] }),
	},
	optionsCollection(R, 'enrich', [
		{
			displayName: 'Include Personal Email',
			name: 'includePersonalEmail',
			type: 'boolean',
			default: false,
			description:
				'Whether to also return a US personal email when there is one (paid plans). Uses 1 more enrichment record when it comes back.',
		},
		REQUEST_NOTE,
	]),

	...outputProperties(R, ['getAll', 'getBestContacts', 'enrich'], PERSON_FIELDS, 'person_id'),
];

function outputSettings(ctx: IExecuteFunctions, i: number) {
	const mode = ctx.getNodeParameter('output', i, 'simplified') as OutputMode;
	const fields = mode === 'fields' ? (ctx.getNodeParameter('fields', i, []) as string[]) : [];
	return (p: IDataObject) => shape(p, mode, fields, 'person_id', simplifyPerson);
}

export function buildPersonSearchBody(filters: IDataObject, options: IDataObject): IDataObject {
	return compact({
		title: toList(filters.title),
		seniority: toList(filters.seniority),
		function: toList(filters.function),
		company_domain: toList(filters.companyDomain),
		company_keywords: toList(filters.companyKeywords),
		exclude_company_keywords: toList(filters.excludeCompanyKeywords),
		employees: typeof filters.employees === 'string' ? filters.employees.trim() : undefined,
		industry: toList(filters.industry),
		country: toList(filters.country),
		has_verified_email: filters.hasVerifiedEmail === true ? true : undefined,
		include_company: typeof options.includeCompany === 'boolean' ? options.includeCompany : undefined,
		// has_verified_email always returns the email; sending include_emails: false with it is a 400.
		include_emails:
			filters.hasVerifiedEmail === true ? undefined : options.includeEmails === true ? true : undefined,
		max_age_days: positive(options.maxAgeDays),
		exclude_stale: options.excludeStale === true ? true : undefined,
		match_headline: options.matchHeadline === true ? true : undefined,
		prompt: typeof options.prompt === 'string' ? options.prompt : undefined,
	});
}

export function buildBestContactsBody(
	companyDomain: string,
	priorities: IDataObject[],
	limit: number,
	options: IDataObject,
): IDataObject {
	const groups = priorities
		.map((p) => compact({ title: toList(p.title), exclude_title: toList(p.excludeTitle) }))
		.filter((p) => p.title);
	return compact({
		company_domain: companyDomain.trim(),
		priorities: groups,
		limit,
		country: toList(options.country),
		has_verified_email: options.hasVerifiedEmail === true ? true : undefined,
		include_company: typeof options.includeCompany === 'boolean' ? options.includeCompany : undefined,
		include_emails:
			options.hasVerifiedEmail === true ? undefined : options.includeEmails === true ? true : undefined,
		match_headline: options.matchHeadline === true ? true : undefined,
		prompt: typeof options.prompt === 'string' ? options.prompt : undefined,
	});
}

export function buildEnrichPersonBody(
	identifyBy: string,
	values: { linkedinUrl?: string; email?: string; fullName?: string; companyDomain?: string },
	options: IDataObject,
): IDataObject | string {
	const base = {
		include_personal_email: options.includePersonalEmail === true ? true : undefined,
		prompt: typeof options.prompt === 'string' ? options.prompt : undefined,
	};
	if (identifyBy === 'linkedinUrl') {
		const url = (values.linkedinUrl ?? '').trim();
		if (!/linkedin\.com\/in\//i.test(url)) {
			return "The 'LinkedIn URL' must be a LinkedIn profile URL, such as https://www.linkedin.com/in/mayachen";
		}
		return compact({ linkedin_url: url, ...base });
	}
	if (identifyBy === 'email') {
		const email = (values.email ?? '').trim();
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
			return "The 'Work Email' must be an email address, such as maya@quillford.io";
		}
		return compact({ email, ...base });
	}
	const fullName = (values.fullName ?? '').trim();
	const companyDomain = (values.companyDomain ?? '').trim();
	if (!fullName || !companyDomain) {
		return "Fill in both 'Full Name' and 'Company Domain'";
	}
	return compact({ full_name: fullName, company_domain: companyDomain, ...base });
}

export async function executePerson(
	this: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<INodeExecutionData[]> {
	const options = readOptions(this, i);
	const retry = retrySettings(options);

	if (operation === 'getAll') {
		const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
		const body = buildPersonSearchBody(filters, options);
		if (this.getNodeParameter('countOnly', i, false) as boolean) {
			const res = await leadsetsRequest.call(this, {
				method: 'POST',
				path: '/people/search',
				body: { ...body, count_only: true },
				idempotent: true,
				retry,
				itemIndex: i,
			});
			const json = { count: res.body.count ?? null, count_capped: res.body.count_capped ?? null };
			return [{ json: withUsageInfo(json, options, res), pairedItem: { item: i } }];
		}
		const returnAll = this.getNodeParameter('returnAll', i, false) as boolean;
		const limit = returnAll ? 0 : (this.getNodeParameter('limit', i, 25) as number);
		const result = await searchPages(this, {
			path: '/people/search',
			body,
			returnAll,
			limit,
			retry,
			itemIndex: i,
			startCursor: typeof options.startCursor === 'string' ? options.startCursor.trim() : undefined,
		});
		if (result.stopped) hintStopped(this, result.stopped);
		const format = outputSettings(this, i);
		return result.pages.flatMap((page) =>
			page.items.map((p) => ({ json: withUsageInfo(format(p), options, page.response), pairedItem: { item: i } })),
		);
	}

	if (operation === 'getBestContacts') {
		const companyDomain = this.getNodeParameter('companyDomain', i) as string;
		const priorities = (this.getNodeParameter('priorities.priority', i, []) as IDataObject[]) ?? [];
		const limit = this.getNodeParameter('maxContacts', i, 5) as number;
		const body = buildBestContactsBody(companyDomain, priorities, limit, options);
		if (!body.company_domain) {
			throw new NodeOperationError(this.getNode(), "Fill in 'Company Domain'", { itemIndex: i });
		}
		if (!Array.isArray(body.priorities) || body.priorities.length === 0) {
			throw new NodeOperationError(this.getNode(), 'Add at least one priority with titles', {
				description: "Under 'Priorities', add a group and fill in 'Titles', such as founder, CEO.",
				itemIndex: i,
			});
		}
		if (body.priorities.length > 10) {
			throw new NodeOperationError(this.getNode(), 'Use at most 10 priorities', { itemIndex: i });
		}
		const res = await leadsetsRequest.call(this, {
			method: 'POST',
			path: '/people/search',
			body,
			idempotent: true,
			retry,
			itemIndex: i,
		});
		const format = outputSettings(this, i);
		const items = Array.isArray(res.body.items) ? (res.body.items as IDataObject[]) : [];
		return items.map((p) => {
			const json = format(p);
			if (p.priority !== undefined && json.priority === undefined) json.priority = p.priority;
			return { json: withUsageInfo(json, options, res), pairedItem: { item: i } };
		});
	}

	if (operation === 'enrich') {
		const identifyBy = this.getNodeParameter('identifyBy', i) as string;
		const values = {
			linkedinUrl: identifyBy === 'linkedinUrl' ? (this.getNodeParameter('linkedinUrl', i) as string) : undefined,
			email: identifyBy === 'email' ? (this.getNodeParameter('email', i) as string) : undefined,
			fullName: identifyBy === 'nameAndDomain' ? (this.getNodeParameter('fullName', i) as string) : undefined,
			companyDomain:
				identifyBy === 'nameAndDomain' ? (this.getNodeParameter('companyDomain', i) as string) : undefined,
		};
		const body = buildEnrichPersonBody(identifyBy, values, options);
		if (typeof body === 'string') {
			throw new NodeOperationError(this.getNode(), body, { itemIndex: i });
		}
		const res = await leadsetsRequest.call(this, {
			method: 'POST',
			path: '/people/enrich',
			body,
			idempotent: true,
			retry,
			itemIndex: i,
			allowNotFound: true,
		});
		if (res.notFound) {
			return [{ json: withUsageInfo({ found: false, reason: 'not_found' }, options, res), pairedItem: { item: i } }];
		}
		const person = (res.body.person ?? {}) as IDataObject;
		const json: IDataObject = { ...outputSettings(this, i)(person) };
		const mode = this.getNodeParameter('output', i, 'simplified') as OutputMode;
		if (mode === 'raw') json.matched_by = res.body.matched_by ?? null;
		for (const note of ['personal_email_note', 'company_note']) {
			if (res.body[note] !== undefined) json[note] = res.body[note];
		}
		return [{ json: withUsageInfo(json, options, res), pairedItem: { item: i } }];
	}

	throw new NodeOperationError(this.getNode(), `The operation '${operation}' is not supported for people`, {
		itemIndex: i,
	});
}
