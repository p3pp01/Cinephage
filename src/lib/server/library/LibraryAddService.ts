/**
 * Library Add Service
 *
 * Shared logic for adding movies and series to the library.
 * Handles common operations:
 * - Root folder validation
 * - Scoring profile assignment
 * - Language profile assignment
 * - Search-on-add queueing
 */

import { db } from '#lib/server/db/index.js';
import { rootFolders, series } from '#lib/server/db/schema.js';
import { eq } from 'drizzle-orm';
import { tmdb } from '#lib/server/tmdb.js';
import { qualityFilter } from '#lib/server/quality/index.js';
import { recordManualSearchAttempt } from './searchOnAdd/manual-search-history.js';
import { recordOnAddHistory } from '#lib/server/search-jobs/run-search-job.js';
import {
	searchJobService,
	type SearchJobSource
} from '#lib/server/search-jobs/SearchJobService.js';
import { ValidationError, NotFoundError, ExternalServiceError } from '#lib/errors/index.js';
import { createChildLogger } from '#lib/logging/index.js';
import { getEffectiveAnimeRootFolderEnforcement } from './anime-root-enforcement-settings.js';
import { evaluateIndexerSearchAvailability } from '#lib/server/indexers/search/availability.js';
import { resolveAllowedIndexerIds } from '#lib/server/indexers/search/profile-indexer-filter.js';
import { getIndexerManager } from '#lib/server/indexers/IndexerManager.js';
import type { KindId } from '#lib/media-kinds/types.js';

const logger = createChildLogger({ logDomain: 'scans' as const });

export type MediaType = 'movie' | 'tv';

/** Root folders exist per kind; music folders are validated by the same rule. */
export type RootFolderKind = KindId;

export interface RootFolderInfo {
	id: string;
	path: string;
	mediaType: string;
	mediaSubType: string;
}

export interface RootFolderValidationOptions {
	requireWritable?: boolean;
	enforceAnimeSubtype?: boolean;
	isAnimeMedia?: boolean;
	mediaTitle?: string;
}

export interface ExternalIds {
	imdbId: string | null;
	tvdbId: number | null;
}

export interface SearchOnAddResult {
	triggered: boolean;
	/** Set when no indexers are configured for automatic search */
	searchWarning?: string;
	/** The search waits in the persistent search queue. */
	queued?: boolean;
	/** Id of the queued search job. */
	jobId?: string;
}

/**
 * Validate that a root folder exists and is for the correct media type
 */
export async function validateRootFolder(
	rootFolderId: string,
	expectedMediaType: RootFolderKind,
	options: RootFolderValidationOptions = {}
): Promise<RootFolderInfo> {
	const [folder] = await db
		.select()
		.from(rootFolders)
		.where(eq(rootFolders.id, rootFolderId))
		.limit(1);

	if (!folder) {
		throw new NotFoundError('Root folder', rootFolderId);
	}

	if (folder.mediaType !== expectedMediaType) {
		const typeLabel =
			expectedMediaType === 'movie'
				? 'Movies'
				: expectedMediaType === 'music'
					? 'Music'
					: 'TV shows';
		throw new ValidationError(`Root folder is not configured for ${typeLabel}`, {
			mediaType: folder.mediaType,
			expected: expectedMediaType
		});
	}

	if (options.requireWritable && folder.readOnly) {
		throw new ValidationError('Root folder is read-only', {
			rootFolderId: folder.id,
			rootFolderName: folder.name
		});
	}

	const mediaSubType = folder.mediaSubType ?? 'standard';
	if (options.enforceAnimeSubtype && typeof options.isAnimeMedia === 'boolean') {
		const expectedMediaSubType = options.isAnimeMedia ? 'anime' : 'standard';
		if (mediaSubType !== expectedMediaSubType) {
			const mediaLabel = options.isAnimeMedia ? 'Anime' : 'Standard';
			const expectedLabel = expectedMediaSubType === 'anime' ? 'Anime' : 'Standard';
			throw new ValidationError(
				`${mediaLabel} media can only be added to a ${expectedLabel} root folder while anime enforcement is enabled`,
				{
					rootFolderId: folder.id,
					rootFolderName: folder.name,
					mediaSubType,
					expectedMediaSubType,
					isAnimeMedia: options.isAnimeMedia,
					title: options.mediaTitle
				}
			);
		}
	}

	return {
		id: folder.id,
		path: folder.path,
		mediaType: folder.mediaType,
		mediaSubType
	};
}

export async function getAnimeSubtypeEnforcement(): Promise<boolean> {
	return getEffectiveAnimeRootFolderEnforcement();
}

/**
 * Get the effective scoring profile ID (provided, owning library, or default)
 */
export async function getEffectiveScoringProfileId(
	providedProfileId?: string | null,
	owningLibrary?: { qualityProfileId: string | null } | null
): Promise<string> {
	// Ensure built-in profiles exist as valid FK targets before resolving the final profile ID.
	await qualityFilter.seedDefaultScoringProfiles();

	if (providedProfileId) {
		const profile = await qualityFilter.getProfile(providedProfileId);
		if (!profile) {
			throw new ValidationError(
				'Selected quality profile is no longer valid. Refresh and try again.',
				{ scoringProfileId: providedProfileId }
			);
		}
		return providedProfileId;
	}

	if (owningLibrary?.qualityProfileId) {
		const profile = await qualityFilter.getProfile(owningLibrary.qualityProfileId);
		if (profile) {
			return owningLibrary.qualityProfileId;
		}
	}

	const defaultProfile = await qualityFilter.getDefaultScoringProfile();
	return defaultProfile.id;
}

