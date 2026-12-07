import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import type { RateLimitInfo, RetrySettings } from './transport';
import { DEFAULT_RETRY } from './transport';

const show = (resource: string, operation: string[]) => ({ show: { resource: [resource], operation } });

/** Options every operation shares: retry behaviour and usage info. */
const COMMON_OPTIONS: INodeProperties[] = [
	{
		displayName: 'Include Usage Info',
		name: 'includeUsageInfo',
		type: 'boolean',
		default: false,
		description:
			"Whether to add a '_leadsets' field to each item with the usage left, the request ID and the rate limit headers",
	},
	{
		displayName: 'Max Retries',
		name: 'maxRetries',
		type: 'number',
		typeOptions: { minValue: 0, maxValue: 10 },
		default: 3,
		description:
			'How many times to retry a call when Leadsets asks to wait or is briefly unavailable. Retries reuse the same request key, so nothing is counted twice.',
	},
	{
		displayName: 'Max Wait Per Retry (Seconds)',
		name: 'maxWaitSeconds',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 3600 },
		default: 60,
		description:
			'Longest time to wait before one retry. If Leadsets asks for a longer wait (a usage window can reset hours away), the node stops with the reset time instead of holding the workflow open.',
	},
	{
		displayName: 'Retry On Rate Limit',
		name: 'retryOnRateLimit',
		type: 'boolean',
		default: true,
		description:
			'Whether to wait and retry when a usage window is full or too many searches are running. Weekly limits never wait.',
	},
];

export const REQUEST_NOTE: INodeProperties = {
	displayName: 'Request Note',
	name: 'prompt',
	type: 'string',
	default: '',
	typeOptions: { rows: 2 },
	placeholder: 'e.g. Find sales leaders at SaaS companies in the US',
	description:
		'Optional note in plain words, up to 1,000 characters. Leadsets stores it with the request log so you can find the call later. It does not change the results.',
};

/** The "Options" collection for one operation, with its own options plus the shared ones, sorted. */
export function optionsCollection(
	resource: string,
	operation: string,
	extra: INodeProperties[] = [],
	settings: { usageInfo?: boolean } = {},
): INodeProperties {
	const common = settings.usageInfo === false ? COMMON_OPTIONS.filter((o) => o.name !== 'includeUsageInfo') : COMMON_OPTIONS;
	const options = [...extra, ...common].sort((a, b) => a.displayName.localeCompare(b.displayName));
	return {
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show(resource, [operation]),
		options,
	};
}

export function readOptions(ctx: IExecuteFunctions, itemIndex: number): IDataObject {
	return ctx.getNodeParameter('options', itemIndex, {}) as IDataObject;
}

export function retrySettings(options: IDataObject): RetrySettings {
	const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
	return {
		retryOnRateLimit:
			typeof options.retryOnRateLimit === 'boolean' ? options.retryOnRateLimit : DEFAULT_RETRY.retryOnRateLimit,
		maxRetries: Math.max(0, Math.floor(num(options.maxRetries, DEFAULT_RETRY.maxRetries))),
		maxWaitSeconds: Math.max(1, num(options.maxWaitSeconds, DEFAULT_RETRY.maxWaitSeconds)),
	};
}

/** Adds `_leadsets` when the user asked for usage info. */
export function withUsageInfo(
	json: IDataObject,
	options: IDataObject,
	response: { body: IDataObject; rateLimit: RateLimitInfo },
): IDataObject {
	if (options.includeUsageInfo !== true) return json;
	return {
		...json,
		_leadsets: {
			usage: (response.body.usage as IDataObject | undefined) ?? null,
			request_id: (response.body.request_id as string | undefined) ?? null,
			rateLimit: response.rateLimit as IDataObject,
		},
	};
}

/** The "Output" parameter (Simplified, Raw, Selected Fields) for AI tool friendly output. */
export function outputProperties(
	resource: string,
	operations: string[],
	fields: Array<{ name: string; value: string }>,
	idField: string,
): INodeProperties[] {
	return [
		{
			displayName: 'Output',
			name: 'output',
			type: 'options',
			default: 'simplified',
			displayOptions: show(resource, operations),
			options: [
				{
					name: 'Simplified',
					value: 'simplified',
					description: 'Return the 10 most used fields, flattened',
				},
				{
					name: 'Raw',
					value: 'raw',
					description: 'Return every field Leadsets sends',
				},
				{
					name: 'Selected Fields',
					value: 'fields',
					description: 'Choose the fields to return',
				},
			],
		},
		{
			displayName: 'Fields',
			name: 'fields',
			type: 'multiOptions',
			default: [],
			displayOptions: { show: { resource: [resource], operation: operations, output: ['fields'] } },
			options: fields,
			description: `Fields to return. '${idField}' is always included.`,
		},
	];
}
