import type { IExecuteFunctions, INodeExecutionData, INodeProperties } from 'n8n-workflow';
import { optionsCollection, readOptions, retrySettings } from '../shared/options';
import { leadsetsRequest } from '../shared/transport';

const R = 'account';

export const accountOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [R] } },
	options: [
		{
			name: 'Get Usage',
			value: 'getUsage',
			description:
				'See what is left in every meter and when each window resets. Free to call and not counted as a request. Run it first to pace a big workflow.',
			action: 'Get account usage',
		},
	],
	default: 'getUsage',
};

export const accountFields: INodeProperties[] = [optionsCollection(R, 'getUsage', [], { usageInfo: false })];

export async function executeAccount(
	this: IExecuteFunctions,
	_operation: string,
	i: number,
): Promise<INodeExecutionData[]> {
	const options = readOptions(this, i);
	// GET /usage ignores Idempotency-Key, so none is sent.
	const res = await leadsetsRequest.call(this, {
		method: 'GET',
		path: '/usage',
		idempotent: false,
		retry: retrySettings(options),
		itemIndex: i,
	});
	return [{ json: res.body, pairedItem: { item: i } }];
}
