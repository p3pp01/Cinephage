/**
 * UpgradeableSpecification
 *
 * Determines if a new release qualifies as an upgrade over an existing file.
 * Uses the existing scoring engine to compare releases.
 *
 * Checks:
 * 1. Profile allows upgrades
 * 2. Score improvement meets minimum increment
 * 3. New score doesn't exceed upgradeUntilScore cutoff
 * 4. The language profile's audio-upgrade target (`languages/audio-upgrade.ts`)
 */

import { isUpgrade } from '#lib/server/scoring/scorer.js';
import { qualityFilter } from '#lib/server/quality/index.js';
import type {
	IMonitoringSpecification,
	MovieContext,
	EpisodeContext,
	SpecificationResult,
	ReleaseCandidate
} from './types.js';
import { reject, accept, RejectionReason } from './types.js';
import type { ScoringProfile } from '#lib/server/scoring/types.js';
import { buildExistingAttrs } from './utils.js';
import { probedAudioLanguages, type ExistingFileRecord } from '#lib/server/scoring/utils.js';
import { extractAudioLanguages } from '#lib/server/indexers/parser/patterns/language.js';
import { resolveAudioPreferenceForItem } from '#lib/server/languages/audio-preference-resolver.js';
import {
	evaluateAudioUpgrade,
	type AudioUpgradeDecision
} from '#lib/server/languages/audio-upgrade.js';

/**
 * The audio-upgrade rule for one file: resolved only when the file has
 * probed audio, since a file without probe data is never upgraded for its
 * language.
 */
async function audioUpgradeDecision(
	mediaType: 'movie' | 'series',
	itemId: string,
	existingFile: ExistingFileRecord,
	releaseTitle: string,
	comparison: Parameters<typeof evaluateAudioUpgrade>[0]['comparison'],
	preventDowngrades: boolean
): Promise<AudioUpgradeDecision> {
	const probed = probedAudioLanguages(existingFile);
	if (probed.length === 0) return { kind: 'not-applicable' };
	const preference = await resolveAudioPreferenceForItem(mediaType, itemId);
	if (!preference.upgradeTarget) return { kind: 'not-applicable' };
	return evaluateAudioUpgrade({
		preference,
		probedAudioLanguages: probed,
		releaseLanguages: extractAudioLanguages(releaseTitle).languages,
		comparison,
		preventDowngrades
	});
}

/**
 * Check if a release is an upgrade for a movie
 */
export class MovieUpgradeableSpecification implements IMonitoringSpecification<MovieContext> {
	async isSatisfied(
		context: MovieContext,
		release?: ReleaseCandidate
	): Promise<SpecificationResult> {
		// Must have existing file to upgrade
		if (!context.existingFile) {
			return reject('no_existing_file');
		}

		// Must have release candidate
		if (!release) {
			return reject('no_release_candidate');
		}

		// Must have profile
		if (!context.profile) {
			return reject(RejectionReason.NO_PROFILE);
		}

		// Check if upgrades are allowed
		if (!context.profile.upgradesAllowed) {
			return reject(RejectionReason.UPGRADES_NOT_ALLOWED);
		}

		// Get the full profile with format scores
		const fullProfile = await qualityFilter.getProfile(context.profile.id);
		if (!fullProfile) {
			return reject(RejectionReason.NO_PROFILE);
		}

		// Extract existing file name for scoring
		const existingFileName = context.existingFile.sceneName || context.existingFile.relativePath;

		// Build existing attributes from stored quality data if available
		const existingAttrs = buildExistingAttrs(context.existingFile);

		// Determine protocols for scoring comparison
		const existingProtocol: 'streaming' | undefined = context.existingFile.relativePath.endsWith(
			'.strm'
		)
			? 'streaming'
			: undefined;
		const candidateProtocol = release.protocol;

		// Prevent infinite upgrade loop: .strm files already represent the best
		// streaming quality available via the Cinephage Library. Reject upgrades
		// from .strm to another streaming release (same content source).
		const existingIsStrm = context.existingFile.relativePath.endsWith('.strm');
		if (existingIsStrm && release.protocol === 'streaming') {
			return reject(RejectionReason.QUALITY_NOT_BETTER);
		}

		// Streamer profile: any non-.strm file is automatically replaced by streaming.
		// The streaming format is the target - no score comparison needed.
		if (!existingIsStrm && release.protocol === 'streaming' && context.profile.id === 'streamer') {
			return accept();
		}

		// Compare using scorer
		const comparison = isUpgrade(existingFileName, release.title, fullProfile as ScoringProfile, {
			minimumImprovement: context.profile.minScoreIncrement || 0,
			allowSidegrade: false,
			existingAttrs,
			candidateSizeBytes: release.size,
			existingProtocol,
			candidateProtocol
		});

		const audioDecision = await audioUpgradeDecision(
			'movie',
			context.movie.id,
			context.existingFile,
			release.title,
			comparison,
			fullProfile.preventDowngrades === true
		);
		if (audioDecision.kind === 'accept') return accept();
		if (audioDecision.kind === 'reject') return reject(audioDecision.reason);

		if (!comparison.isUpgrade) {
			// Determine specific reason
			if (context.profile.preventDowngrades) {
				// Check if score improved but resolution downgraded
				if (comparison.improvement > 0) {
					return reject(RejectionReason.RESOLUTION_DOWNGRADE);
				}
			}
			if (comparison.improvement <= 0) {
				return reject(RejectionReason.QUALITY_NOT_BETTER);
			} else if (comparison.improvement < (context.profile.minScoreIncrement || 0)) {
				return reject(RejectionReason.IMPROVEMENT_TOO_SMALL);
			}
			return reject(RejectionReason.QUALITY_NOT_BETTER);
		}

		return accept();
	}
}