/**
 * Fetch external IDs for a movie from TMDB
 */
export async function fetchMovieExternalIds(tmdbId: number): Promise<ExternalIds> {
	try {
		const externalIds = await tmdb.getMovieExternalIds(tmdbId);
		return {
			imdbId: externalIds.imdb_id,
			tvdbId: null
		};
	} catch {
		logger.warn({ tmdbId }, '[LibraryAddService] Failed to fetch external IDs for movie');
		return { imdbId: null, tvdbId: null };
	}
}

/**
 * Fetch external IDs for a TV series from TMDB
 */
export async function fetchSeriesExternalIds(tmdbId: number): Promise<ExternalIds> {
	try {
		const externalIds = await tmdb.getTvExternalIds(tmdbId);
		return {
			imdbId: externalIds.imdb_id,
			tvdbId: externalIds.tvdb_id
		};
	} catch {
		logger.warn({ tmdbId }, '[LibraryAddService] Failed to fetch external IDs for series');
		return { imdbId: null, tvdbId: null };
	}
}

/**
 * Fetch movie details from TMDB with proper error handling
 */
export async function fetchMovieDetails(tmdbId: number) {
	try {
		return await tmdb.getMovie(tmdbId);
	} catch (error) {
		throw new ExternalServiceError(
			'TMDB',
			error instanceof Error ? error.message : 'Failed to fetch movie details'
		);
	}
}

/**
 * Fetch TV series details from TMDB with proper error handling
 */
export async function fetchSeriesDetails(tmdbId: number) {
	try {
		return await tmdb.getTVShow(tmdbId);
	} catch (error) {
		throw new ExternalServiceError(
			'TMDB',
			error instanceof Error ? error.message : 'Failed to fetch series details'
		);
	}
}

/** Where a search-on-add comes from: decides its place in the search queue. */
export interface SearchOnAddOrigin {
	source?: SearchJobSource;
	requestId?: string | null;
}

/**
 * Queue search-on-add for a movie. The search runs from the persistent search
 * queue (UP-01): it waits for a free slot, survives restarts and is retried
 * when no indexer could be reached.
 */
export async function triggerMovieSearch(
	params: {
		movieId: string;
		tmdbId: number;
		imdbId: string | null;
		title: string;
		year?: number;
		scoringProfileId?: string;
	} & SearchOnAddOrigin
): Promise<SearchOnAddResult> {
	const { movieId, scoringProfileId } = params;

	const indexerManager = await getIndexerManager();
	const availability = evaluateIndexerSearchAvailability(await indexerManager.getIndexers(), {
		searchType: 'movie',
		searchSource: 'automatic',
		allowedIndexerIds: await resolveAllowedIndexerIds(scoringProfileId),
		scoringProfileId,
		getDefinitionCapabilities: (id) => indexerManager.getDefinitionCapabilities(id)
	});

	if (!availability.ok) {
		logger.info(
			{ movieId, code: availability.code },
			'[LibraryAddService] Skipping on-add search: no automatic indexers available'
		);
		await recordOnAddHistory(
			() =>
				recordManualSearchAttempt(
					{ movieId },
					{ success: false, error: availability.message },
					'on_add',
					{ stampLastSearch: false }
				),
			{ movieId }
		);
		return { triggered: false, searchWarning: availability.message };
	}

	const { jobId } = searchJobService.enqueue({
		movieId,
		source: params.source ?? 'library_add',
		requestId: params.requestId
	});
	return { triggered: true, queued: true, jobId };
}

/**
 * Queue search-on-add for a series (missing aired episodes, or a series-level
 * search when none has aired yet). See triggerMovieSearch.
 */
export async function triggerSeriesSearch(
	params: {
		seriesId: string;
		tmdbId: number;
		title: string;
	} & SearchOnAddOrigin
): Promise<SearchOnAddResult> {
	const { seriesId } = params;

	const indexerManager = await getIndexerManager();
	const seriesRow = await db.query.series.findFirst({
		where: eq(series.id, seriesId),
		columns: { scoringProfileId: true }
	});
	const seriesProfileId = seriesRow?.scoringProfileId ?? undefined;
	const availability = evaluateIndexerSearchAvailability(await indexerManager.getIndexers(), {
		searchType: 'tv',
		searchSource: 'automatic',
		allowedIndexerIds: await resolveAllowedIndexerIds(seriesProfileId),
		scoringProfileId: seriesProfileId,
		getDefinitionCapabilities: (id) => indexerManager.getDefinitionCapabilities(id)
	});

	if (!availability.ok) {
		logger.info(
			{ seriesId, code: availability.code },
			'[LibraryAddService] Skipping on-add search: no automatic indexers available'
		);
		await recordOnAddHistory(
			() =>
				recordManualSearchAttempt(
					{ seriesId },
					{ success: false, error: availability.message },
					'on_add',
					{ stampLastSearch: false }
				),
			{ seriesId }
		);
		return { triggered: false, searchWarning: availability.message };
	}

	const { jobId } = searchJobService.enqueue({
		seriesId,
		source: params.source ?? 'library_add',
		requestId: params.requestId
	});
	return { triggered: true, queued: true, jobId };
}
