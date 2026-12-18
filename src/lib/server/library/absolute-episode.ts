/**
 * Absolute episode numbers for anime searches.
 *
 * Anime releases are numbered across the whole run ("Detective Conan - 135"),
 * while the library stores seasons. Metadata rarely carries the absolute number
 * (TMDB episode groups never do), so it is derived from the episode's position
 * among the regular episodes, the way ImportService names anime files.
 */
import { and, eq, gt } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { episodes } from '#lib/server/db/schema.js';

export interface EpisodeNumbering {
	seasonNumber: number;
	episodeNumber: number;
	absoluteEpisodeNumber: number | null;
}

/**
 * The absolute number of season/episode within `allEpisodes`: its stored value
 * when there is one, otherwise one past the previous regular episode. Specials
 * (season 0) are not counted. Undefined when the episode is not in the list.
 */
export function computeAbsoluteEpisodeNumber(
	allEpisodes: readonly EpisodeNumbering[],
	season: number,
	episode: number
): number | undefined {
	if (season <= 0) return undefined;

	const regular = allEpisodes
		.filter((ep) => ep.seasonNumber > 0)
		.sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);

	let lastAbsolute = 0;
	for (const ep of regular) {
		const absolute =
			typeof ep.absoluteEpisodeNumber === 'number' && ep.absoluteEpisodeNumber > 0
				? ep.absoluteEpisodeNumber
				: lastAbsolute + 1;
		lastAbsolute = absolute;
		if (ep.seasonNumber === season && ep.episodeNumber === episode) return absolute;
	}
	return undefined;
}

/**
 * Whether the absolute number of season/episode is known rather than counted:
 * stored on the episode itself, or the series has a single regular season (its
 * episode number is the absolute one). A counted number only holds when the
 * library splits episodes the way release groups number them - Italy split
 * Detective Conan's long episodes into parts, so its counted S06E14 (148) is
 * not the Japanese episode 148. ImportService accepts such a number only when
 * the file also names the episode, and the search must ask the same.
 */
export function isAbsoluteEpisodeNumberKnown(
	allEpisodes: readonly EpisodeNumbering[],
	season: number,
	episode: number
): boolean {
	const regular = allEpisodes.filter((ep) => ep.seasonNumber > 0);
	const target = regular.find((ep) => ep.seasonNumber === season && ep.episodeNumber === episode);
	if (!target) return false;
	if (typeof target.absoluteEpisodeNumber === 'number' && target.absoluteEpisodeNumber > 0) {
		return true;
	}
	return new Set(regular.map((ep) => ep.seasonNumber)).size === 1;
}

export interface AbsoluteEpisodeInfo {
	/** The absolute number, stored or counted; undefined when the episode is unknown. */
	absoluteEpisode?: number;
	/** True when the number is only counted (see isAbsoluteEpisodeNumberKnown). */
	absoluteEpisodeDerived?: boolean;
	/** The library's episode title, evidence for a counted number. */
	episodeTitle?: string;
}

/** Absolute number of a library series' episode, whether it is only counted, and its title. */
export async function getAbsoluteEpisodeInfo(
	seriesId: string,
	season: number,
	episode: number
): Promise<AbsoluteEpisodeInfo> {
	if (season <= 0) return {};
	const rows = await db
		.select({
			seasonNumber: episodes.seasonNumber,
			episodeNumber: episodes.episodeNumber,
			absoluteEpisodeNumber: episodes.absoluteEpisodeNumber,
			title: episodes.title
		})
		.from(episodes)
		.where(and(eq(episodes.seriesId, seriesId), gt(episodes.seasonNumber, 0)));
	const absoluteEpisode = computeAbsoluteEpisodeNumber(rows, season, episode);
	if (absoluteEpisode === undefined) return {};
	const target = rows.find((ep) => ep.seasonNumber === season && ep.episodeNumber === episode);
	return {
		absoluteEpisode,
		absoluteEpisodeDerived: isAbsoluteEpisodeNumberKnown(rows, season, episode) ? undefined : true,
		episodeTitle: target?.title ?? undefined
	};
}
