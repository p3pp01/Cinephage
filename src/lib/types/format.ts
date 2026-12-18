/**
 * Format Type Definitions for UI
 *
 * These types are used by the custom formats UI components.
 * They mirror the server-side types with additional UI-specific properties.
 */

import type {
	FormatCategory,
	FormatCondition,
	ConditionType,
	Resolution,
	Source,
	Codec,
	AudioCodec,
	AudioChannels,
	HdrFormat
} from '#lib/server/scoring/index.js';
import * as m from '#lib/paraglide/messages.js';

// Re-export server types for convenience
export type {
	FormatCategory,
	FormatCondition,
	ConditionType,
	Resolution,
	Source,
	Codec,
	AudioCodec,
	AudioChannels,
	HdrFormat
};

/**
 * Category labels for display in the UI
 */
export const FORMAT_CATEGORY_LABELS: Record<FormatCategory, string> = {
	get resolution() {
		return m.formats_category_resolution();
	},
	get source() {
		return m.formats_category_source();
	},
	get release_group_tier() {
		return m.formats_category_releaseGroupTier();
	},
	get audio() {
		return m.library_scoreDetail_audio();
	},
	hdr: 'HDR',
	get streaming() {
		return m.formats_category_streaming();
	},
	get micro() {
		return m.formats_category_micro();
	},
	get low_quality() {
		return m.formats_category_lowQuality();
	},
	get banned() {
		return m.formats_category_banned();
	},
	get enhancement() {
		return m.formats_category_enhancement();
	},
	get codec() {
		return m.library_scoreDetail_codec();
	},
	get other() {
		return m.library_movies_other();
	}
};

/**
 * Category descriptions for tooltips/help text
 */
export const FORMAT_CATEGORY_DESCRIPTIONS: Record<FormatCategory, string> = {
	get resolution() {
		return m.formats_categoryDesc_resolution();
	},
	get source() {
		return m.formats_categoryDesc_source();
	},
	get release_group_tier() {
		return m.formats_categoryDesc_releaseGroupTier();
	},
	get audio() {
		return m.formats_categoryDesc_audio();
	},
	get hdr() {
		return m.formats_categoryDesc_hdr();
	},
	get streaming() {
		return m.formats_categoryDesc_streaming();
	},
	get micro() {
		return m.formats_categoryDesc_micro();
	},
	get low_quality() {
		return m.formats_categoryDesc_lowQuality();
	},
	get banned() {
		return m.formats_categoryDesc_banned();
	},
	get enhancement() {
		return m.formats_categoryDesc_enhancement();
	},
	get codec() {
		return m.formats_categoryDesc_codec();
	},
	get other() {
		return m.formats_categoryDesc_other();
	}
};

/**
 * Category display order in the UI
 */
export const FORMAT_CATEGORY_ORDER: FormatCategory[] = [
	'resolution',
	'source',
	'audio',
	'hdr',
	'release_group_tier',
	'streaming',
	'enhancement',
	'codec',
	'micro',
	'low_quality',
	'banned',
	'other'
];

/**
 * Category icons (Lucide icon names)
 */
export const FORMAT_CATEGORY_ICONS: Record<FormatCategory, string> = {
	resolution: 'Monitor',
	source: 'Film',
	release_group_tier: 'Users',
	audio: 'Volume2',
	hdr: 'Sun',
	streaming: 'Tv',
	micro: 'Minimize2',
	low_quality: 'AlertTriangle',
	banned: 'Ban',
	enhancement: 'Sparkles',
	codec: 'FileCode',
	other: 'MoreHorizontal'
};

/**
 * Condition type labels for the UI
 */
