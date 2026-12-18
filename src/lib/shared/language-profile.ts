/**
 * Combined audio + subtitle language profile model.
 *
 * One profile per media item expresses ordered audio preferences and ordered
 * subtitle requirements. Forced/HI intent is part of each requirement tuple,
 * which prevents contradictory boolean combinations.
 */

import { normalizeLanguageCode, type LanguageTag } from './languages.js';

export type SubtitleVariant = 'regular' | 'forced' | 'both';

export type SubtitleAccessibility = 'any' | 'prefer-hi' | 'require-hi' | 'exclude-hi';

/**
 * How strictly the audio preference is enforced during acquisition.
 * 'prefer' ranks matching releases higher but never blocks a grab (soft);
 * 'require' additionally rejects releases whose evidence affirmatively
 * contradicts the preference - absence of evidence never rejects.
 */
export type AudioAcquisitionMode = 'prefer' | 'require';

/**
 * Placeholder entry for an audio language list: "the title's original
 * language", at its position in the order. Each item resolves it to its own
 * original language (`expandOriginalAudioLanguage`); dropped when the
 * original is unknown.
 */
export const ORIGINAL_AUDIO_LANGUAGE = 'original';

/**
 * Replace the `original` placeholder with the item's original language.
 * Order is preserved; when the original is unknown the placeholder is
 * dropped. Deduplication is left to the caller (the earliest position of a
 * repeated language wins there).
 */
export function expandOriginalAudioLanguage(
	languages: readonly string[],
	originalLanguage: string | null | undefined
): string[] {
	const original = originalLanguage?.trim() ?? '';
	return languages.flatMap((tag) =>
		tag === ORIGINAL_AUDIO_LANGUAGE ? (original ? [original] : []) : [tag]
	);
}

export interface AudioPreference {
	/** Prefer the media's original audio track when choosing releases/sources */
	preferOriginal: boolean;
	/**
	 * Ordered fallback audio languages; empty means no preference. May hold
	 * `ORIGINAL_AUDIO_LANGUAGE` once, which ranks the title's original language
	 * at that position (and then `preferOriginal` is ignored).
	 */
	languages: LanguageTag[];
	/** Enforcement mode for acquisition (default 'prefer') */
	mode: AudioAcquisitionMode;
	/**
	 * Require EVERY listed language in the file's audio (verified by ffprobe
	 * after import). Off by default: the list is otherwise an ordered set of
	 * alternatives. Stored in the profile's JSON blob, so absent means false -
	 * profiles saved before the field existed keep their current meaning.
	 */
	requireAll?: boolean;
	/**
	 * Keep looking for a better audio language up to this entry of `languages`
	 * (a tag or `ORIGINAL_AUDIO_LANGUAGE`): a file whose probed audio ranks
	 * below it stays upgradeable, and only a release that reaches it counts as
	 * a language upgrade. Absent or null means never (the default).
	 */
	upgradeUntil?: string | null;
	/**
	 * Accept a release of lower quality when it brings the audio up to
	 * `upgradeUntil`. Off by default: the language upgrade must then be at
	 * least as good as the current file. A resolution downgrade still follows
	 * the quality profile's "prevent downgrades" rule.
	 */
	upgradeAllowLowerQuality?: boolean;
}

export interface SubtitleRequirement {
	tag: LanguageTag;
	variant: SubtitleVariant;
	accessibility: SubtitleAccessibility;
	/**
	 * Audio languages that make this requirement unnecessary: when the file's
	 * probed audio (ffprobe, never the file name) has one of them, the
	 * requirement counts as satisfied. Absent or empty means always required.
	 * Not part of the requirement's identity (`requirementKey`).
	 */
	satisfiedByAudio?: LanguageTag[];
}

/**
 * Whether the file's probed audio makes a requirement unnecessary. Unknown
 * audio (no probe, or only `und` tracks) never covers anything.
 */
export function isRequirementCoveredByAudio(
	requirement: Pick<SubtitleRequirement, 'satisfiedByAudio'>,
	probedAudioLanguages: readonly string[]
): boolean {
	const wanted = requirement.satisfiedByAudio;
	if (!wanted || wanted.length === 0 || probedAudioLanguages.length === 0) return false;
	const probedBases = new Set(
		probedAudioLanguages
			.map((tag) => normalizeLanguageCode(tag).split('-')[0])
			.filter((base) => base !== '' && base !== 'und')
	);
	return wanted.some((tag) => probedBases.has(normalizeLanguageCode(tag).split('-')[0]));
}

export interface LanguageProfileV2 {
	id: string;
	name: string;
	audio: AudioPreference;
	subtitles: SubtitleRequirement[];
	/** Stop acquiring after the requirement at this rank is satisfied */
	cutoffRank: number | null;
	/** Normalized 0-100 threshold shared by movies and episodes */
	minimumScore: number;
	upgradesAllowed: boolean;
}

/**
 * Where an effective profile was resolved from, in resolution order:
 * per-item override ('movie'/'series') > owning library default > instance
 * default (language_settings.default_profile_id).
 */
export type EffectiveLanguageProfileSource = 'movie' | 'series' | 'library' | 'default';

/** The profile that governs an item plus the level it was resolved from. */
export interface EffectiveLanguageProfile {
	profile: LanguageProfileV2;
	source: EffectiveLanguageProfileSource;
}

/**
 * The subtitle requirements actually in force for an item, plus where they
 * came from and the policy profile that still governs audio/score/upgrades.
 *
 * Resolution: item override ('movie'/'series'/'episode') replaces ONLY the
 * requirement list - cutoff never applies to an override - otherwise the
 * profile chain's subtitles with cutoff semantics.
 */
export interface EffectiveSubtitleRequirements {
	requirements: SubtitleRequirement[];
	source: EffectiveLanguageProfileSource | 'episode';
	/** Policy in force (audio preference, minimumScore, upgradesAllowed). */
	profile: LanguageProfileV2 | null;
	/** False when the requirements came from a per-item override. */
	cutoffApplies: boolean;
}

/** Per-episode cutoff-aware requirement progress for a series page. */
export interface EpisodeSubtitleCounts {
	satisfiedCount: number;
	totalRequirements: number;
	/** True when the cutoff-rank requirement itself is satisfied. */
	satisfiedViaCutoff: boolean;
}

export const DEFAULT_MINIMUM_SCORE = 70;

/** Stable identity for a subtitle requirement, used for dedupe and state keys. */
export function requirementKey(requirement: SubtitleRequirement): string {
	return `${requirement.tag}|${requirement.variant}|${requirement.accessibility}`;
}
