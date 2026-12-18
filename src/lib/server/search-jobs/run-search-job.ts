/**
 * Runs one queued search (on add, or after a failed download) and says how it went, so the queue knows
 * whether to retry it. Each attempt still leaves its row in the
 * Searches tab; a cancelled attempt leaves none, since it did not search.
 */

import { and, eq, inArray } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { episodes, movies, series } from '#lib/server/db/schema.js';
import { createChildLogger } from '#lib/logging/index.js';
import { searchOnAdd } from '#lib/server/library/searchOnAdd.js';
import type { GrabResult, MultiSearchResult } from '#lib/server/library/searchOnAdd/types.js';
import {
	recordManualSearchAttempt,
	recordManualMultiItemResults
} from '#lib/server/library/searchOnAdd/manual-search-history.js';
import { isIndexerOutageMessage } from '#lib/server/indexers/search/indexer-outcome.js';
import type { SearchHistoryTaskType } from '#lib/server/library/searchOnAdd/manual-search-history.js';
import type { SearchJob, SearchJobCounts, SearchJobOutcome } from './SearchJobService.js';

const logger = createChildLogger({ logDomain: 'scans' as const });

export interface SearchJobRunResult {
	outcome: SearchJobOutcome;
	error?: string;
	counts: SearchJobCounts;
	/** Title of the movie or series, for logs and the workers list. */
	title?: string;
}

const NOTHING: SearchJobCounts = { searched: 0, found: 0, grabbed: 0 };

/**
 * Write the outcome of an on-add search to the monitoring history. A history
 * write must never fail the search it describes.
 */
export async function recordOnAddHistory(
	write: () => Promise<void>,
	context: Record<string, unknown>
): Promise<void> {
	try {
		await write();
	} catch (err) {
		logger.warn({ ...context, err }, '[SearchJobs] Could not record on-add search');
	}
}

/** A single search's result as a queue outcome. */
export function outcomeOfGrab(result: GrabResult): SearchJobOutcome {
	if (result.success) return 'grabbed';
	if (isIndexerOutageMessage(result.error)) return 'outage';
	if (!result.error || /^no\b/i.test(result.error)) return 'no_results';
	return 'error';
}

/**
 * A series search's result as a queue outcome: an outage only when nothing
 * was grabbed and every error it reported was an outage.
 */
export function outcomeOfMulti(result: MultiSearchResult): {
	outcome: SearchJobOutcome;
	error?: string;
} {
	if (result.summary.grabbed > 0) return { outcome: 'grabbed' };
	const errors = [
		result.error,
		...(result.errors ?? []),
		...result.results.map((item) => item.error)
	].filter((e): e is string => typeof e === 'string' && e.length > 0);
	if (errors.length === 0) return { outcome: 'no_results' };
	if (errors.every((e) => isIndexerOutageMessage(e)))
		return { outcome: 'outage', error: errors[0] };
	if (result.summary.found > 0 || result.results.some((item) => item.found)) {
		return { outcome: 'error', error: errors[0] };
	}
	return { outcome: 'no_results', error: errors[0] };
}

function countsOfGrab(result: GrabResult): SearchJobCounts {
	return {
		searched: 1,
		found: result.success ? 1 : 0,
		grabbed: result.success ? 1 : 0
	};
}

async function runMovieJob(
	movieId: string,
	taskType: SearchHistoryTaskType,
	signal: AbortSignal
): Promise<SearchJobRunResult> {
	const movie = await db.query.movies.findFirst({ where: eq(movies.id, movieId) });
	if (!movie) {
		return { outcome: 'no_results', error: 'Movie no longer in the library', counts: NOTHING };
	}

	const result = await searchOnAdd.searchForMovie({
		movieId,
		tmdbId: movie.tmdbId,
		imdbId: movie.imdbId,
		title: movie.title,
		year: movie.year ?? undefined,
		scoringProfileId: movie.scoringProfileId ?? undefined,
		bypassMonitoring: true
	});
	if (signal.aborted) {
		return { outcome: 'cancelled', counts: NOTHING, title: movie.title };
	}

	await recordOnAddHistory(() => recordManualSearchAttempt({ movieId }, result, taskType), {
		movieId
	});
	return {
		outcome: outcomeOfGrab(result),
		error: result.success ? undefined : result.error,
		counts: countsOfGrab(result),
		title: movie.title
	};
}

