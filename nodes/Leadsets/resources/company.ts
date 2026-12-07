import type { IDataObject, IExecuteFunctions, INodeExecutionData, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { optionsCollection, outputProperties, readOptions, REQUEST_NOTE, retrySettings, withUsageInfo } from '../shared/options';
import type { OutputMode } from '../shared/output';
import { COMPANY_FIELDS, shape, simplifyCompany, simplifyWebsite, WEBSITE_FIELDS } from '../shared/output';
import { hintStopped, searchPages } from '../shared/search';
import type { LeadsetsResponse } from '../shared/transport';
import { leadsetsRequest } from '../shared/transport';
import { compact, positive, toList } from '../shared/utils';

const R = 'company';
const show = (operation: string[], extra: IDataObject = {}) => ({
	show: { resource: [R], operation, ...extra },
});

const DOMAIN_PLACEHOLDER = 'e.g. quillford.io';

export const companyOperations: INodeProperties = {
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
				'Get a company profile from its domain or LinkedIn page: industry, size, revenue range, location and technologies. A company that is not found returns found: false.',
			action: 'Enrich company',
		},
		{
			name: 'Get Many',
			value: 'getAll',
			description: 'Search companies by what they do, industry, headcount, country and technology',
			action: 'Get many companies',
		},
		{
			name: 'Get Open Roles',
			value: 'getOpenRoles',
			description:
				'Read open roles from the careers page, the linked job board and LinkedIn listings. Paid plans with scrape units.',
			action: 'Get open roles at company',
		},
		{
			name: 'Scrape Website',
			value: 'scrapeWebsite',
			description:
				'Read a company website as structured data: name, description, key links, social profiles and page text. Paid plans with scrape units.',
			action: 'Scrape company website',
		},
	],
	default: 'getAll',
};