/**
 * Check if a release is an upgrade for an episode
 */
export class EpisodeUpgradeableSpecification implements IMonitoringSpecification<EpisodeContext> {
	async isSatisfied(
		context: EpisodeContext,
		release?: ReleaseCandidate
	): Promise<SpecificationResult> {
		// Must have existing file to upgrade
		if (!context.existingFile) {
			return reject('no_existing_file');
		}

		// Must have release candidate
		if (!release) {
			return reject('no_release_candidate');
		}

		// Must have profile
		if (!context.profile) {
			return reject(RejectionReason.NO_PROFILE);
		}

		// Check if upgrades are allowed
		if (!context.profile.upgradesAllowed) {
			return reject(RejectionReason.UPGRADES_NOT_ALLOWED);
		}

		// Get the full profile with format scores
		const fullProfile = await qualityFilter.getProfile(context.profile.id);
		if (!fullProfile) {
			return reject(RejectionReason.NO_PROFILE);
		}

		// Extract existing file name for scoring
		const existingFileName = context.existingFile.sceneName || context.existingFile.relativePath;

		// Build existing attributes from stored quality data if available
		const existingAttrs = buildExistingAttrs(context.existingFile);

		// Determine protocols for scoring comparison
		const existingProtocol: 'streaming' | undefined = context.existingFile.relativePath.endsWith(
			'.strm'
		)
			? 'streaming'
			: undefined;
		const candidateProtocol = release.protocol;

		// Prevent infinite upgrade loop: .strm files already represent the best
		// streaming quality available via the Cinephage Library. Reject upgrades
		// from .strm to another streaming release (same content source).
		const existingIsStrmE = context.existingFile.relativePath.endsWith('.strm');
		if (existingIsStrmE && release.protocol === 'streaming') {
			return reject(RejectionReason.QUALITY_NOT_BETTER);
		}

		// Streamer profile: any non-.strm file is automatically replaced by streaming.
		// The streaming format is the target - no score comparison needed.
		if (!existingIsStrmE && release.protocol === 'streaming' && context.profile.id === 'streamer') {
			return accept();
		}

		// Compare using scorer
		const comparisonE = isUpgrade(existingFileName, release.title, fullProfile as ScoringProfile, {
			minimumImprovement: context.profile.minScoreIncrement || 0,
			allowSidegrade: false,
			existingAttrs,
			candidateSizeBytes: release.size,
			existingProtocol,
			candidateProtocol
		});

		const audioDecision = await audioUpgradeDecision(
			'series',
			context.series.id,
			context.existingFile,
			release.title,
			comparisonE,
			fullProfile.preventDowngrades === true
		);
		if (audioDecision.kind === 'accept') return accept();
		if (audioDecision.kind === 'reject') return reject(audioDecision.reason);

		if (!comparisonE.isUpgrade) {
			// Determine specific reason
			if (context.profile.preventDowngrades) {
				// Check if score improved but resolution downgraded
				if (comparisonE.improvement > 0) {
					return reject(RejectionReason.RESOLUTION_DOWNGRADE);
				}
			}
			if (comparisonE.improvement <= 0) {
				return reject(RejectionReason.QUALITY_NOT_BETTER);
			} else if (comparisonE.improvement < (context.profile.minScoreIncrement || 0)) {
				return reject(RejectionReason.IMPROVEMENT_TOO_SMALL);
			}
			return reject(RejectionReason.QUALITY_NOT_BETTER);
		}

		return accept();
	}
}

/**
 * Convenience function to check if a release is an upgrade for a movie
 */
export async function isMovieUpgrade(
	context: MovieContext,
	release: ReleaseCandidate
): Promise<boolean> {
	const spec = new MovieUpgradeableSpecification();
	const result = await spec.isSatisfied(context, release);
	return result.accepted;
}

/**
 * Convenience function to check if a release is an upgrade for an episode
 */
export async function isEpisodeUpgrade(
	context: EpisodeContext,
	release: ReleaseCandidate
): Promise<boolean> {
	const spec = new EpisodeUpgradeableSpecification();
	const result = await spec.isSatisfied(context, release);
	return result.accepted;
}
