/**
 * The cancellation signal of the queued search running in this async context.
 *
 * A queued search runs through movie, series, season and episode searches and
 * two cascading strategies before anything is grabbed. Threading a signal
 * through every one of those signatures would touch dozens of functions, so
 * the queue worker runs the search inside this context instead. The
 * orchestrator reads it to close in-flight indexer requests, and the grab
 * service reads it to refuse a grab once the search was cancelled.
 *
 * The context goes inert when its search ends: a timer or lazily started
 * service created during the search inherits the context, and must not be
 * cancelled by a search that finished long ago.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

interface SearchJobContext {
	signal: AbortSignal;
	active: boolean;
}

const storage = new AsyncLocalStorage<SearchJobContext>();

export class SearchCancelledError extends Error {
	constructor() {
		// "aborted" keeps the orchestrator from counting it as an indexer failure.
		super('Search aborted: cancelled');
		this.name = 'SearchCancelledError';
	}
}

/** Run `fn` as a queued search that `signal` can cancel. */
export async function runInSearchJob<T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
	const context: SearchJobContext = { signal, active: true };
	return storage.run(context, async () => {
		try {
			return await fn();
		} finally {
			context.active = false;
		}
	});
}

/** The signal of the queued search running here, if one is still running. */
export function currentSearchJobSignal(): AbortSignal | undefined {
	const context = storage.getStore();
	return context?.active ? context.signal : undefined;
}

/** Throw when the queued search running here was cancelled. */
export function throwIfSearchJobCancelled(): void {
	if (currentSearchJobSignal()?.aborted) {
		throw new SearchCancelledError();
	}
}