export const companyFields: INodeProperties[] = [
	// ---- Get Many -------------------------------------------------------------------------
	{
		displayName: 'Count Only',
		name: 'countOnly',
		type: 'boolean',
		default: false,
		displayOptions: show(['getAll']),
		description: 'Whether to return only how many companies match (up to 10,000), without records. Uses no records.',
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
				displayName: 'Countries',
				name: 'country',
				type: 'string',
				default: '',
				placeholder: 'e.g. US, GB',
				description: 'ISO 3166-1 alpha-2 country codes, comma-separated. UK is read as GB.',
			},
			{
				displayName: 'Domains',
				name: 'domain',
				type: 'string',
				default: '',
				placeholder: 'e.g. quillford.io, northwind.io',
				description: 'Only these companies, comma-separated (up to 100). Website URLs work too.',
			},
			{
				displayName: 'Employees',
				name: 'employees',
				type: 'string',
				default: '',
				placeholder: 'e.g. 50-200',
				description: 'Headcount range, such as 50-200, 1000+ or <50',
			},
			{
				displayName: 'Exclude Keywords',
				name: 'excludeKeywords',
				type: 'string',
				default: '',
				placeholder: 'e.g. agency, staffing',
				description: 'Leave out companies that mention any of these words or phrases, comma-separated',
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
				displayName: 'Keywords',
				name: 'keywords',
				type: 'string',
				default: '',
				placeholder: 'e.g. lead generation, appointment setting',
				description:
					'What the company does, comma-separated. Whole words or phrases in the description and specialties. Any keyword matches.',
			},
			{
				displayName: 'Technologies',
				name: 'technology',
				type: 'string',
				default: '',
				placeholder: 'e.g. hubspot, salesforce',
				description: 'Technologies the company uses, comma-separated. Any one matches.',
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

	// ---- Enrich ---------------------------------------------------------------------------
	{
		displayName: 'Identify By',
		name: 'identifyBy',
		type: 'options',
		default: 'domain',
		displayOptions: show(['enrich']),
		options: [
			{ name: 'Domain', value: 'domain' },
			{ name: 'LinkedIn URL', value: 'linkedinUrl' },
		],
		description: 'How to find the company',
	},
	{
		displayName: 'Domain',
		name: 'domain',
		type: 'string',
		required: true,
		default: '',
		placeholder: DOMAIN_PLACEHOLDER,
		displayOptions: show(['enrich'], { identifyBy: ['domain'] }),
		description: 'Company domain or website URL',
	},
	{
		displayName: 'LinkedIn URL',
		name: 'linkedinUrl',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. https://www.linkedin.com/company/quillford',
		displayOptions: show(['enrich'], { identifyBy: ['linkedinUrl'] }),
	},
	optionsCollection(R, 'enrich', [REQUEST_NOTE]),

	// ---- Scrape Website -------------------------------------------------------------------
	{
		displayName: 'Domain',
		name: 'domain',
		type: 'string',
		required: true,
		default: '',
		placeholder: DOMAIN_PLACEHOLDER,
		displayOptions: show(['scrapeWebsite']),
		description: 'Company domain. The homepage is read first.',
	},
	{
		displayName: 'Max Pages',
		name: 'maxPages',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 10 },
		default: 1,
		displayOptions: show(['scrapeWebsite']),
		description:
			'Pages to read, 1 to 10. 1 reads the homepage; more also reads the about, pricing, customers, product and careers pages. 1 scrape unit per page read.',
	},
	optionsCollection(R, 'scrapeWebsite', [
		{
			displayName: 'Start URL',
			name: 'url',
			type: 'string',
			default: '',
			placeholder: 'e.g. https://quillford.io/pricing',
			description: 'A specific page to start from instead of the homepage',
		},
	]),

	// ---- Get Open Roles -------------------------------------------------------------------
	{
		displayName: 'Domain',
		name: 'domain',
		type: 'string',
		required: true,
		default: '',
		placeholder: DOMAIN_PLACEHOLDER,
		displayOptions: show(['getOpenRoles']),
		description: 'The company website',
	},
	{
		displayName: 'Max Roles',
		name: 'maxRoles',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 500 },
		default: 25,
		displayOptions: show(['getOpenRoles']),
		description: 'Most open roles to return, 1 to 500',
		hint: '1 scrape unit per role returned. Once this many are found, no more pages are read.',
	},
	optionsCollection(R, 'getOpenRoles', [
		{
			displayName: 'Max Pages',
			name: 'maxPages',
			type: 'number',
			typeOptions: { minValue: 1, maxValue: 10 },
			default: 3,
			description: 'Pages to read across the careers page, job board and LinkedIn, 1 to 10. Pages are not charged.',
		},
	]),

	...outputProperties(R, ['getAll', 'enrich'], COMPANY_FIELDS, 'company_id'),
	...outputProperties(R, ['scrapeWebsite'], WEBSITE_FIELDS, 'domain'),
];

export function buildCompanySearchBody(filters: IDataObject, options: IDataObject): IDataObject {
	return compact({
		keywords: toList(filters.keywords),
		exclude_keywords: toList(filters.excludeKeywords),
		industry: toList(filters.industry),
		employees: typeof filters.employees === 'string' ? filters.employees.trim() : undefined,
		country: toList(filters.country),
		technology: toList(filters.technology),
		domain: toList(filters.domain),
		max_age_days: positive(options.maxAgeDays),
		exclude_stale: options.excludeStale === true ? true : undefined,
		prompt: typeof options.prompt === 'string' ? options.prompt : undefined,
	});
}

function format(ctx: IExecuteFunctions, i: number, idField: string, simplify: (r: IDataObject) => IDataObject) {
	const mode = ctx.getNodeParameter('output', i, 'simplified') as OutputMode;
	const fields = mode === 'fields' ? (ctx.getNodeParameter('fields', i, []) as string[]) : [];
	return (r: IDataObject) => shape(r, mode, fields, idField, simplify);
}

const notFound = (i: number, options: IDataObject, res: LeadsetsResponse): INodeExecutionData[] => [
	{ json: withUsageInfo({ found: false, reason: 'not_found' }, options, res), pairedItem: { item: i } },
];

