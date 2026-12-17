/**
 * Startup recovery of the import-operations journal must actually persist what
 * it decides: an interrupted retirement used to delete the old file from disk
 * while its DB row and the journal row stayed untouched (the Drizzle builders
 * were never executed), leaving the library pointing at a missing file and the
 * operation re-run on every boot. Recovery also has to retire files the same
 * way a live import does (recycle bin, episode flags, series stats).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createTestDb, clearTestDb, type TestDatabase } from '../../../../test/db-helper';
import {
	movies,
	movieFiles,
	series,
	seasons,
	episodes,
	episodeFiles,
	rootFolders,
	importOperations
} from '#lib/server/db/schema.js';

const testDb: TestDatabase = createTestDb();
const fileSettings = { recycleEnabled: false };

vi.mock('#lib/server/db/index.js', () => ({
	get db() {
		return testDb.db;
	},
	get sqlite() {
		return testDb.sqlite;
	},
	initializeDatabase: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('#lib/server/settings/file-management.js', () => ({
	getFileManagementSettings: vi.fn(async () => ({ ...fileSettings }))
}));

const { ImportService } = await import('./ImportService');

async function exists(path: string): Promise<boolean> {
	return access(path).then(
		() => true,
		() => false
	);
}

function journal(id: string) {
	return testDb.db.select().from(importOperations).where(eq(importOperations.id, id)).get();
}

describe('ImportService.reconcileImportOperations', () => {
	let rootDir: string;
	let service: ReturnType<typeof ImportService.getInstance>;

	beforeEach(async () => {
		clearTestDb(testDb);
		testDb.db.delete(importOperations).run();
		fileSettings.recycleEnabled = false;
		rootDir = await mkdtemp(join(tmpdir(), 'cinephage-journal-recovery-'));
		ImportService.resetInstance();
		service = ImportService.getInstance();
	});

	afterEach(async () => {
		ImportService.resetInstance();
		await rm(rootDir, { recursive: true, force: true });
	});

	async function seedMovie() {
		const rootFolderId = randomUUID();
		await testDb.db
			.insert(rootFolders)
			.values({ id: rootFolderId, name: 'Movies', path: rootDir, mediaType: 'movie' });
		const movieId = randomUUID();
		await testDb.db.insert(movies).values({
			id: movieId,
			tmdbId: 1,
			title: 'Test Movie',
			path: 'Test Movie (2024)',
			rootFolderId,
			hasFile: true
		});
		const movieDir = join(rootDir, 'Test Movie (2024)');
		mkdirSync(movieDir, { recursive: true });

		const oldFileId = randomUUID();
		const oldRelative = 'Test Movie (2024) [720p].mkv';
		await testDb.db
			.insert(movieFiles)
			.values({ id: oldFileId, movieId, relativePath: oldRelative });
		const oldPath = join(movieDir, oldRelative);
		writeFileSync(oldPath, 'old bytes');

		const newFileId = randomUUID();
		const newRelative = 'Test Movie (2024) [1080p].mkv';
		await testDb.db
			.insert(movieFiles)
			.values({ id: newFileId, movieId, relativePath: newRelative });
		const newPath = join(movieDir, newRelative);
		writeFileSync(newPath, 'new bytes');

		return { movieId, oldFileId, oldPath, newFileId, newPath };
	}

	async function seedRegisteredMovieJournal(m: Awaited<ReturnType<typeof seedMovie>>) {
		const id = randomUUID();
		await testDb.db.insert(importOperations).values({
			id,
			mediaType: 'movie',
			movieId: m.movieId,
			destinationPath: m.newPath,
			newFileId: m.newFileId,
			pendingOldFileIds: [m.oldFileId],
			status: 'registered'
		});
		return id;
	}

	it('retires the old movie file on disk and in the DB, and closes the journal', async () => {
		const m = await seedMovie();
		const opId = await seedRegisteredMovieJournal(m);

		await service.reconcileImportOperations();

		expect(await exists(m.oldPath)).toBe(false);
		expect(await exists(m.newPath)).toBe(true);
		const rows = await testDb.db.select().from(movieFiles);
		expect(rows.map((r) => r.id)).toEqual([m.newFileId]);
		const op = journal(opId);
		expect(op?.status).toBe('completed');
		expect(op?.failedOldFileIds).toBeNull();
		expect(op?.completedAt).toBeTruthy();
	});

	it('honours the recycle bin instead of unlinking', async () => {
		fileSettings.recycleEnabled = true;
		const m = await seedMovie();
		const opId = await seedRegisteredMovieJournal(m);

		await service.reconcileImportOperations();

		expect(await exists(m.oldPath)).toBe(false);
		expect(
			await exists(join(rootDir, '.trash', 'Test Movie (2024)', 'Test Movie (2024) [720p].mkv'))
		).toBe(true);
		expect(journal(opId)?.status).toBe('completed');
	});

	it('drops the row when the old file is already gone (crash between unlink and DB delete)', async () => {
		const m = await seedMovie();
		await rm(m.oldPath);
		const opId = await seedRegisteredMovieJournal(m);

		await service.reconcileImportOperations();

		const rows = await testDb.db.select().from(movieFiles);
		expect(rows.map((r) => r.id)).toEqual([m.newFileId]);
		expect(journal(opId)?.status).toBe('completed');
	});

	it('keeps the row and flags recovery_required when the physical delete fails', async () => {
		const m = await seedMovie();
		// A directory where the file should be: unlink fails with EISDIR.
		await rm(m.oldPath);
		mkdirSync(m.oldPath);
		const opId = await seedRegisteredMovieJournal(m);

		await service.reconcileImportOperations();

		const rows = await testDb.db.select().from(movieFiles);
		expect(rows.map((r) => r.id).sort()).toEqual([m.oldFileId, m.newFileId].sort());
		const op = journal(opId);
		expect(op?.status).toBe('recovery_required');
		expect(op?.failedOldFileIds).toEqual([m.oldFileId]);
	});

	it('skips retirement and flags the journal when the replacement row is gone', async () => {
		const m = await seedMovie();
		const opId = await seedRegisteredMovieJournal(m);
		await testDb.db.delete(movieFiles).where(eq(movieFiles.id, m.newFileId));

		await service.reconcileImportOperations();

		expect(await exists(m.oldPath)).toBe(true);
		const rows = await testDb.db.select().from(movieFiles);
		expect(rows.map((r) => r.id)).toEqual([m.oldFileId]);
		const op = journal(opId);
		expect(op?.status).toBe('recovery_required');
		expect(op?.error).toMatch(/replacement file no longer exists/);
	});

	it('flags a staged operation for reports without touching files', async () => {
		const m = await seedMovie();
		const opId = randomUUID();
		await testDb.db.insert(importOperations).values({
			id: opId,
			mediaType: 'movie',
			movieId: m.movieId,
			destinationPath: m.newPath,
			status: 'staged'
		});

		await service.reconcileImportOperations();

		expect(await exists(m.oldPath)).toBe(true);
		expect(await exists(m.newPath)).toBe(true);
		const op = journal(opId);
		expect(op?.status).toBe('recovery_required');
		expect(op?.error).toMatch(/interrupted before deterministic recovery/);
	});

	it('does nothing more on a second run', async () => {
		const m = await seedMovie();
		const opId = await seedRegisteredMovieJournal(m);

		await service.reconcileImportOperations();
		const first = journal(opId);
		await service.reconcileImportOperations();

		expect(journal(opId)).toEqual(first);
		const rows = await testDb.db.select().from(movieFiles);
		expect(rows.map((r) => r.id)).toEqual([m.newFileId]);
	});

	it('retires an episode file and updates episode flags and series counts', async () => {
		const rootFolderId = randomUUID();
		await testDb.db
			.insert(rootFolders)
			.values({ id: rootFolderId, name: 'TV', path: rootDir, mediaType: 'tv' });
		const seriesId = randomUUID();
		await testDb.db.insert(series).values({
			id: seriesId,
			tmdbId: 2,
			title: 'Test Show',
			path: 'Test Show (2024)',
			rootFolderId,
			episodeFileCount: 2,
			episodeCount: 2
		});
		await testDb.db
			.insert(seasons)
			.values({ seriesId, seasonNumber: 1, episodeFileCount: 2, episodeCount: 2 });
		const [ep1, ep2] = await testDb.db
			.insert(episodes)
			.values([
				{ seriesId, seasonNumber: 1, episodeNumber: 1, hasFile: true, airDate: '2020-01-01' },
				{ seriesId, seasonNumber: 1, episodeNumber: 2, hasFile: true, airDate: '2020-01-08' }
			])
			.returning();

		const seasonDir = join(rootDir, 'Test Show (2024)', 'Season 01');
		mkdirSync(seasonDir, { recursive: true });
		const keptFileId = randomUUID();
		await testDb.db.insert(episodeFiles).values({
			id: keptFileId,
			seriesId,
			seasonNumber: 1,
			episodeIds: [ep1.id],
			relativePath: 'Season 01/Test Show - S01E01.mkv'
		});
		writeFileSync(join(seasonDir, 'Test Show - S01E01.mkv'), 'e1');
		const oldFileId = randomUUID();
		await testDb.db.insert(episodeFiles).values({
			id: oldFileId,
			seriesId,
			seasonNumber: 1,
			episodeIds: [ep2.id],
			relativePath: 'Season 01/Test Show - S01E02.mkv'
		});
		const oldPath = join(seasonDir, 'Test Show - S01E02.mkv');
		writeFileSync(oldPath, 'e2');

		const opId = randomUUID();
		await testDb.db.insert(importOperations).values({
			id: opId,
			mediaType: 'episode',
			seriesId,
			destinationPath: join(seasonDir, 'unused.mkv'),
			pendingOldFileIds: [oldFileId],
			status: 'registered'
		});

		await service.reconcileImportOperations();

		expect(await exists(oldPath)).toBe(false);
		const files = await testDb.db.select().from(episodeFiles);
		expect(files.map((f) => f.id)).toEqual([keptFileId]);
		const eps = await testDb.db.select().from(episodes).where(eq(episodes.seriesId, seriesId));
		expect(eps.find((e) => e.id === ep1.id)?.hasFile).toBe(true);
		expect(eps.find((e) => e.id === ep2.id)?.hasFile).toBe(false);
		const show = testDb.db.select().from(series).where(eq(series.id, seriesId)).get();
		expect(show?.episodeFileCount).toBe(1);
		const season = testDb.db.select().from(seasons).where(eq(seasons.seriesId, seriesId)).get();
		expect(season?.episodeFileCount).toBe(1);
		expect(journal(opId)?.status).toBe('completed');
	});
});
