/**
 * Adding a title (or approving a request) queues its search in the persistent
 * search queue; a search that cannot run at all still leaves a history row.
 * What a queued search records is covered in search-jobs/run-search-job.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	availability: vi.fn(),
	enqueue: vi.fn(),
	seriesFindFirst: vi.fn(),
	recordAttempt: vi.fn()
}));

vi.mock('#lib/server/db/index.js', () => ({
	db: { query: { series: { findFirst: mocks.seriesFindFirst } } }
}));
vi.mock('#lib/server/quality/index.js', () => ({ qualityFilter: {} }));
vi.mock('#lib/server/tmdb.js', () => ({ tmdb: {} }));
vi.mock('#lib/server/indexers/IndexerManager.js', () => ({
	getIndexerManager: vi.fn(async () => ({
		getIndexers: vi.fn(async () => []),
		getDefinitionCapabilities: vi.fn()
	}))
}));
vi.mock('#lib/server/indexers/search/availability.js', () => ({
	evaluateIndexerSearchAvailability: mocks.availability
}));
vi.mock('#lib/server/indexers/search/profile-indexer-filter.js', () => ({
	resolveAllowedIndexerIds: vi.fn(async () => undefined)
}));
vi.mock('#lib/server/search-jobs/SearchJobService.js', () => ({
	searchJobService: { enqueue: mocks.enqueue }
}));
vi.mock('#lib/server/search-jobs/run-search-job.js', () => ({
	recordOnAddHistory: async (write: () => Promise<void>) => {
		try {
			await write();
		} catch {
			// mirrors the real helper
		}
	}
}));
vi.mock('./searchOnAdd/manual-search-history.js', () => ({
	recordManualSearchAttempt: mocks.recordAttempt
}));
vi.mock('./anime-root-enforcement-settings.js', () => ({
	getEffectiveAnimeRootFolderEnforcement: vi.fn()
}));

import { triggerMovieSearch, triggerSeriesSearch } from './LibraryAddService.js';

const movie = { movieId: 'movie-1', tmdbId: 1, imdbId: null, title: 'Film' };

beforeEach(() => {
	vi.clearAllMocks();
	mocks.availability.mockReturnValue({ ok: true });
	mocks.recordAttempt.mockResolvedValue(undefined);
	mocks.enqueue.mockReturnValue({ jobId: 'job-1', merged: false });
	mocks.seriesFindFirst.mockResolvedValue({ scoringProfileId: null });
});

describe('search on add', () => {
	it('queues the movie search as a library add by default', async () => {
		await expect(triggerMovieSearch(movie)).resolves.toEqual({
			triggered: true,
			queued: true,
			jobId: 'job-1'
		});
		expect(mocks.enqueue).toHaveBeenCalledWith({
			movieId: 'movie-1',
			source: 'library_add',
			requestId: undefined
		});
	});

	it('queues a request approval with its request', async () => {
		await triggerSeriesSearch({
			seriesId: 'series-1',
			tmdbId: 2,
			title: 'Show',
			source: 'request',
			requestId: 'request-1'
		});

		expect(mocks.enqueue).toHaveBeenCalledWith({
			seriesId: 'series-1',
			source: 'request',
			requestId: 'request-1'
		});
	});

	it('records a search that could not run, without queueing it or moving the cooldown', async () => {
		mocks.availability.mockReturnValue({ ok: false, code: 'NO_INDEXERS', message: 'No indexers' });

		const result = await triggerMovieSearch(movie);

		expect(result).toEqual({ triggered: false, searchWarning: 'No indexers' });
		expect(mocks.enqueue).not.toHaveBeenCalled();
		expect(mocks.recordAttempt).toHaveBeenCalledWith(
			{ movieId: 'movie-1' },
			{ success: false, error: 'No indexers' },
			'on_add',
			{ stampLastSearch: false }
		);
	});

	it('still answers when the history write fails', async () => {
		mocks.availability.mockReturnValue({ ok: false, code: 'NO_INDEXERS', message: 'No indexers' });
		mocks.recordAttempt.mockRejectedValue(new Error('SQLITE_BUSY'));

		await expect(triggerMovieSearch(movie)).resolves.toEqual({
			triggered: false,
			searchWarning: 'No indexers'
		});
	});
});
