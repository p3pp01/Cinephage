import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

import { createTestDb, destroyTestDb, type TestDatabase } from '../../../../test/db-helper.js';
import {
	indexers as indexersTable,
	indexerStatus as indexerStatusTable
} from '#lib/server/db/schema.js';
import {
	isQuotaExceededMessage,
	nextUtcMidnight,
	classifyIndexerLimit,
	quotaResetTime,
	rateLimitBackoffMs,
	DEFAULT_STATUS_CONFIG
} from './types.js';

const testDb: TestDatabase = createTestDb();

vi.mock('#lib/server/db/index.js', () => ({
	get db() {
		return testDb.db;
	},
	get sqlite() {
		return testDb.sqlite;
	},
	initializeDatabase: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('#lib/logging/index.js', () => ({
	logger: {
		info: vi.fn(),
		error: vi.fn(),
		warn: vi.fn(),
		debug: vi.fn(),
		child: vi.fn().mockReturnThis()
	},
	createChildLogger: vi.fn(() => ({
		info: vi.fn(),
		error: vi.fn(),
		warn: vi.fn(),
		debug: vi.fn(),
		child: vi.fn().mockReturnThis()
	}))
}));

const publishHealthIssue = vi.fn();
vi.mock('#lib/server/notifications/core/app-events.js', () => ({
	publishHealthIssue: (...args: unknown[]) => publishHealthIssue(...args)
}));

const { PersistentStatusTracker } = await import('./PersistentStatusTracker.js');

// One teardown for the whole file: closing the DB inside a describe kills it for
// every describe that follows, which only shows up as "connection is not open".
afterAll(() => {
	destroyTestDb(testDb);
});

function seedIndexer(): string {
	const id = randomUUID();
	const now = new Date().toISOString();
	testDb.db
		.insert(indexersTable)
		.values({
			id,
			name: 'Test Indexer',
			definitionId: 'test-definition',
			enabled: true,
			isBuiltIn: false,
			baseUrl: 'https://example.test',
			priority: 25,
			enableAutomaticSearch: true,
			enableInteractiveSearch: true,
			createdAt: now,
			updatedAt: now
		})
		.run();
	return id;
}

describe('isQuotaExceededMessage', () => {
	it('matches real-world indexer quota messages', () => {
		expect(
			isQuotaExceededMessage('Indexer API error 500: Daily API request limit of 10000 reached')
		).toBe(true);
		expect(isQuotaExceededMessage('429 Too Many Requests')).toBe(true);
		expect(isQuotaExceededMessage('Rate limit exceeded, try again later')).toBe(true);
	});

	it('does not match ordinary connectivity errors', () => {
		expect(isQuotaExceededMessage('Connection refused')).toBe(false);
		expect(isQuotaExceededMessage('HTTP 403 Forbidden')).toBe(false);
		expect(isQuotaExceededMessage('Cloudflare protection on example.com')).toBe(false);
	});
});

describe('nextUtcMidnight', () => {
	it('returns the next UTC day boundary strictly after the given time', () => {
		const from = new Date('2026-03-05T14:30:00.000Z');
		const next = nextUtcMidnight(from);
		expect(next.toISOString()).toBe('2026-03-06T00:00:00.000Z');
	});
});

describe('PersistentStatusTracker.recordQuotaExceeded', () => {
	let tracker: InstanceType<typeof PersistentStatusTracker>;

	beforeAll(() => {
		tracker = new PersistentStatusTracker();
	});

	beforeEach(() => {
		testDb.db.delete(indexerStatusTable).run();
		testDb.db.delete(indexersTable).run();
	});

	it('disables the indexer immediately with reason quota_exceeded until next UTC midnight', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);

		await tracker.recordQuotaExceeded(id, 'Daily API request limit of 10000 reached');

		const status = await tracker.getStatus(id);
		expect(status.isDisabled).toBe(true);
		expect(status.disabledReason).toBe('quota_exceeded');
		expect(status.health).toBe('disabled');
		expect(status.disabledUntil).toBeInstanceOf(Date);
		expect(status.recentFailures[0]?.message).toContain('Daily API request limit');

		expect(tracker.canUse(id)).toBe(false);
	});

	it('does not require consecutive failures before disabling, unlike recordFailure', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);

		// A single quota-exceeded report is enough - no need for repeated failures.
		await tracker.recordQuotaExceeded(id, 'Rate limit exceeded');

		const status = await tracker.getStatus(id);
		expect(status.consecutiveFailures).toBe(0);
		expect(status.isDisabled).toBe(true);
	});

	it('re-enables with a full reset (not the halved-failure warning state) once the window passes', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);
		await tracker.recordQuotaExceeded(id, 'Daily limit reached');

		const status = await tracker.getStatus(id);
		// Simulate the reset window having already passed.
		status.disabledUntil = new Date(Date.now() - 1000);

		expect(tracker.canUse(id)).toBe(true);
		const afterReset = await tracker.getStatus(id);
		expect(afterReset.isDisabled).toBe(false);
		expect(afterReset.disabledReason).toBeUndefined();
		expect(afterReset.consecutiveFailures).toBe(0);
		expect(afterReset.health).toBe('healthy');
	});
});

