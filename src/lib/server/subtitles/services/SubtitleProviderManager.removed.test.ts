import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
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

const { SubtitleProviderManager, REMOVED_PROVIDER_ERROR } =
	await import('./SubtitleProviderManager');

const { ensureProvidersRegistered } = await import('../providers/registry');

beforeAll(async () => {
	// Startup registers the built-in providers before anything else runs.
	await ensureProvidersRegistered();
});

afterAll(() => {
	destroyTestDb(testDb);
});

describe('SubtitleProviderManager with removed providers', () => {
	const manager = SubtitleProviderManager.getInstance();

	function seed(id: string, implementation: string, enabled = true) {
		testDb.db
			.insert(subtitleProviders)
			.values({ id, name: id, implementation, enabled, priority: 25, requestsPerMinute: 60 })
			.run();
	}

	function row(id: string) {
		return testDb.db.select().from(subtitleProviders).where(eq(subtitleProviders.id, id)).get();
	}

	beforeEach(() => {
		testDb.db.delete(subtitleProviders).run();
	});

	it('disables a saved OpenSubtitles.org row and says why, leaving known providers alone', async () => {
		seed('legacy', 'opensubtitlesorg');
		seed('current', 'opensubtitles');

		expect(await manager.disableRemovedProviders()).toBe(1);

		expect(row('legacy')).toMatchObject({ enabled: false, lastError: REMOVED_PROVIDER_ERROR });
		expect(row('current')).toMatchObject({ enabled: true, lastError: null });
	});

	it('changes nothing the second time', async () => {
		seed('legacy', 'opensubtitlesorg');

		await manager.disableRemovedProviders();
		expect(await manager.disableRemovedProviders()).toBe(0);
	});

	it('skips an unknown implementation instead of failing the search', async () => {
		// A row the startup pass has not reached yet, e.g. re-enabled by hand.
		seed('legacy', 'opensubtitlesorg');
		seed('current', 'opensubtitles');

		const providers = await manager.getEnabledProviders();

		expect(providers.map((p) => p.id)).toEqual(['current']);
		expect(await manager.getProviderInstance('legacy')).toBeUndefined();
	});
});
