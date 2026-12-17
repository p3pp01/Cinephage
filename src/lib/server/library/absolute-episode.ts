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

/** The absolute number of a library series' episode, or undefined when unknown. */
export async function getAbsoluteEpisodeNumber(
	seriesId: string,
	season: number,
	episode: number
): Promise<number | undefined> {
	if (season <= 0) return undefined;
	const rows = await db
		.select({
			seasonNumber: episodes.seasonNumber,
			episodeNumber: episodes.episodeNumber,
			absoluteEpisodeNumber: episodes.absoluteEpisodeNumber
		})
		.from(episodes)
		.where(and(eq(episodes.seriesId, seriesId), gt(episodes.seasonNumber, 0)));
	return computeAbsoluteEpisodeNumber(rows, season, episode);
}