describe('classifyIndexerLimit', () => {
	it('tells an exhausted quota from a short rate limit', () => {
		expect(classifyIndexerLimit('Daily API request limit of 10000 reached')).toBe('quota');
		expect(classifyIndexerLimit('Request limit reached')).toBe('quota');
		expect(classifyIndexerLimit('Hourly grab limit exceeded')).toBe('quota');
		expect(classifyIndexerLimit('API quota used up')).toBe('quota');
		expect(classifyIndexerLimit('Limit reached')).toBe('quota');

		expect(classifyIndexerLimit('HTTP 429: Too Many Requests')).toBe('rate_limit');
		expect(classifyIndexerLimit('HTTP 429: ')).toBe('rate_limit');
		expect(classifyIndexerLimit('Rate limit exceeded, try again later')).toBe('rate_limit');
		expect(classifyIndexerLimit('API rate-limited')).toBe('rate_limit');

		expect(classifyIndexerLimit('Connection refused')).toBeNull();
		expect(classifyIndexerLimit('HTTP 4290 nonsense')).toBeNull();
	});

	it('resets an hourly quota at the next hour and any other at the next UTC day', () => {
		const from = new Date('2026-03-05T14:37:12.000Z');
		expect(quotaResetTime('Hourly API limit reached', from).toISOString()).toBe(
			'2026-03-05T15:00:00.000Z'
		);
		expect(quotaResetTime('Daily API request limit reached', from).toISOString()).toBe(
			'2026-03-06T00:00:00.000Z'
		);
	});

	it('backs off 1, 5, 15, 30 then 60 minutes', () => {
		expect([1, 2, 3, 4, 5, 9].map((n) => rateLimitBackoffMs(n) / 60_000)).toEqual([
			1, 5, 15, 30, 60, 60
		]);
	});
});

describe('PersistentStatusTracker.recordRateLimited', () => {
	let tracker: InstanceType<typeof PersistentStatusTracker>;

	beforeEach(() => {
		tracker = new PersistentStatusTracker();
		testDb.db.delete(indexerStatusTable).run();
		testDb.db.delete(indexersTable).run();
		publishHealthIssue.mockClear();
	});

	const minutesUntil = (date: Date | undefined) =>
		Math.round(((date?.getTime() ?? 0) - Date.now()) / 60_000);

	it('pauses the indexer for minutes, not until midnight, and longer on each hit in a row', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);

		await tracker.recordRateLimited(id, 'HTTP 429: Too Many Requests');
		let status = await tracker.getStatus(id);
		expect(status.isDisabled).toBe(true);
		expect(status.disabledReason).toBe('rate_limited');
		expect(minutesUntil(status.disabledUntil)).toBe(1);
		expect(tracker.canUse(id)).toBe(false);

		await tracker.recordRateLimited(id, 'HTTP 429: Too Many Requests');
		status = await tracker.getStatus(id);
		expect(minutesUntil(status.disabledUntil)).toBe(5);
	});

	it('does not shorten a longer disable already in place', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);
		await tracker.recordQuotaExceeded(id, 'Daily API request limit reached');
		const quotaUntil = (await tracker.getStatus(id)).disabledUntil;

		await tracker.recordRateLimited(id, 'Too many requests');

		const status = await tracker.getStatus(id);
		expect(status.disabledReason).toBe('quota_exceeded');
		expect(status.disabledUntil).toEqual(quotaUntil);
	});

	it('comes back after the pause without touching the failure count', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);
		await tracker.recordRateLimited(id, 'Too many requests');

		const status = await tracker.getStatus(id);
		expect(status.consecutiveFailures).toBe(0);
		status.disabledUntil = new Date(Date.now() - 1000);

		expect(tracker.canUse(id)).toBe(true);
		const after = await tracker.getStatus(id);
		expect(after.isDisabled).toBe(false);
		expect(after.disabledReason).toBeUndefined();
		expect(after.consecutiveFailures).toBe(0);
	});

	it('does not send a health notification for a short pause', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);
		await tracker.recordRateLimited(id, 'Too many requests');
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(publishHealthIssue).not.toHaveBeenCalled();
	});
});