export const CONDITION_TYPE_LABELS: Record<ConditionType, string> = {
	get resolution() {
		return m.search_labelResolution();
	},
	get source() {
		return m.search_labelSource();
	},
	get release_title() {
		return m.formats_conditionType_releaseTitle();
	},
	get release_group() {
		return m.formats_conditionType_releaseGroup();
	},
	get codec() {
		return m.search_labelCodec();
	},
	get audio_codec() {
		return m.search_labelAudioCodec();
	},
	get audio_channels() {
		return m.formats_conditionType_audioChannels();
	},
	audio_atmos: 'Atmos',
	get hdr() {
		return m.formats_conditionType_hdr();
	},
	get streaming_service() {
		return m.library_scoreDetail_streamingServiceLabel();
	},
	get flag() {
		return m.formats_conditionType_flag();
	},
	get indexer() {
		return m.formats_conditionType_indexer();
	},
	get language() {
		return m.formats_conditionType_language();
	}
};

/**
 * Condition type descriptions for help text
 */
export const CONDITION_TYPE_DESCRIPTIONS: Record<ConditionType, string> = {
	get resolution() {
		return m.formats_conditionTypeDesc_resolution();
	},
	get source() {
		return m.formats_conditionTypeDesc_source();
	},
	get release_title() {
		return m.formats_conditionTypeDesc_releaseTitle();
	},
	get release_group() {
		return m.formats_conditionTypeDesc_releaseGroup();
	},
	get codec() {
		return m.formats_conditionTypeDesc_codec();
	},
	get audio_codec() {
		return m.formats_conditionTypeDesc_audioCodec();
	},
	get audio_channels() {
		return m.formats_conditionTypeDesc_audioChannels();
	},
	get audio_atmos() {
		return m.formats_conditionTypeDesc_audioAtmos();
	},
	get hdr() {
		return m.formats_conditionTypeDesc_hdr();
	},
	get streaming_service() {
		return m.formats_conditionTypeDesc_streamingService();
	},
	get flag() {
		return m.formats_conditionTypeDesc_flag();
	},
	get indexer() {
		return m.formats_conditionTypeDesc_indexer();
	},
	get language() {
		return m.formats_conditionTypeDesc_language();
	}
};

/**
 * Available resolutions for condition matching
 */
export const AVAILABLE_RESOLUTIONS: Resolution[] = ['2160p', '1080p', '720p', '480p', 'unknown'];

/**
 * Resolution labels for the UI
 */
export const RESOLUTION_LABELS: Record<Resolution, string> = {
	'2160p': '4K (2160p)',
	'1080p': 'Full HD (1080p)',
	'720p': 'HD (720p)',
	'480p': 'SD (480p)',
	get unknown() {
		return m.common_unknown();
	}
};

/**
 * Available sources for condition matching
 */
export const AVAILABLE_SOURCES: Source[] = [
	'remux',
	'bluray',
	'hdrip',
	'webdl',
	'webrip',
	'hdtv',
	'dvd',
	'cam',
	'telesync',
	'telecine',
	'screener',
	'unknown'
];

/**
 * Source labels for the UI
 */
export const SOURCE_LABELS: Record<Source, string> = {
	remux: 'Remux',
	get bluray() {
		return m.formats_source_bluray();
	},
	hdrip: 'HDRip',
	webdl: 'WEB-DL',
	webrip: 'WEBRip',
	hdtv: 'HDTV',
	dvd: 'DVD',
	cam: 'CAM',
	telesync: 'Telesync',
	telecine: 'Telecine',
	screener: 'Screener',
	get unknown() {
		return m.common_unknown();
	}
};

/**
 * Available codecs for condition matching
 */
export const AVAILABLE_CODECS: Codec[] = [
	'av1',
	'vvc',
	'h265',
	'h264',
	'vp9',
	'vc1',
	'xvid',
	'divx',
	'mpeg2',
	'unknown'
];

/**
 * Codec labels for the UI
 */
export const CODEC_LABELS: Record<Codec, string> = {
	av1: 'AV1',
	vvc: 'VVC (H.266)',
	h265: 'HEVC (H.265/x265)',
	h264: 'AVC (H.264/x264)',
	vp9: 'VP9',
	vc1: 'VC-1',
	xvid: 'XviD',
	divx: 'DivX',
	mpeg2: 'MPEG-2',
	get unknown() {
		return m.common_unknown();
	}
};

