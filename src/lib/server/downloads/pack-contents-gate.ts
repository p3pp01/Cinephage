import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { episodes, series } from '#lib/server/db/schema.js';
import { parseRelease } from '#lib/server/indexers/parser/ReleaseParser.js';
import type { SeriesType } from '#lib/server/library/tv-episode-resolver.js';
import { createChildLogger } from '#lib/logging/index.js';
import {
	describeEpisodes,
	judgePackContents,
	type PackContents,
	type PackEpisode,
	type PackFile
} from './pack-contents.js';

const logger = createChildLogger({ module: 'PackContents', logDomain: 'downloads' });

export type PackContentsCheck =
	| { allowed: true; contents?: PackContents }
	| { allowed: false; reason: string; contents?: PackContents };

/**
 * Decide whether an automatic grab may take a TV release, from the file list
 * its .torrent carries (`files`, or null when only a magnet resolved).
 *
 * Two refusals, both about what the import would find once the download lands:
 *
 * - The files name other library episodes and none of the wanted ones. The
 *   pack would download and import nothing the search was for.
 * - The title numbers the release as season 1 while every wanted episode lies
 *   in a later season. Such a release was matched by its absolute number
 *   alone, and an absolute numbering need not be the library's, so its files
 *   have to confirm it; a magnet has no files to confirm anything.
 *
 * Everything else is allowed, including files that do not name their episode:
 * the import has its own fallbacks for those, and a check that only reads
 * names cannot overrule them. A manual grab never comes here - the person who
 * picked the release has already decided.
 */
export async function checkPackContentsForGrab(params: {
	releaseTitle: string;
	seriesId: string;
	targetEpisodeIds: readonly string[];
	files: readonly PackFile[] | null;
}): Promise<PackContentsCheck> {
	if (params.targetEpisodeIds.length === 0) return { allowed: true };

	let library: { seriesType: SeriesType; episodes: PackEpisode[] };
	try {
		library = await loadLibrary(params.seriesId);
	} catch (error) {
		// The check guards against a wasted download; it must not block grabs
		// when it cannot run.
		logger.debug(
			{ seriesId: params.seriesId, error: error instanceof Error ? error.message : String(error) },
			'[PackContents] Library unavailable, skipping the file-list check'
		);
		return { allowed: true };
	}

	const targetIds = new Set(params.targetEpisodeIds);
	const targets = library.episodes.filter((episode) => targetIds.has(episode.id));
	if (targets.length === 0) return { allowed: true };

	const contents = params.files
		? judgePackContents({
				files: params.files,
				episodes: library.episodes,
				targetEpisodeIds: params.targetEpisodeIds,
				seriesType: library.seriesType
			})
		: undefined;

	if (contents?.verdict === 'lacks') {
		return {
			allowed: false,
			contents,
			reason: `Pack holds ${describeHeld(contents.heldEpisodes)}, not the wanted ${describeEpisodes(targets)}`
		};
	}

	if (titleNumbersAsSeasonOne(params.releaseTitle, targets) && contents?.verdict !== 'holds') {
		return {
			allowed: false,
			contents,
			reason: contents
				? `Release numbers its episodes as season 1 and its files do not confirm ${describeEpisodes(targets)}`
				: `Release numbers its episodes as season 1 and no file list is available to confirm ${describeEpisodes(targets)}`
		};
	}

	return { allowed: true, contents };
}

async function loadLibrary(
	seriesId: string
): Promise<{ seriesType: SeriesType; episodes: PackEpisode[] }> {
	const [seriesRow] = await db
		.select({ seriesType: series.seriesType })
		.from(series)
		.where(eq(series.id, seriesId))
		.limit(1);

	const rows = await db
		.select({
			id: episodes.id,
			seasonNumber: episodes.seasonNumber,
			episodeNumber: episodes.episodeNumber,
			absoluteEpisodeNumber: episodes.absoluteEpisodeNumber,
			airDate: episodes.airDate,
			title: episodes.title
		})
		.from(episodes)
		.where(eq(episodes.seriesId, seriesId));

	const seriesType = seriesRow?.seriesType;
	return {
		seriesType: seriesType === 'anime' || seriesType === 'daily' ? seriesType : 'standard',
		episodes: rows
	};
}

/**
 * The release's own season/episode claim is season 1, while every wanted
 * episode lies past it: the only way such a release reaches the grab is the
 * search's absolute-number match.
 */
function titleNumbersAsSeasonOne(title: string, targets: readonly PackEpisode[]): boolean {
	const claim = parseRelease(title).episode;
	if (!claim || claim.isSeasonPack || claim.season !== 1) return false;
	if (!claim.episodes || claim.episodes.length === 0) return false;
	return targets.every((episode) => episode.seasonNumber > 1);
}

function describeHeld(held: readonly PackEpisode[]): string {
	const label = describeEpisodes(held);
	return held.length > 2 ? `${held.length} other episodes (${label})` : label;
}
