/**
 * Turns the per-indexer part of a search result into an outcome the
 * monitoring history can show.
 *
 * The orchestrator runs every indexer with allSettled and never throws when
 * they all fail, so without this an outage looks exactly like "nothing was
 * released yet" (no_results), which the Searches tab hides by default.
 */

import type { IndexerSearchResult, RejectedIndexer } from '../types/index.js';

export interface IndexerOutcome {
	/** Set when no indexer gave a usable answer: the search did not really happen. */
	error?: string;
	/** Set when some, but not all, indexers failed. */
	partialFailure?: string;
}

interface SearchOutcomeInput {
	indexerResults?: IndexerSearchResult[];
	rejectedIndexers?: RejectedIndexer[];
	fromCache?: boolean;
}

const MAX_MESSAGE_LENGTH = 120;
const MAX_LISTED = 3;

function shorten(message: string): string {
	const oneLine = message.replace(/\s+/g, ' ').trim();
	return oneLine.length > MAX_MESSAGE_LENGTH
		? `${oneLine.slice(0, MAX_MESSAGE_LENGTH - 1)}…`
		: oneLine;
}

function listNames(parts: string[]): string {
	const listed = parts.slice(0, MAX_LISTED).join('; ');
	const rest = parts.length - MAX_LISTED;
	return rest > 0 ? `${listed}; +${rest} more` : listed;
}

const UNAVAILABLE_LABEL: Partial<Record<RejectedIndexer['reason'], string>> = {
	disabled: 'disabled',
	backoff: 'temporarily paused'
};

export function summarizeIndexerOutcome(result: SearchOutcomeInput): IndexerOutcome {
	if (result.fromCache) return {};

	const answered = result.indexerResults ?? [];
	if (answered.length === 0) {
		const unavailable = (result.rejectedIndexers ?? []).filter(
			(r) => UNAVAILABLE_LABEL[r.reason] !== undefined
		);
		if (unavailable.length > 0) {
			return {
				error: `No indexer available: ${listNames(
					unavailable.map((r) => `${r.indexerName} (${UNAVAILABLE_LABEL[r.reason]})`)
				)}`
			};
		}
		return { error: 'No enabled indexer can run this search' };
	}

	const failed = answered.filter((r) => r.error);
	if (failed.length === 0) return {};

	const details = listNames(failed.map((r) => `${r.indexerName}: ${shorten(r.error ?? '')}`));
	if (failed.length === answered.length) {
		const label = failed.length === 1 ? 'The only indexer' : `All ${failed.length} indexers`;
		return { error: `${label} failed: ${details}` };
	}
	return {
		partialFailure: `${failed.length} of ${answered.length} indexers failed: ${details}`
	};
}

const OUTAGE_PATTERN =
	/^(No indexer available: |No enabled indexer can run this search$|The only indexer failed: |All \d+ indexers failed: )/;

/**
 * Whether an error is one summarizeIndexerOutcome reported, i.e. the search
 * never really reached an indexer. Such an attempt must not count as a search
 * for the item's cooldown: it should be retried once the indexers recover.
 */
export function isIndexerOutageMessage(message: string | null | undefined): boolean {
	return !!message && OUTAGE_PATTERN.test(message);
}
