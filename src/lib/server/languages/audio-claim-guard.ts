/**
 * After import: a release whose title claims the audio-upgrade target, but
 * whose probed audio is still below it, lied about its language. Blocklist it
 * so the next upgrade search does not grab it again; the file stays below the
 * target and upgrade-searchable, and the replaced file is in the recycle bin
 * when that is on.
 */

import { blocklistService } from '#lib/server/blocklist/BlocklistService.js';
import { extractAudioLanguages } from '#lib/server/indexers/parser/patterns/language.js';
import { logger } from '#lib/logging/index.js';
import { probedAudioLanguages } from '#lib/server/scoring/utils.js';
import { resolveAudioPreferenceForItem } from './audio-preference-resolver.js';
import type { EffectiveAudioPreference } from './audio-preference.js';
import { fileNeedsAudioUpgrade, releaseReachesAudioTarget } from './audio-upgrade.js';

/** Whether the title claims the target while the probed audio stays below it. */
export function audioClaimContradicted(
	preference: EffectiveAudioPreference,
	releaseTitle: string,
	probedAudioLanguages: readonly string[]
): boolean {
	if (!preference.upgradeTarget) return false;
	const claimed = extractAudioLanguages(releaseTitle).languages;
	return (
		releaseReachesAudioTarget(preference, claimed) &&
		fileNeedsAudioUpgrade(preference, probedAudioLanguages)
	);
}

export interface ImportedRelease {
	title: string;
	infoHash?: string | null;
	indexerId?: string | null;
	size?: number | null;
	protocol?: string | null;
	movieId?: string | null;
	seriesId?: string | null;
	episodeIds?: string[] | null;
}

/**
 * Blocklist the imported release when its audio claim is contradicted by the
 * probe. Never throws: a failure here must not fail the import.
 * Returns whether the release was blocklisted.
 */
export async function blocklistContradictedAudioClaim(
	release: ImportedRelease,
	mediaInfo: { audioLanguages?: Array<string | null | undefined> | null } | null | undefined
): Promise<boolean> {
	try {
		const probed = probedAudioLanguages({ relativePath: '', mediaInfo });
		if (probed.length === 0) return false;
		const preference = release.movieId
			? await resolveAudioPreferenceForItem('movie', release.movieId)
			: release.seriesId
				? await resolveAudioPreferenceForItem('series', release.seriesId)
				: null;
		if (!preference || !audioClaimContradicted(preference, release.title, probed)) return false;

		blocklistService.addToBlocklist(
			{
				title: release.title,
				infoHash: release.infoHash ?? undefined,
				indexerId: release.indexerId ?? undefined,
				size: release.size ?? undefined,
				protocol: release.protocol ?? undefined
			},
			{
				movieId: release.movieId ?? undefined,
				seriesId: release.seriesId ?? undefined,
				episodeIds: release.episodeIds ?? undefined,
				reason: 'bad_release',
				message: `Audio language differs from the release title: wanted ${preference.upgradeTarget}, found ${probed.join(', ')}`
			}
		);
		logger.warn(
			{ title: release.title, target: preference.upgradeTarget, probed },
			'Blocklisted release: probed audio contradicts the language in its title'
		);
		return true;
	} catch (error) {
		logger.warn(
			{ title: release.title, error: error instanceof Error ? error.message : String(error) },
			'Failed to check the imported audio against the release title'
		);
		return false;
	}
}
