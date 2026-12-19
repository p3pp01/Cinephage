import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb, destroyTestDb, type TestDatabase } from '../../../../test/db-helper';
import { subtitleProviders } from '#lib/server/db/schema.js';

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

const { SubtitleProviderManager } = await import('./SubtitleProviderManager');

afterAll(() => {
	destroyTestDb(testDb);
});

describe('SubtitleProviderManager.recordQuotaExhausted', () => {
	const manager = SubtitleProviderManager.getInstance();

	function row() {
		return testDb.db.select().from(subtitleProviders).where(eq(subtitleProviders.id, 'os')).get()!;
	}

	beforeEach(() => {
		testDb.db.delete(subtitleProviders).run();
		testDb.db
			.insert(subtitleProviders)
			.values({
				id: 'os',
				name: 'OpenSubtitles',
				implementation: 'opensubtitles',
				enabled: true,
				priority: 25,
				requestsPerMinute: 40,
				consecutiveFailures: 1
			})
			.run();
	});

	it('throttles until the reset without counting a failure', async () => {
		const reset = new Date(Date.now() + 5 * 3600 * 1000);

		await manager.recordQuotaExhausted('os', reset);

		const saved = row();
		expect(saved.throttledUntil).toBe(reset.toISOString());
		expect(saved.lastError).toMatch(/^DownloadLimitExceeded: /);
		expect(saved.consecutiveFailures).toBe(1);
	});

	it('keeps the throttle through a later success', async () => {
		const reset = new Date(Date.now() + 5 * 3600 * 1000);
		await manager.recordQuotaExhausted('os', reset);

		await manager.recordSuccess('os');

		expect(row().throttledUntil).toBe(reset.toISOString());
	});

	it('ignores a reset time already past', async () => {
		await manager.recordQuotaExhausted('os', new Date(Date.now() - 1000));

		expect(row().throttledUntil).toBeNull();
	});
});