/**
 * Available audio codecs for condition matching
 */
export const AVAILABLE_AUDIO_CODECS: AudioCodec[] = [
	'truehd',
	'dts-x',
	'dts-hdma',
	'dts-hd-hra',
	'dts-hd',
	'dts-es',
	'dts',
	'dd+',
	'dd',
	'flac',
	'pcm',
	'opus',
	'aac',
	'mp3',
	'unknown'
];

/**
 * Audio codec labels for the UI
 */
export const AUDIO_CODEC_LABELS: Record<AudioCodec, string> = {
	truehd: 'TrueHD',
	'dts-x': 'DTS:X',
	'dts-hdma': 'DTS-HD Master Audio',
	'dts-hd-hra': 'DTS-HD HRA',
	'dts-hd': 'DTS-HD',
	'dts-es': 'DTS-ES',
	dts: 'DTS',
	'dd+': 'Dolby Digital Plus (DD+)',
	dd: 'Dolby Digital (DD)',
	flac: 'FLAC',
	pcm: 'PCM',
	opus: 'Opus',
	aac: 'AAC',
	mp3: 'MP3',
	get unknown() {
		return m.common_unknown();
	}
};

export const AVAILABLE_AUDIO_CHANNELS: AudioChannels[] = ['7.1', '5.1', '2.0', '1.0', 'unknown'];

export const AUDIO_CHANNEL_LABELS: Record<AudioChannels, string> = {
	'7.1': '7.1 Surround',
	'5.1': '5.1 Surround',
	'2.0': '2.0 Stereo',
	'1.0': '1.0 Mono',
	get unknown() {
		return m.common_unknown();
	}
};

/**
 * Available HDR formats for condition matching
 * Note: null represents SDR (no HDR)
 */
export const AVAILABLE_HDR: (HdrFormat | 'sdr')[] = [
	'dolby-vision',
	'hdr10+',
	'hdr10',
	'hdr',
	'hlg',
	'pq',
	'sdr'
];

/**
 * HDR format labels for the UI
 */
export const HDR_LABELS: Record<NonNullable<HdrFormat> | 'sdr', string> = {
	'dolby-vision': 'Dolby Vision',
	'hdr10+': 'HDR10+',
	hdr10: 'HDR10',
	get hdr() {
		return m.formats_hdr_generic();
	},
	hlg: 'HLG',
	pq: 'PQ',
	get sdr() {
		return m.formats_hdr_sdr();
	}
};

/**
 * Render a set of detected HDR formats for display.
 *
 * Combo releases legitimately carry more than one format ("Dolby Vision +
 * HDR10+"), so they are joined rather than collapsed to the headline format.
 * Returns null when nothing was detected.
 */
export function formatHdrFormats(formats: readonly string[] | null | undefined): string | null {
	if (!formats || formats.length === 0) return null;
	return formats
		.map((format) => HDR_LABELS[format as NonNullable<HdrFormat>] ?? format)
		.join(' + ');
}

/**
 * Available streaming services for condition matching
 */
export const AVAILABLE_STREAMING_SERVICES = [
	'AMZN',
	'NF',
	'ATVP',
	'DSNP',
	'HMAX',
	'MAX',
	'PCOK',
	'PMTP',
	'HULU',
	'iT',
	'STAN',
	'CRAV',
	'NOW',
	'SHO',
	'ROKU'
] as const;

export type StreamingService = (typeof AVAILABLE_STREAMING_SERVICES)[number];

/**
 * Streaming service labels for the UI
 */
