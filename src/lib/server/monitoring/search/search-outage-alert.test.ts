import { beforeEach, describe, expect, it, vi } from 'vitest';

const publishSearchOutage = vi.hoisted(() => vi.fn());
vi.mock('#lib/server/notifications/core/app-events.js', () => ({ publishSearchOutage }));

const { reportSearchOutages, resetSearchOutageAlerts } = await import('./search-outage-alert.js');

const outage = { searched: true, error: 'All 2 indexers failed: A: HTTP 503; B: HTTP 503' };
const noResults = { searched: true };
const skipped = { searched: false, error: 'All 2 indexers failed: stale' };

beforeEach(() => {
	resetSearchOutageAlerts();
	publishSearchOutage.mockClear();
});

describe('reportSearchOutages', () => {
	it('notifies when a run could not reach the indexers, with the count and an example', () => {
		reportSearchOutages('missing', 'Missing Content Search', [outage, outage, noResults]);

		expect(publishSearchOutage).toHaveBeenCalledWith({
			taskName: 'Missing Content Search',
			count: 2,
			error: outage.error
		});
	});

	it('notifies once for an outage lasting several runs, again after a recovery', () => {
		reportSearchOutages('missing', 'Missing Content Search', [outage]);
		reportSearchOutages('missing', 'Missing Content Search', [outage]);
		expect(publishSearchOutage).toHaveBeenCalledTimes(1);

		reportSearchOutages('missing', 'Missing Content Search', [noResults]);
		reportSearchOutages('missing', 'Missing Content Search', [outage]);
		expect(publishSearchOutage).toHaveBeenCalledTimes(2);
	});

	it('keeps tasks apart', () => {
		reportSearchOutages('missing', 'Missing Content Search', [outage]);
		reportSearchOutages('upgrade', 'Upgrade Search', [outage]);
		expect(publishSearchOutage).toHaveBeenCalledTimes(2);
	});

	it('ignores runs that searched nothing, and ordinary failures', () => {
		reportSearchOutages('missing', 'Missing Content Search', [skipped]);
		reportSearchOutages('missing', 'Missing Content Search', [
			{ searched: true, error: 'All releases rejected or failed to grab' }
		]);
		expect(publishSearchOutage).not.toHaveBeenCalled();
	});
});
