/**
 * Audio-language upgrades toward a profile's target ("upgrade audio until").
 *
 * A language profile may name one entry of its audio list as the upgrade
 * target. Then:
 *
 * - a file whose probed audio ranks below the target can be replaced by a
 *   release in the target language without a better score (upgrade searches
 *   already visit every file whose quality profile allows upgrades);
 * - a release counts as a language upgrade only when its title claims the
 *   target (or a language ranked above it); a release that changes the audio
 *   to another language still below the target is refused, so "Italian,
 *   English, original" never swaps a Japanese file for an English dub when
 *   the target is Italian;
 * - a language upgrade must keep at least the current quality, unless the
 *   profile accepts lower quality for the language. A resolution downgrade
 *   still follows the quality profile's "prevent downgrades" rule.
 *
 * Files without probe data are left alone: the file name is not evidence of
 * the audio a file really has.
 */

import { getLanguagePriority, type EffectiveAudioPreference } from './audio-preference.js';
import { RESOLUTION_ORDER } from '#lib/server/indexers/parser/types.js';
import type { ScoringResult } from '#lib/server/scoring/types.js';

/** Position of the upgrade target in the preference list; null when there is none. */
export function audioUpgradeTargetIndex(preference: EffectiveAudioPreference): number | null {
	if (!preference.upgradeTarget) return null;
	const index = getLanguagePriority(preference.upgradeTarget, preference.languages);
	return Number.isFinite(index) ? index : null;
}

/** Best (lowest) list position among real audio languages; Infinity when none ranks. */
function bestRank(languages: readonly string[], preference: EffectiveAudioPreference): number {
	let best = Infinity;
	for (const raw of languages) {
		if (raw === 'multi' || raw === 'und') continue;
		const tag = raw === 'orig' ? preference.originalLanguage : raw;
		if (!tag) continue;
		best = Math.min(best, getLanguagePriority(tag, preference.languages));
	}
	return best;
}

/**
 * Whether a file's probed audio ranks below the profile's upgrade target.
 * Unknown audio (no probe, or only `und` tracks) never asks for an upgrade.
 */
export function fileNeedsAudioUpgrade(
	preference: EffectiveAudioPreference,
	probedAudioLanguages: readonly string[]
): boolean {
	const targetIndex = audioUpgradeTargetIndex(preference);
	if (targetIndex === null) return false;
	const real = probedAudioLanguages.filter((tag) => tag !== '' && tag !== 'und');
	if (real.length === 0) return false;
	return bestRank(real, preference) > targetIndex;
}

/**
 * Whether a release's title languages reach the upgrade target. `orig` stands
 * for the original language; `multi` alone says nothing about which languages.
 */
export function releaseReachesAudioTarget(
	preference: EffectiveAudioPreference,
	releaseLanguages: readonly string[]
): boolean {
	const targetIndex = audioUpgradeTargetIndex(preference);
	if (targetIndex === null) return false;
	return bestRank(releaseLanguages, preference) <= targetIndex;
}

/**
 * The score without custom formats that test the language: what is left is
 * the release's quality, so a language bonus cannot pass for better quality.
 */
export function qualityScore(result: ScoringResult): number {
	let languageScore = 0;
	for (const matched of result.matchedFormats) {
		if (matched.format.conditions?.some((condition) => condition.type === 'language')) {
			languageScore += matched.score;
		}
	}
	return result.totalScore - languageScore;
}

export type AudioUpgradeDecision =
	/** The audio rule does not apply: decide on quality as before. */
	| { kind: 'not-applicable' }
	/** The release brings the audio to the target and its quality is acceptable. */
	| { kind: 'accept'; reason: string }
	/** The release must not replace the file. */
	| { kind: 'reject'; reason: string };

/**
 * Decide a candidate against an existing file under the audio-upgrade rule.
 * `comparison` is `isUpgrade`'s result for the same pair.
 */
export function evaluateAudioUpgrade(input: {
	preference: EffectiveAudioPreference | null | undefined;
	probedAudioLanguages: readonly string[];
	releaseLanguages: readonly string[];
	comparison: { existing: ScoringResult; candidate: ScoringResult };
	preventDowngrades: boolean;
}): AudioUpgradeDecision {
	const { preference, probedAudioLanguages, releaseLanguages, comparison } = input;
	if (!preference || !fileNeedsAudioUpgrade(preference, probedAudioLanguages)) {
		return { kind: 'not-applicable' };
	}
	const target = preference.upgradeTarget!;

	if (!releaseReachesAudioTarget(preference, releaseLanguages)) {
		// Another language below the target is not the upgrade the profile asks
		// for; the same (or unknown) language still upgrades on quality.
		const releaseRank = bestRank(releaseLanguages, preference);
		const fileRank = bestRank(probedAudioLanguages, preference);
		if (releaseRank < fileRank) {
			return {
				kind: 'reject',
				reason: `Audio would change to a language below the upgrade target (${target})`
			};
		}
		return { kind: 'not-applicable' };
	}

	const { existing, candidate } = comparison;
	if (
		candidate.isBanned ||
		candidate.sizeRejected ||
		candidate.protocolRejected ||
		!candidate.meetsMinimum
	) {
		return { kind: 'reject', reason: 'Release is not acceptable for the quality profile' };
	}

	const resolutionDown =
		RESOLUTION_ORDER[candidate.resolution] < RESOLUTION_ORDER[existing.resolution];

	if (preference.upgradeAllowLowerQuality === true) {
		if (resolutionDown && input.preventDowngrades) {
			return {
				kind: 'reject',
				reason: `Language upgrade to ${target} would lower the resolution, which the quality profile prevents`
			};
		}
		return { kind: 'accept', reason: `Audio upgrade to ${target} (lower quality accepted)` };
	}

	if (resolutionDown || qualityScore(candidate) < qualityScore(existing)) {
		return {
			kind: 'reject',
			reason: `Language upgrade to ${target} has lower quality than the current file`
		};
	}
	return { kind: 'accept', reason: `Audio upgrade to ${target}` };
}
