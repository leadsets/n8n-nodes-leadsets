import type { IDataObject, IExecuteFunctions, INodeExecutionData, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { optionsCollection, readOptions, retrySettings, withUsageInfo } from '../shared/options';
import type { LeadsetsResponse } from '../shared/transport';
import { asNodeError, leadsetsRequest } from '../shared/transport';

const R = 'email';

/** Most emails one verify call takes. */
export const VERIFY_BATCH = 100;

export const emailOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [R] } },
	options: [
		{
			name: 'Verify',
			value: 'verify',
			description:
				'Check whether an email can receive mail: verified, catch_all, unknown or invalid. Items are sent in groups of up to 100.',
			action: 'Verify email',
		},
	],
	default: 'verify',
};

export const emailFields: INodeProperties[] = [
	{
		displayName: 'Email',
		name: 'email',
		type: 'string',
		placeholder: 'e.g. maya@quillford.io',
		required: true,
		default: '',
		displayOptions: { show: { resource: [R], operation: ['verify'] } },
		description:
			"The email to verify, one per item, usually mapped from the previous node. Each email that gets a status uses 1 enrichment record. Statuses: verified (the mailbox exists and accepts mail), catch_all (the domain accepts every address, so this mailbox can't be confirmed), unknown (the check could not decide), invalid (the address does not exist or cannot receive mail).",
	},
	optionsCollection(R, 'verify', [
		{
			displayName: 'Skip Empty Emails',
			name: 'skipEmpty',
			type: 'boolean',
			default: true,
			description:
				"Whether to pass items with no email through with status null and reason 'no_email' instead of stopping the workflow",
		},
	]),
];

interface Pending {
	index: number;
	email: string;
	options: IDataObject;
}

/** Split into groups of at most `size` different emails, keeping input order. */
export function batchEmails(emails: string[], size = VERIFY_BATCH): string[][] {
	const unique = [...new Set(emails)];
	const out: string[][] = [];
	for (let n = 0; n < unique.length; n += size) out.push(unique.slice(n, n + size));
	return out;
}

/**
 * One output item per input item. Emails from all items are grouped into calls of up to 100
 * and the results are mapped back by lower-cased address.
 */
export async function executeEmailVerify(this: IExecuteFunctions): Promise<INodeExecutionData[]> {
	const items = this.getInputData();
	const out: Array<INodeExecutionData | undefined> = new Array(items.length);
	const pending: Pending[] = [];

	for (let i = 0; i < items.length; i++) {
		const options = readOptions(this, i);
		try {
			const raw = this.getNodeParameter('email', i, '') as string;
			const email = (typeof raw === 'string' ? raw : String(raw ?? '')).trim().toLowerCase();
			if (!email) {
				if (options.skipEmpty !== false) {
					out[i] = {
						json: { email: null, status: null, confidence: null, checked_at: null, reason: 'no_email' },
						pairedItem: { item: i },
					};
					continue;
				}
				throw new NodeOperationError(this.getNode(), "The 'Email' field is empty", {
					description: "Map an email into 'Email', or turn on 'Skip Empty Emails' in Options.",
					itemIndex: i,
				});
			}
			pending.push({ index: i, email, options });
		} catch (error) {
			if (this.continueOnFail()) {
				out[i] = { json: { error: (error as Error).message }, pairedItem: { item: i } };
				continue;
			}
			throw asNodeError(this.getNode(), error, i);
		}
	}

	// The first pending item's options drive retries for every call.
	const first = pending[0];
	const retry = retrySettings(first?.options ?? {});
	const results = new Map<string, { result: IDataObject; response: LeadsetsResponse }>();
	const failures = new Map<string, Error>();

	for (const batch of batchEmails(pending.map((p) => p.email))) {
		try {
			const res = await leadsetsRequest.call(this, {
				method: 'POST',
				path: '/emails/verify',
				body: batch.length === 1 ? { email: batch[0] } : { emails: batch },
				idempotent: true,
				retry,
				itemIndex: pending.find((p) => p.email === batch[0])?.index,
			});
			const list = Array.isArray(res.body.results) ? (res.body.results as IDataObject[]) : [];
			for (const r of list) {
				if (typeof r.email === 'string') results.set(r.email.toLowerCase(), { result: r, response: res });
			}
		} catch (error) {
			if (!this.continueOnFail()) throw asNodeError(this.getNode(), error);
			for (const email of batch) failures.set(email, error as Error);
		}
	}

	for (const p of pending) {
		const failed = failures.get(p.email);
		if (failed) {
			out[p.index] = { json: { error: failed.message }, pairedItem: { item: p.index } };
			continue;
		}
		const hit = results.get(p.email);
		const json: IDataObject = hit
			? { ...hit.result }
			: { email: p.email, status: null, confidence: null, checked_at: null, mx_provider: null, reason: 'not_checked' };
		if (json.status === null && json.reason === undefined) json.reason = 'not_checked';
		out[p.index] = {
			json: hit ? withUsageInfo(json, p.options, hit.response) : json,
			pairedItem: { item: p.index },
		};
	}

	return out.filter((x): x is INodeExecutionData => x !== undefined);
}
