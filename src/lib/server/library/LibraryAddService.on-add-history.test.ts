/**
 * The search that runs when a title is added (or a request approved) must
 * leave a row in the monitoring history, including when it can't run.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	availability: vi.fn(),
	spawnInBackground: vi.fn(),
	searchForMovie: vi.fn(),
	searchForMissingEpisodes: vi.fn(),
	searchForSeries: vi.fn(),
	seriesFindFirst: vi.fn(),
	recordAttempt: vi.fn(),
	recordMulti: vi.fn(),
	workers: [] as Array<{ searchFn: () => Promise<unknown> }>
}));

vi.mock('#lib/server/db/index.js', () => ({
	db: { query: { series: { findFirst: mocks.seriesFindFirst } } }
}));
vi.mock('#lib/server/quality/index.js', () => ({ qualityFilter: {} }));
vi.mock('#lib/server/tmdb.js', () => ({ tmdb: {} }));
vi.mock('#lib/server/workers/index.js', () => ({
	SearchWorker: class {
		constructor(options: { searchFn: () => Promise<unknown> }) {
			mocks.workers.push(options);
		}
	},
	workerManager: { spawnInBackground: mocks.spawnInBackground }
}));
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
vi.mock('./searchOnAdd.js', () => ({
	searchOnAdd: {
		searchForMovie: mocks.searchForMovie,
		searchForMissingEpisodes: mocks.searchForMissingEpisodes,
		searchForSeries: mocks.searchForSeries
	}
}));
vi.mock('./searchOnAdd/manual-search-history.js', () => ({
	recordManualSearchAttempt: mocks.recordAttempt,
	recordManualMultiItemResults: mocks.recordMulti
}));
vi.mock('./anime-root-enforcement-settings.js', () => ({
	getEffectiveAnimeRootFolderEnforcement: vi.fn()
}));

import { triggerMovieSearch, triggerSeriesSearch } from './LibraryAddService.js';

const movie = { movieId: 'movie-1', tmdbId: 1, imdbId: null, title: 'Film' };

beforeEach(() => {
	vi.clearAllMocks();
	mocks.workers.length = 0;
	mocks.availability.mockReturnValue({ ok: true });
	mocks.recordAttempt.mockResolvedValue(undefined);
	mocks.recordMulti.mockResolvedValue(undefined);
});

describe('on-add search history', () => {
	it('records the movie search outcome when the worker runs it', async () => {
		const outcome = { success: false, error: 'All 2 indexers failed: A: x; B: y' };
		mocks.searchForMovie.mockResolvedValue(outcome);

		await expect(triggerMovieSearch(movie)).resolves.toEqual({ triggered: true });
		await mocks.workers[0].searchFn();

		expect(mocks.recordAttempt).toHaveBeenCalledWith({ movieId: 'movie-1' }, outcome, 'on_add');
	});

	it('records the movie search outcome on the direct fallback too', async () => {
		mocks.spawnInBackground.mockImplementation(() => {
			throw new Error('Concurrency limit');
		});
		const outcome = { success: true, releaseName: 'Film.2026.1080p' };
		mocks.searchForMovie.mockResolvedValue(outcome);

		await triggerMovieSearch(movie);
		await vi.waitFor(() =>
			expect(mocks.recordAttempt).toHaveBeenCalledWith({ movieId: 'movie-1' }, outcome, 'on_add')
		);
	});

	it('records a search that could not run, without moving the cooldown', async () => {
		mocks.availability.mockReturnValue({ ok: false, code: 'NO_INDEXERS', message: 'No indexers' });

		const result = await triggerMovieSearch(movie);

		expect(result).toEqual({ triggered: false, searchWarning: 'No indexers' });
		expect(mocks.searchForMovie).not.toHaveBeenCalled();
		expect(mocks.recordAttempt).toHaveBeenCalledWith(
			{ movieId: 'movie-1' },
			{ success: false, error: 'No indexers' },
			'on_add',
			{ stampLastSearch: false }
		);
	});

	it('does not fail the search when the history write fails', async () => {
		mocks.searchForMovie.mockResolvedValue({ success: true });
		mocks.recordAttempt.mockRejectedValue(new Error('SQLITE_BUSY'));

		await triggerMovieSearch(movie);
		await expect(mocks.workers[0].searchFn()).resolves.toEqual({
			searched: 1,
			found: 1,
			grabbed: 1
		});
	});

	it('records per-episode results of the series search', async () => {
		mocks.seriesFindFirst.mockResolvedValue({ scoringProfileId: null });
		const results = [{ itemId: 'ep-1', itemLabel: 'S01E01', found: false, grabbed: false }];
		mocks.searchForMissingEpisodes.mockResolvedValue({
			results,
			summary: { searched: 1, found: 0, grabbed: 0 }
		});

		await triggerSeriesSearch({ seriesId: 'series-1', tmdbId: 2, title: 'Show' });
		await mocks.workers[0].searchFn();

		expect(mocks.recordMulti).toHaveBeenCalledWith('series-1', results, 'on_add');
		expect(mocks.searchForSeries).not.toHaveBeenCalled();
	});

	it('records the broad series search when no episode has aired yet', async () => {
		mocks.seriesFindFirst.mockResolvedValue({
			tmdbId: 2,
			tvdbId: null,
			imdbId: null,
			title: 'Show',
			year: null,
			scoringProfileId: null
		});
		mocks.searchForMissingEpisodes.mockResolvedValue({
			results: [],
			summary: { searched: 0, found: 0, grabbed: 0 }
		});
		const broad = { success: false, error: 'No suitable releases found' };
		mocks.searchForSeries.mockResolvedValue(broad);

		await triggerSeriesSearch({ seriesId: 'series-1', tmdbId: 2, title: 'Show' });
		await mocks.workers[0].searchFn();

		expect(mocks.recordMulti).not.toHaveBeenCalled();
		expect(mocks.recordAttempt).toHaveBeenCalledWith({ seriesId: 'series-1' }, broad, 'on_add');
	});
});