export const STREAMING_SERVICE_LABELS: Record<StreamingService, string> = {
	AMZN: 'Amazon Prime Video',
	NF: 'Netflix',
	ATVP: 'Apple TV+',
	DSNP: 'Disney+',
	HMAX: 'HBO Max',
	MAX: 'Max',
	PCOK: 'Peacock',
	PMTP: 'Paramount+',
	HULU: 'Hulu',
	iT: 'iTunes',
	STAN: 'Stan',
	CRAV: 'Crave',
	NOW: 'NOW',
	SHO: 'Showtime',
	ROKU: 'Roku Channel'
};

/**
 * Available flags for condition matching
 */
export const AVAILABLE_FLAGS = ['isRemux', 'isRepack', 'isProper', 'is3d'] as const;

export type ReleaseFlag = (typeof AVAILABLE_FLAGS)[number];

/**
 * Flag labels for the UI
 */
export const FLAG_LABELS: Record<ReleaseFlag, string> = {
	get isRemux() {
		return m.formats_flag_isRemux();
	},
	get isRepack() {
		return m.formats_flag_isRepack();
	},
	get isProper() {
		return m.formats_flag_isProper();
	},
	get is3d() {
		return m.formats_flag_is3d();
	}
};

/**
 * Flag descriptions for the UI
 */
export const FLAG_DESCRIPTIONS: Record<ReleaseFlag, string> = {
	get isRemux() {
		return m.formats_flagDesc_isRemux();
	},
	get isRepack() {
		return m.formats_flagDesc_isRepack();
	},
	get isProper() {
		return m.formats_flagDesc_isProper();
	},
	get is3d() {
		return m.formats_flagDesc_is3d();
	}
};

/**
 * Extended format for UI display
 * Matches ExtendedCustomFormat from FormatRegistry
 *
 * Note: Formats no longer have defaultScore. Scores are defined per-profile
 * in the profile's formatScores mapping.
 */
export interface UICustomFormat {
	id: string;
	name: string;
	description?: string;
	category: FormatCategory;
	tags: string[];
	conditions: FormatCondition[];
	isBuiltIn: boolean;
	enabled: boolean;
	createdAt?: string;
	updatedAt?: string;
}

export interface CustomFormatFormData {
	name: string;
	description?: string;
	category: FormatCategory;
	tags: string[];
	conditions: FormatCondition[];
	enabled: boolean;
}

/**
 * Format score entry with metadata
 *
 * Note: Without defaultScore, scores are simply what the profile defines.
 * A score of 0 means the profile doesn't prioritize this format.
 */
export interface FormatScoreEntry {
	formatId: string;
	formatName: string;
	formatCategory: FormatCategory;
	score: number;
}

/**
 * Grouped format scores by category
 */
export type GroupedFormatScores = Map<FormatCategory, FormatScoreEntry[]>;

/**
 * Helper to group format scores by category
 */
export function groupFormatScoresByCategory(
	formatScores: Record<
		string,
		{
			score: number;
			formatName: string;
			formatCategory: string;
		}
	>
): GroupedFormatScores {
	const grouped = new Map<FormatCategory, FormatScoreEntry[]>();

	for (const [formatId, entry] of Object.entries(formatScores)) {
		const category = entry.formatCategory as FormatCategory;
		const existing = grouped.get(category) || [];
		existing.push({
			formatId,
			formatName: entry.formatName,
			formatCategory: category,
			score: entry.score
		});
		grouped.set(category, existing);
	}

	// Sort each category by format name
	for (const [, entries] of grouped) {
		entries.sort((a, b) => a.formatName.localeCompare(b.formatName));
	}

	return grouped;
}

/**
 * Filter format scores by search query
 */
export function filterFormatScores(scores: FormatScoreEntry[], query: string): FormatScoreEntry[] {
	if (!query) return scores;
	const lowerQuery = query.toLowerCase();
	return scores.filter((s) => s.formatName.toLowerCase().includes(lowerQuery));
}

/**
 * Count non-zero scores in a group (formats that have been assigned a score)
 */
export function countNonZeroScores(scores: FormatScoreEntry[]): number {
	return scores.filter((s) => s.score !== 0).length;
}
