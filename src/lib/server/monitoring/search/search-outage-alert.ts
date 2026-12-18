/**
 * Notifies when a scheduled search run could not reach any indexer for some
 * of its items. Since those searches are recorded as errors in the history,
 * nothing breaks loudly: without this, an outage only shows up when someone
 * opens the Searches tab.
 *
 * One notification per task when the outage starts; it re-arms after a run
 * whose searches all reached an indexer, so an outage lasting many runs
 * notifies once.
 */

import { isIndexerOutageMessage } from '#lib/server/indexers/search/indexer-outcome.js';
import { publishSearchOutage } from '#lib/server/notifications/core/app-events.js';
import { TransitionLatch } from '#lib/server/notifications/core/transitions.js';

const latch = new TransitionLatch();

interface SearchedItem {
	searched: boolean;
	error?: string;
}

export function reportSearchOutages(
	taskKey: string,
	taskName: string,
	items: readonly SearchedItem[]
): void {
	const searched = items.filter((item) => item.searched);
	// A run that searched nothing says nothing about the indexers.
	if (searched.length === 0) return;

	const outages = searched.filter((item) => isIndexerOutageMessage(item.error));
	if (outages.length === 0) {
		latch.observe(taskKey, 'recovered');
		return;
	}
	if (latch.observe(taskKey, 'unhealthy')) {
		publishSearchOutage({ taskName, count: outages.length, error: outages[0].error ?? '' });
	}
}

/** Test hook: forget every task's state. */
export function resetSearchOutageAlerts(): void {
	latch.clear();
}
