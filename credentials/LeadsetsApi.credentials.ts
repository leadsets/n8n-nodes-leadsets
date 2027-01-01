import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class LeadsetsApi implements ICredentialType {
	name = 'leadsetsApi';

	displayName = 'Leadsets API';

	icon: Icon = {
		light: 'file:../nodes/Leadsets/leadsets.svg',
		dark: 'file:../nodes/Leadsets/leadsets.dark.svg',
	};

	documentationUrl = 'https://www.leadsets.ai/docs/authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			placeholder: 'e.g. ls_live_...',
			description:
				'Create a key in the Leadsets dashboard. Keys start with ls_live_. Sign up free at https://www.leadsets.ai/signup (1,000 free enrichments, 100 free search records and 50 scrape units, no card).',
		},
		{
			displayName:
				'Keys with full or data access can search, enrich, verify, scrape and get usage. Keys with read access can only get usage and pass this test.',
			name: 'accessNotice',
			type: 'notice',
			default: '',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
				'X-Leadsets-Client': 'n8n',
			},
		},
	};

	// GET /usage costs no records, is not counted as a request and works with every access level.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.leadsets.ai/v1',
			url: '/usage',
			method: 'GET',
			headers: { 'X-Leadsets-Client': 'n8n' },
		},
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 401,
					message: 'Invalid, revoked or expired API key.',
				},
			},
		],
	};
}