export async function executeCompany(
	this: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<INodeExecutionData[]> {
	const options = readOptions(this, i);
	const retry = retrySettings(options);

	if (operation === 'getAll') {
		const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
		const body = buildCompanySearchBody(filters, options);
		if (this.getNodeParameter('countOnly', i, false) as boolean) {
			const res = await leadsetsRequest.call(this, {
				method: 'POST',
				path: '/companies/search',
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
			path: '/companies/search',
			body,
			returnAll,
			limit,
			retry,
			itemIndex: i,
			startCursor: typeof options.startCursor === 'string' ? options.startCursor.trim() : undefined,
		});
		if (result.stopped) hintStopped(this, result.stopped);
		const fmt = format(this, i, 'company_id', simplifyCompany);
		return result.pages.flatMap((page) =>
			page.items.map((c) => ({ json: withUsageInfo(fmt(c), options, page.response), pairedItem: { item: i } })),
		);
	}

	if (operation === 'enrich') {
		const identifyBy = this.getNodeParameter('identifyBy', i) as string;
		let body: IDataObject;
		if (identifyBy === 'linkedinUrl') {
			const url = (this.getNodeParameter('linkedinUrl', i) as string).trim();
			if (!/linkedin\.com\/company\//i.test(url)) {
				throw new NodeOperationError(
					this.getNode(),
					"The 'LinkedIn URL' must be a LinkedIn company page, such as https://www.linkedin.com/company/quillford",
					{ itemIndex: i },
				);
			}
			body = { linkedin_url: url };
		} else {
			const domain = (this.getNodeParameter('domain', i) as string).trim();
			if (!domain) throw new NodeOperationError(this.getNode(), "Fill in 'Domain'", { itemIndex: i });
			body = { domain };
		}
		const res = await leadsetsRequest.call(this, {
			method: 'POST',
			path: '/companies/enrich',
			body: compact({ ...body, prompt: options.prompt as string | undefined }),
			idempotent: true,
			retry,
			itemIndex: i,
			allowNotFound: true,
		});
		if (res.notFound) return notFound(i, options, res);
		const company = (res.body.company ?? {}) as IDataObject;
		return [
			{
				json: withUsageInfo(format(this, i, 'company_id', simplifyCompany)(company), options, res),
				pairedItem: { item: i },
			},
		];
	}

	if (operation === 'scrapeWebsite') {
		const domain = (this.getNodeParameter('domain', i) as string).trim();
		const url = typeof options.url === 'string' ? options.url.trim() : '';
		if (!domain && !url) throw new NodeOperationError(this.getNode(), "Fill in 'Domain'", { itemIndex: i });
		const res = await leadsetsRequest.call(this, {
			method: 'POST',
			path: '/scrape/company',
			body: compact({ domain, url, max_pages: this.getNodeParameter('maxPages', i, 1) as number }),
			idempotent: true,
			retry,
			itemIndex: i,
			allowNotFound: true,
		});
		if (res.notFound) return notFound(i, options, res);
		const site: IDataObject = { ...res.body };
		delete site.usage;
		delete site.request_id;
		return [
			{
				json: withUsageInfo(format(this, i, 'domain', simplifyWebsite)(site), options, res),
				pairedItem: { item: i },
			},
		];
	}

	if (operation === 'getOpenRoles') {
		const domain = (this.getNodeParameter('domain', i) as string).trim();
		if (!domain) throw new NodeOperationError(this.getNode(), "Fill in 'Domain'", { itemIndex: i });
		const res = await leadsetsRequest.call(this, {
			method: 'POST',
			path: '/scrape/jobs',
			body: compact({
				domain,
				limit: this.getNodeParameter('maxRoles', i, 25) as number,
				max_pages: positive(options.maxPages),
			}),
			idempotent: true,
			retry,
			itemIndex: i,
			allowNotFound: true,
		});
		if (res.notFound) return notFound(i, options, res);
		const jobs = Array.isArray(res.body.jobs) ? (res.body.jobs as IDataObject[]) : [];
		const context = {
			domain: res.body.domain ?? domain,
			company: res.body.company ?? null,
			careers_url: res.body.careers_url ?? null,
		};
		if (jobs.length === 0) {
			return [
				{
					json: withUsageInfo({ ...context, found: true, count: 0 }, options, res),
					pairedItem: { item: i },
				},
			];
		}
		return jobs.map((job) => ({
			json: withUsageInfo({ ...job, ...context }, options, res),
			pairedItem: { item: i },
		}));
	}

	throw new NodeOperationError(this.getNode(), `The operation '${operation}' is not supported for companies`, {
		itemIndex: i,
	});
}
