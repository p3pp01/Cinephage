/**
 * A queued on-add search leaves a row in the monitoring history and tells
 * the queue how it went, so only an indexer outage is retried.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	movieFindFirst: vi.fn(),
	seriesFindFirst: vi.fn(),
	searchForMovie: vi.fn(),
	searchForMissingEpisodes: vi.fn(),
	searchForSeries: vi.fn(),
	searchBulkEpisodes: vi.fn(),
	wantedEpisodes: vi.fn(),
	recordAttempt: vi.fn(),
	recordMulti: vi.fn()
}));

vi.mock('#lib/server/db/index.js', () => ({
	db: {
		select: () => ({ from: () => ({ where: mocks.wantedEpisodes }) }),
		query: {
			movies: { findFirst: mocks.movieFindFirst },
			series: { findFirst: mocks.seriesFindFirst }
		}
	}
}));
vi.mock('#lib/server/library/searchOnAdd.js', () => ({
	searchOnAdd: {
		searchForMovie: mocks.searchForMovie,
		searchForMissingEpisodes: mocks.searchForMissingEpisodes,
		searchForSeries: mocks.searchForSeries,
		searchBulkEpisodes: mocks.searchBulkEpisodes
	}
}));
vi.mock('#lib/server/library/searchOnAdd/manual-search-history.js', () => ({
	recordManualSearchAttempt: mocks.recordAttempt,
	recordManualMultiItemResults: mocks.recordMulti
}));

import { outcomeOfGrab, outcomeOfMulti, runSearchJob } from './run-search-job.js';
import type { SearchJob } from './SearchJobService.js';

const movieJob = { id: 'job-1', movieId: 'movie-1', seriesId: null } as SearchJob;
const seriesJob = { id: 'job-2', movieId: null, seriesId: 'series-1' } as SearchJob;
const live = () => new AbortController().signal;

const show = {
	id: 'series-1',
	tmdbId: 2,
	tvdbId: null,
	imdbId: null,
	title: 'Show',
	year: null,
	scoringProfileId: null
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.movieFindFirst.mockResolvedValue({
		id: 'movie-1',
		tmdbId: 1,
		imdbId: 'tt1',
		title: 'Film',
		year: 2026,
		scoringProfileId: 'profile-1'
	});
	mocks.seriesFindFirst.mockResolvedValue(show);
	mocks.recordAttempt.mockResolvedValue(undefined);
	mocks.recordMulti.mockResolvedValue(undefined);
});

describe('runSearchJob: movies', () => {
	it('searches with the movie as stored now and records the outcome', async () => {
		const outcome = { success: false, error: 'All 2 indexers failed: A: x; B: y' };
		mocks.searchForMovie.mockResolvedValue(outcome);

		const result = await runSearchJob(movieJob, live());

		expect(mocks.searchForMovie).toHaveBeenCalledWith(
			expect.objectContaining({
				movieId: 'movie-1',
				tmdbId: 1,
				imdbId: 'tt1',
				scoringProfileId: 'profile-1',
				bypassMonitoring: true
			})
		);
		expect(mocks.recordAttempt).toHaveBeenCalledWith({ movieId: 'movie-1' }, outcome, 'on_add');
		expect(result).toMatchObject({ outcome: 'outage', error: outcome.error, title: 'Film' });
	});

	it('does not fail the search when the history write fails', async () => {
		mocks.searchForMovie.mockResolvedValue({ success: true });
		mocks.recordAttempt.mockRejectedValue(new Error('SQLITE_BUSY'));

		await expect(runSearchJob(movieJob, live())).resolves.toMatchObject({
			outcome: 'grabbed',
			counts: { searched: 1, found: 1, grabbed: 1 }
		});
	});

	it('leaves no history row for a search that was cancelled', async () => {
		const controller = new AbortController();
		mocks.searchForMovie.mockImplementation(async () => {
			controller.abort();
			return { success: false, error: 'All 2 indexers failed: A: Search aborted: cancelled' };
		});

		await expect(runSearchJob(movieJob, controller.signal)).resolves.toMatchObject({
			outcome: 'cancelled'
		});
		expect(mocks.recordAttempt).not.toHaveBeenCalled();
	});

	it('closes quietly when the movie left the library', async () => {
		mocks.movieFindFirst.mockResolvedValue(undefined);

		await expect(runSearchJob(movieJob, live())).resolves.toMatchObject({ outcome: 'no_results' });
		expect(mocks.searchForMovie).not.toHaveBeenCalled();
	});
});

describe('runSearchJob: series', () => {
	it('records per-episode results', async () => {
		const results = [{ itemId: 'ep-1', itemLabel: 'S01E01', found: false, grabbed: false }];
		mocks.searchForMissingEpisodes.mockResolvedValue({
			results,
			summary: { searched: 1, found: 0, grabbed: 0 }
		});

		const result = await runSearchJob(seriesJob, live());

		expect(mocks.recordMulti).toHaveBeenCalledWith('series-1', results, 'on_add');
		expect(mocks.searchForSeries).not.toHaveBeenCalled();
		expect(result).toMatchObject({ outcome: 'no_results', counts: { searched: 1 } });
	});

	it('falls back to a series search when no episode has aired, and records it', async () => {
		mocks.searchForMissingEpisodes.mockResolvedValue({
			results: [],
			summary: { searched: 0, found: 0, grabbed: 0 }
		});
		const broad = { success: false, error: 'No suitable releases found' };
		mocks.searchForSeries.mockResolvedValue(broad);

		const result = await runSearchJob(seriesJob, live());

		expect(mocks.recordMulti).not.toHaveBeenCalled();
		expect(mocks.recordAttempt).toHaveBeenCalledWith({ seriesId: 'series-1' }, broad, 'on_add');
		expect(result).toMatchObject({ outcome: 'no_results' });
	});
});

describe('runSearchJob: a re-search after a failed download', () => {
	const job = {
		id: 'job-3',
		movieId: null,
		seriesId: 'series-1',
		source: 'redownload',
		episodeIds: ['ep-1', 'ep-2']
	} as SearchJob;

	it('searches just the episodes still missing and records them as a redownload', async () => {
		mocks.wantedEpisodes.mockResolvedValue([{ id: 'ep-2' }]);
		const results = [{ itemId: 'ep-2', itemLabel: 'S01E02', found: true, grabbed: true }];
		mocks.searchBulkEpisodes.mockResolvedValue({
			results,
			summary: { searched: 1, found: 1, grabbed: 1 }
		});

		const result = await runSearchJob(job, live());

		expect(mocks.searchBulkEpisodes).toHaveBeenCalledWith(['ep-2']);
		expect(mocks.searchForMissingEpisodes).not.toHaveBeenCalled();
		expect(mocks.recordMulti).toHaveBeenCalledWith('series-1', results, 'redownload');
		expect(result).toMatchObject({ outcome: 'grabbed', counts: { grabbed: 1 } });
	});

	it('closes without searching when every episode got a file meanwhile', async () => {
		mocks.wantedEpisodes.mockResolvedValue([]);

		await expect(runSearchJob(job, live())).resolves.toMatchObject({ outcome: 'no_results' });
		expect(mocks.searchBulkEpisodes).not.toHaveBeenCalled();
	});

	it('records a movie re-search as a redownload', async () => {
		mocks.searchForMovie.mockResolvedValue({ success: false, error: 'No releases found' });

		await runSearchJob({ ...movieJob, source: 'redownload' } as SearchJob, live());

		expect(mocks.recordAttempt).toHaveBeenCalledWith(
			{ movieId: 'movie-1' },
			{ success: false, error: 'No releases found' },
			'redownload'
		);
	});
});

describe('outcomeOfGrab', () => {
	it('tells a grab, nothing found, an outage and a refusal apart', () => {
		expect(outcomeOfGrab({ success: true })).toBe('grabbed');
		expect(outcomeOfGrab({ success: false, error: 'No releases found' })).toBe('no_results');
		expect(outcomeOfGrab({ success: false, error: 'No suitable releases found' })).toBe(
			'no_results'
		);
		expect(
			outcomeOfGrab({ success: false, error: 'No indexer available: A (temporarily paused)' })
		).toBe('outage');
		expect(outcomeOfGrab({ success: false, error: 'The only indexer failed: A: HTTP 503' })).toBe(
			'outage'
		);
		expect(outcomeOfGrab({ success: false, error: 'Rejected: blocklisted' })).toBe('error');
	});
});

describe('outcomeOfMulti', () => {
	const base = { results: [], summary: { searched: 2, found: 0, grabbed: 0 } };

	it('is an outage only when every error was one and nothing was grabbed', () => {
		expect(
			outcomeOfMulti({
				...base,
				results: [
					{
						itemId: 'a',
						itemLabel: 'S01E01',
						found: false,
						grabbed: false,
						error: 'All 2 indexers failed: A: x; B: y'
					},
					{
						itemId: 'b',
						itemLabel: 'S01E02',
						found: false,
						grabbed: false,
						error: 'All 2 indexers failed: A: x; B: y'
					}
				]
			})
		).toMatchObject({ outcome: 'outage' });

		expect(
			outcomeOfMulti({
				...base,
				results: [
					{
						itemId: 'a',
						itemLabel: 'S01E01',
						found: false,
						grabbed: false,
						error: 'All 2 indexers failed: A: x; B: y'
					},
					{
						itemId: 'b',
						itemLabel: 'S01E02',
						found: false,
						grabbed: false,
						error: 'No suitable releases found'
					}
				]
			})
		).toMatchObject({ outcome: 'no_results' });

		expect(
			outcomeOfMulti({
				results: [],
				summary: { searched: 2, found: 1, grabbed: 1 },
				error: 'All 2 indexers failed: A: x; B: y'
			})
		).toMatchObject({ outcome: 'grabbed' });
	});
});
