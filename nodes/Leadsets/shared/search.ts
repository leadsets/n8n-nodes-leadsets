import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import type { LeadsetsResponse, RetrySettings } from './transport';
import { asNodeError, leadsetsRequest } from './transport';

/** Most records one search page can return. */
export const PAGE_SIZE = 100;

/** Stop after this many empty pages in a row, even if the API still sends a cursor. */
const MAX_EMPTY_PAGES = 3;

export interface SearchPage {
	items: IDataObject[];
	response: LeadsetsResponse;
}

export interface SearchResult {
	pages: SearchPage[];
	/** Set when paging stopped before the user's limit because a usage limit was reached. */
	stopped?: { reason: string; cursor: string | null };
}

function recordsLeft(usage: unknown): number | undefined {
	if (!usage || typeof usage !== 'object') return undefined;
	const u = usage as IDataObject;
	const v = u.search_records_left_8h ?? u.free_search_records_left;
	return typeof v === 'number' ? v : undefined;
}

const isLimitError = (e: unknown) =>
	e instanceof NodeApiError && (e.httpCode === '429' || e.httpCode === '402');

/**
 * Page a Leadsets search. Only `cursor` (and `limit`) change between pages. With Return All off,
 * the last page asks only for the records still needed, so the user never pays for more than the Limit.
 */
export async function searchPages(
	ctx: IExecuteFunctions,
	args: {
		path: string;
		body: IDataObject;
		returnAll: boolean;
		limit: number;
		retry: RetrySettings;
		itemIndex: number;
		startCursor?: string;
	},
): Promise<SearchResult> {
	const pages: SearchPage[] = [];
	let remaining = args.returnAll ? Number.POSITIVE_INFINITY : Math.max(1, Math.floor(args.limit));
	let cursor: string | undefined = args.startCursor || undefined;
	let emptyPages = 0;

	while (remaining > 0) {
		const body: IDataObject = { ...args.body, limit: Math.min(PAGE_SIZE, remaining) };
		if (cursor) body.cursor = cursor;

		let response: LeadsetsResponse;
		try {
			response = await leadsetsRequest.call(ctx, {
				method: 'POST',
				path: args.path,
				body,
				idempotent: true,
				retry: args.retry,
				itemIndex: args.itemIndex,
			});
		} catch (error) {
			// Keep what was already paid for; say where to resume.
			if (pages.length > 0 && isLimitError(error)) {
				return { pages, stopped: { reason: (error as NodeApiError).message, cursor: cursor ?? null } };
			}
			throw asNodeError(ctx.getNode(), error, args.itemIndex);
		}

		const items = Array.isArray(response.body.items) ? (response.body.items as IDataObject[]) : [];
		const taken = Number.isFinite(remaining) ? items.slice(0, remaining) : items;
		pages.push({ items: taken, response });
		remaining -= taken.length;

		const next = response.body.next_cursor;
		cursor = typeof next === 'string' && next.length > 0 ? next : undefined;
		if (!cursor) break;

		emptyPages = items.length === 0 ? emptyPages + 1 : 0;
		if (emptyPages >= MAX_EMPTY_PAGES) break;

		if (remaining > 0 && recordsLeft(response.body.usage) === 0) {
			return {
				pages,
				stopped: { reason: 'The search records for this usage window are used up.', cursor },
			};
		}
	}
	return { pages };
}

/** Tell the user why a search stopped early and how to resume it. */
export function hintStopped(ctx: IExecuteFunctions, stopped: { reason: string; cursor: string | null }) {
	const resume = stopped.cursor
		? ` To continue later, put this value in Options > Start Cursor: ${stopped.cursor}`
		: '';
	const message = `Leadsets search stopped before the limit. ${stopped.reason}${resume}`;
	const withHints = ctx as IExecuteFunctions & {
		addExecutionHints?: (...hints: Array<{ message: string; location?: string }>) => void;
	};
	if (typeof withHints.addExecutionHints === 'function') {
		withHints.addExecutionHints({ message, location: 'outputPane' });
	} else {
		ctx.logger?.warn(message);
	}
}