function countsOfMulti(result: MultiSearchResult): SearchJobCounts {
	return {
		searched: result.summary.searched,
		found: result.summary.found,
		grabbed: result.summary.grabbed
	};
}

/** A re-search after a failed download: just its episodes still without a file. */
async function runEpisodesJob(
	seriesId: string,
	episodeIds: string[],
	title: string,
	taskType: SearchHistoryTaskType,
	signal: AbortSignal
): Promise<SearchJobRunResult> {
	const wanted = await db
		.select({ id: episodes.id })
		.from(episodes)
		.where(
			and(
				inArray(episodes.id, episodeIds),
				eq(episodes.seriesId, seriesId),
				eq(episodes.hasFile, false)
			)
		);
	if (wanted.length === 0) {
		return { outcome: 'no_results', error: 'Episodes already have a file', counts: NOTHING, title };
	}

	const result = await searchOnAdd.searchBulkEpisodes(wanted.map((e) => e.id));
	if (signal.aborted) {
		return { outcome: 'cancelled', counts: NOTHING, title };
	}
	if (result.results.length > 0) {
		await recordOnAddHistory(
			() => recordManualMultiItemResults(seriesId, result.results, taskType),
			{ seriesId }
		);
	}
	const { outcome, error } = outcomeOfMulti(result);
	return { outcome, error, counts: countsOfMulti(result), title };
}

async function runSeriesJob(
	seriesId: string,
	episodeIds: string[] | null,
	taskType: SearchHistoryTaskType,
	signal: AbortSignal
): Promise<SearchJobRunResult> {
	const show = await db.query.series.findFirst({ where: eq(series.id, seriesId) });
	if (!show) {
		return { outcome: 'no_results', error: 'Series no longer in the library', counts: NOTHING };
	}
	if (episodeIds && episodeIds.length > 0) {
		return runEpisodesJob(seriesId, episodeIds, show.title, taskType, signal);
	}

	const result = await searchOnAdd.searchForMissingEpisodes(seriesId);
	if (signal.aborted) {
		return { outcome: 'cancelled', counts: NOTHING, title: show.title };
	}
	if (result.results.length > 0) {
		await recordOnAddHistory(
			() => recordManualMultiItemResults(seriesId, result.results, taskType),
			{ seriesId }
		);
	}
	if (result.summary.searched > 0) {
		const { outcome, error } = outcomeOfMulti(result);
		return {
			outcome,
			error,
			counts: countsOfMulti(result),
			title: show.title
		};
	}

	// No aired episodes yet (a newly added series whose episodes are all in
	// the future): fall back to a series/pack search so the add still finds
	// something before individual episodes air.
	logger.info(
		{ seriesId, title: show.title },
		'[SearchJobs] No aired episodes to search; falling back to a series-level search'
	);
	const broad = await searchOnAdd.searchForSeries({
		seriesId,
		tmdbId: show.tmdbId,
		tvdbId: show.tvdbId,
		imdbId: show.imdbId,
		title: show.title,
		year: show.year ?? undefined,
		scoringProfileId: show.scoringProfileId ?? undefined,
		bypassMonitoring: true
	});
	if (signal.aborted) {
		return { outcome: 'cancelled', counts: NOTHING, title: show.title };
	}
	await recordOnAddHistory(() => recordManualSearchAttempt({ seriesId }, broad, taskType), {
		seriesId
	});
	return {
		outcome: outcomeOfGrab(broad),
		error: broad.success ? undefined : broad.error,
		counts: countsOfGrab(broad),
		title: show.title
	};
}

/** Run the search a job stands for. Throws only on unexpected failures. */
export async function runSearchJob(
	job: SearchJob,
	signal: AbortSignal
): Promise<SearchJobRunResult> {
	const taskType: SearchHistoryTaskType = job.source === 'redownload' ? 'redownload' : 'on_add';
	if (job.movieId) return runMovieJob(job.movieId, taskType, signal);
	if (job.seriesId) {
		return runSeriesJob(job.seriesId, job.episodeIds ?? null, taskType, signal);
	}
	return { outcome: 'error', error: 'Search job has no movie or series', counts: NOTHING };
}
