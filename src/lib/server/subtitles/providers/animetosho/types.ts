/**
 * AnimeTosho feed API types.
 *
 * Shapes as served by https://feed.animetosho.net/json (checked 2026-12-18).
 */

/** One torrent in a feed listing (`/json?q=…`). */
export interface AnimeToshoEntry {
	id: number;
	title: string;
	/** Number of files in the torrent: 1 for a single episode or movie. */
	num_files: number;
	/** Total size in bytes; the file's size when `num_files` is 1. */
	total_size: number;
	info_hash?: string | null;
	anidb_aid?: number | null;
	anidb_eid?: number | null;
	seeders?: number | null;
	timestamp?: number;
	status?: string;
}

/** Track metadata of an extracted attachment. */
export interface AnimeToshoTrackInfo {
	/** ISO 639-2 code (`ita`, `eng`, `ger`, `chi`…), when the track declares one. */
	language_code?: string | null;
	/** Track name, e.g. `CR`, `Brazilian_CR`, `Signs & Songs`. */
	name?: string | null;
	/** Codec: `ASS`, `SRT`/`SubRip`, `PGS`… */
	format?: string | null;
	forced?: boolean;
	default?: boolean;
	tracknum?: number;
}

/** An attachment extracted from a file: subtitle tracks, fonts, chapters. */
export interface AnimeToshoAttachment {
	id: number;
	type: 'subtitle' | 'font' | string;
	info?: AnimeToshoTrackInfo;
	size?: number | null;
	/** Download URL (xz-compressed), e.g. `https://storage.animetosho.net/attachments/002a3/d8d.xz?filename=…`. */
	url: string;
}

/** A file of a torrent. */
export interface AnimeToshoFile {
	id: number;
	filename: string;
	size: number;
	attachments?: AnimeToshoAttachment[];
}

/** A torrent's details (`/json?show=torrent&id=…` or `&btih=…`). */
export interface AnimeToshoTorrent extends AnimeToshoEntry {
	files: AnimeToshoFile[];
	is_batch?: boolean;
	tvdbid?: number | null;
	/** A string in the feed (`"209867"`). */
	tmdbid?: number | string | null;
	imdbid?: string | null;
	tvdb_season?: number | null;
}
