import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { accountFields, accountOperations, executeAccount } from './resources/account';
import { companyFields, companyOperations, executeCompany } from './resources/company';
import { emailFields, emailOperations, executeEmailVerify } from './resources/email';
import { executePerson, personFields, personOperations } from './resources/person';
import { asNodeError } from './shared/transport';

export class Leadsets implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Leadsets',
		name: 'leadsets',
		icon: { light: 'file:leadsets.svg', dark: 'file:leadsets.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Search people and companies, enrich contacts, verify work emails and read company sites and open roles with the Leadsets API.',
		defaults: {
			name: 'Leadsets',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'leadsetsApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Account', value: 'account' },
					{ name: 'Company', value: 'company' },
					{ name: 'Email', value: 'email' },
					{ name: 'Person', value: 'person' },
				],
				default: 'person',
			},
			personOperations,
			companyOperations,
			emailOperations,
			accountOperations,
			...personFields,
			...companyFields,
			...emailFields,
			...accountFields,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;

		// Email verify groups emails from all items into calls of up to 100.
		if (resource === 'email') {
			if (operation !== 'verify') {
				throw new NodeOperationError(this.getNode(), `The operation '${operation}' is not supported for emails`);
			}
			return [await executeEmailVerify.call(this)];
		}

		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				let result: INodeExecutionData[];
				if (resource === 'person') result = await executePerson.call(this, operation, i);
				else if (resource === 'company') result = await executeCompany.call(this, operation, i);
				else if (resource === 'account') result = await executeAccount.call(this, operation, i);
				else {
					throw new NodeOperationError(this.getNode(), `The resource '${resource}' is not supported`, {
						itemIndex: i,
					});
				}
				returnData.push(...result);
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw asNodeError(this.getNode(), error, i);
			}
		}

		return [returnData];
	}
}
