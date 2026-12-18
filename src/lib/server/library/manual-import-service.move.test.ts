/**
 * A manual import in "move" mode must not delete the source before the import
 * is committed: when linking the placed file to the library fails, the
 * rollback removes the placed file, and the source has to still be there or
 * the file is gone entirely.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	createTestDb,
	destroyTestDb,
	clearTestDb,
	type TestDatabase
} from '../../../test/db-helper.js';
import { movies, rootFolders, unmatchedFiles } from '#lib/server/db/schema.js';

const testDb: TestDatabase = createTestDb();
const mocks = vi.hoisted(() => ({ matchFiles: vi.fn() }));

vi.mock('#lib/server/db/index.js', () => ({
	get db() {
		return testDb.db;
	},
	get sqlite() {
		return testDb.sqlite;
	},
	initializeDatabase: vi.fn().mockResolvedValue(undefined)
}));
vi.mock('#lib/server/library/unmatched-file-service.js', () => ({
	unmatchedFileService: { matchFiles: mocks.matchFiles }
}));
vi.mock('#lib/server/library/naming/localization.js', () => ({
	resolveLocalizedTitlesForFormats: vi.fn().mockResolvedValue({})
}));
vi.mock('#lib/server/library/media-info.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/server/library/media-info.js')>();
	actual.mediaInfoService.extractMediaInfo = vi.fn().mockResolvedValue(null);
	return actual;
});

const { manualImportService } = await import('./manual-import-service.js');

describe('ManualImportService move mode', () => {
	let dir: string;
	let downloadDir: string;
	let libraryDir: string;
	let sourcePath: string;

	beforeEach(async () => {
		clearTestDb(testDb);
		mocks.matchFiles.mockReset();
		dir = await mkdtemp(join(tmpdir(), 'cinephage-manual-move-'));
		downloadDir = join(dir, 'downloads', 'Existing.Movie.2024.1080p');
		libraryDir = join(dir, 'movies');
		await mkdir(downloadDir, { recursive: true });
		await mkdir(libraryDir, { recursive: true });
		sourcePath = join(downloadDir, 'Existing.Movie.2024.1080p.mkv');
		await writeFile(sourcePath, 'the only copy');

		await testDb.db.insert(rootFolders).values({
			id: 'movies',
			name: 'Movies',
			path: libraryDir,
			mediaType: 'movie'
		});
		await testDb.db.insert(movies).values({
			id: 'movie-1',
			tmdbId: 405,
			title: 'Existing Movie',
			year: 2024,
			path: 'Existing Movie (2024)',
			rootFolderId: 'movies'
		});
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	afterAll(() => destroyTestDb(testDb));

	async function libraryFiles(): Promise<string[]> {
		const found: string[] = [];
		const walk = async (d: string) => {
			for (const entry of await readdir(d, { withFileTypes: true })) {
				if (entry.isDirectory()) await walk(join(d, entry.name));
				else found.push(entry.name);
			}
		};
		await walk(libraryDir);
		return found;
	}

	function importMove() {
		return manualImportService.executeImport({
			sourcePath,
			mediaType: 'movie',
			tmdbId: 405,
			importTarget: 'existing',
			importMode: 'move'
		});
	}

	it('keeps the source when linking the file to the library fails', async () => {
		mocks.matchFiles.mockResolvedValue({ success: false, errors: ['TMDB unavailable'] });

		await expect(importMove()).rejects.toThrow('TMDB unavailable');

		expect(await readFile(sourcePath, 'utf8')).toBe('the only copy');
		expect(await libraryFiles()).toEqual([]);
		expect(await testDb.db.select().from(unmatchedFiles)).toEqual([]);
	});

	it('keeps the source when linking throws', async () => {
		mocks.matchFiles.mockRejectedValue(new Error('database is locked'));

		await expect(importMove()).rejects.toThrow('database is locked');

		expect(await readFile(sourcePath, 'utf8')).toBe('the only copy');
		expect(await libraryFiles()).toEqual([]);
	});

	it('deletes the source and its emptied folder only after a successful import', async () => {
		mocks.matchFiles.mockResolvedValue({ success: true, errors: [] });

		const result = await importMove();

		expect(result.success).toBe(true);
		expect(result.transferMode).toBe('move');
		await expect(stat(sourcePath)).rejects.toThrow();
		expect(await readFile(result.importedPath, 'utf8')).toBe('the only copy');
	});

	it('never rolls back a destination that already is the source', async () => {
		// The source is already in place under the name the import would give
		// it: a failed import must not delete the destination, which is the
		// same file.
		mocks.matchFiles.mockResolvedValueOnce({ success: true, errors: [] });
		const first = await manualImportService.executeImport({
			sourcePath,
			mediaType: 'movie',
			tmdbId: 405,
			importTarget: 'existing',
			importMode: 'copy',
			preferHardlink: false
		});
		// The mocked match leaves the unmatched row behind; a real one consumes it.
		await testDb.db.delete(unmatchedFiles);
		await rm(sourcePath);
		await link(first.importedPath, sourcePath);
		mocks.matchFiles.mockResolvedValue({ success: false, errors: ['no match'] });

		await expect(
			manualImportService.executeImport({
				sourcePath: first.importedPath,
				mediaType: 'movie',
				tmdbId: 405,
				importTarget: 'existing',
				importMode: 'move'
			})
		).rejects.toThrow('no match');

		expect(await readFile(first.importedPath, 'utf8')).toBe('the only copy');
	});
});
