import { classifyImportCandidate } from '#lib/server/downloadClients/import/import-candidate.js';
import { getMediaParseStem } from '#lib/server/library/media-utils.js';
import {
	matchEpisodesForIdentifiers,
	resolveTvEpisodeIdentifiers,
	type SeriesType
} from '#lib/server/library/tv-episode-resolver.js';

/** One file of a torrent, as its metainfo lists it. */
export interface PackFile {
	/** Path inside the torrent, the torrent's own root folder included. */
	path: string;
	length?: number;
}

export interface PackEpisode {
	id: string;
	seasonNumber: number;
	episodeNumber: number;
	absoluteEpisodeNumber?: number | null;
	airDate?: string | null;
	title?: string | null;
}

export type PackContents =
	| {
			/** At least one file is a wanted episode. */
			verdict: 'holds';
			heldEpisodeIds: string[];
	  }
	| {
			/** Every episode file names a library episode, and none is wanted. */
			verdict: 'lacks';
			/** Library episodes the files hold, in file order, deduplicated. */
			heldEpisodes: PackEpisode[];
	  }
	| {
			/** No wanted episode among the files that resolved, and some did not resolve. */
			verdict: 'unknown';
			unresolvedFiles: string[];
	  };

/**
 * Read which library episodes a torrent holds from its file list, the way the
 * import will read them once the download lands.
 *
 * A pack's title is a claim; its file names are what the import acts on. They
 * disagree when a tracker numbers episodes its own way: Il Corsaro Blu's
 * "Detective Conan S01e131 144" carries the Italian numbering, where long
 * episodes were split into parts, and holds S05E18-S05E28 rather than the
 * S06E01 its numbers point to.
 *
 * Only a file's own name and folders are evidence here. The import falls back
 * to the release title for a name it cannot read, but the title is the claim
 * being checked, so a file that does not name its episode counts as unknown.
 */
export function judgePackContents(input: {
	files: readonly PackFile[];
	episodes: readonly PackEpisode[];
	targetEpisodeIds: readonly string[];
	seriesType: SeriesType;
}): PackContents {
	const targets = new Set(input.targetEpisodeIds);
	const held = new Map<string, PackEpisode>();
	const heldTargets = new Set<string>();
	const unresolvedFiles: string[] = [];

	for (const file of input.files) {
		const relativePath = pathInsideDownload(file.path);
		// Size unknown: let the name decide rather than the import's size floor.
		const candidate = classifyImportCandidate(relativePath, file.length ?? Number.MAX_SAFE_INTEGER);
		if (!candidate.importable) continue;

		const stem = getMediaParseStem(relativePath);
		const identifiers = resolveTvEpisodeIdentifiers({
			filePath: relativePath,
			fileName: stem,
			seriesType: input.seriesType
		});
		const matched =
			identifiers.length > 0
				? matchEpisodesForIdentifiers(input.episodes, {}, identifiers, { fileTitles: [stem] })
				: null;

		if (!matched) {
			unresolvedFiles.push(relativePath);
			continue;
		}

		for (const episode of matched.episodes) {
			held.set(episode.id, episode);
			if (targets.has(episode.id)) heldTargets.add(episode.id);
		}
	}

	if (heldTargets.size > 0) {
		return { verdict: 'holds', heldEpisodeIds: [...heldTargets] };
	}
	if (held.size > 0 && unresolvedFiles.length === 0) {
		return { verdict: 'lacks', heldEpisodes: [...held.values()] };
	}
	return { verdict: 'unknown', unresolvedFiles };
}

/**
 * A multi-file torrent lists its files under the torrent's name; the import
 * sees paths from inside that folder, so the folder is dropped here too.
 */
function pathInsideDownload(path: string): string {
	const segments = path.replace(/\\/g, '/').split('/').filter(Boolean);
	return segments.length > 1 ? segments.slice(1).join('/') : segments.join('/');
}

/** `S05E18`, or `S05E18-S05E28` for a run, for logs and rejection reasons. */
export function describeEpisodes(episodes: readonly PackEpisode[]): string {
	const labels = [...episodes]
		.sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber)
		.map(
			(episode) =>
				`S${String(episode.seasonNumber).padStart(2, '0')}E${String(episode.episodeNumber).padStart(2, '0')}`
		);
	if (labels.length <= 2) return labels.join(', ');
	return `${labels[0]}-${labels[labels.length - 1]}`;
}