describe('PersistentStatusTracker.recordFailure', () => {
	// Tighter than production on purpose: the default only increments once per
	// 30s, which makes the disable threshold unreachable inside one test.
	const config = {
		...DEFAULT_STATUS_CONFIG,
		failuresBeforeDisable: 2,
		minFailureIncrementIntervalMs: 0
	};
	let tracker: InstanceType<typeof PersistentStatusTracker>;

	beforeAll(() => {
		tracker = new PersistentStatusTracker(config);
	});

	beforeEach(() => {
		testDb.db.delete(indexerStatusTable).run();
		testDb.db.delete(indexersTable).run();
	});

	it('disables the indexer once failures reach the configured threshold', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);

		await tracker.recordFailure(id, 'Connection refused');
		const afterOne = await tracker.getStatus(id);
		expect(afterOne.consecutiveFailures).toBe(1);
		expect(afterOne.isDisabled).toBe(false);

		await tracker.recordFailure(id, 'Connection refused');
		const afterTwo = await tracker.getStatus(id);
		expect(afterTwo.isDisabled).toBe(true);
		expect(afterTwo.disabledReason).toBe('consecutive_failures');
	});

	it('records a manual test failure without letting it disable the indexer', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);

		for (let attempt = 0; attempt < 3; attempt++) {
			await tracker.recordFailure(
				id,
				'Cloudflare protection detected on rutracker.org',
				undefined,
				{
					countsTowardsDisable: false
				}
			);
		}

		const status = await tracker.getStatus(id);
		expect(status.consecutiveFailures).toBeGreaterThan(0);
		expect(status.isDisabled).toBe(false);
		expect(status.recentFailures[0]?.message).toContain('Cloudflare protection');
	});
});

describe('PersistentStatusTracker health_issue notification', () => {
	const config = {
		...DEFAULT_STATUS_CONFIG,
		failuresBeforeDisable: 3,
		minFailureIncrementIntervalMs: 0
	};
	let tracker: InstanceType<typeof PersistentStatusTracker>;

	beforeAll(() => {
		tracker = new PersistentStatusTracker(config);
	});

	beforeEach(() => {
		testDb.db.delete(indexerStatusTable).run();
		testDb.db.delete(indexersTable).run();
		publishHealthIssue.mockClear();
	});

	const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

	it('notifies once when an indexer starts failing, not on every failure', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);

		await tracker.recordFailure(id, 'Connection refused');
		await flush();
		expect(publishHealthIssue).not.toHaveBeenCalled();

		await tracker.recordFailure(id, 'Connection refused');
		await tracker.recordFailure(id, 'Connection refused');
		await tracker.recordFailure(id, 'Connection refused');
		await flush();

		expect(publishHealthIssue).toHaveBeenCalledTimes(1);
		expect(publishHealthIssue).toHaveBeenCalledWith({
			source: 'indexer',
			name: 'Test Indexer',
			message: 'Connection refused'
		});
	});

	it('re-arms only after the indexer fully recovers', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);

		await tracker.recordFailure(id, 'timeout');
		await tracker.recordFailure(id, 'timeout');
		await flush();
		expect(publishHealthIssue).toHaveBeenCalledTimes(1);

		// One success leaves a failure on the books: still not recovered.
		await tracker.recordSuccess(id);
		await tracker.recordFailure(id, 'timeout');
		await flush();
		expect(publishHealthIssue).toHaveBeenCalledTimes(1);

		// Enough successes to clear every failure re-arms the latch.
		for (let i = 0; i < 3; i++) await tracker.recordSuccess(id);
		await tracker.recordFailure(id, 'timeout');
		await tracker.recordFailure(id, 'timeout');
		await flush();
		expect(publishHealthIssue).toHaveBeenCalledTimes(2);
	});

	it('does not notify for a manual disable', async () => {
		const id = seedIndexer();
		await tracker.initialize(id, true, 25);
		await tracker.disable(id);
		await tracker.recordFailure(id, 'timeout');
		await tracker.recordFailure(id, 'timeout');
		await flush();
		expect(publishHealthIssue).not.toHaveBeenCalled();
	});
});
