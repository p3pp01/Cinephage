import type { ReleaseAttributes } from './types.js';
import { parseRelease } from './scorer.js';
import type { HdrFormat } from '../indexers/parser/types.js';
import { isHdrFormat, sortHdrFormats } from '../indexers/parser/types.js';
import { normalizeLanguageCode } from '#lib/shared/languages.js';

export interface StoredQuality {
	resolution?: string;
	source?: string;
	codec?: string;
	/** Best HDR format, retained for rows written before `hdrFormats`. */
	hdr?: string;
	/** Every detected HDR format, best-first. */
	hdrFormats?: string[];
}

export interface ExistingFileRecord {
	sceneName?: string | null;
	relativePath: string;
	quality?: StoredQuality | null;
	releaseGroup?: string | null;
	/** What ffprobe found in the file; its audio languages beat the file name. */
	mediaInfo?: { audioLanguages?: Array<string | null | undefined> | null } | null;
}

/**
 * The audio languages ffprobe found, canonical and deduplicated, without
 * untagged (`und`) tracks. Empty when the file was never probed.
 */
export function probedAudioLanguages(existingFile: ExistingFileRecord): string[] {
	const tags = existingFile.mediaInfo?.audioLanguages ?? [];
	const languages: string[] = [];
	for (const tag of tags) {
		if (typeof tag !== 'string') continue;
		const trimmed = tag.trim();
		if (trimmed === '' || trimmed.toLowerCase() === 'und') continue;
		const code = normalizeLanguageCode(trimmed);
		if (!languages.includes(code)) languages.push(code);
	}
	return languages;
}

/**
 * Languages to score an existing file with: the probed audio when there is
 * any, the file name's tags otherwise. A file named "ITA" whose only track is
 * English must not keep an Italian-audio bonus, and an untagged file with an
 * Italian track must not look like an upgrade target for every "ITA" release.
 */
function existingFileLanguages(parsed: string[], probed: string[]): string[] {
	if (probed.length === 0) return parsed;
	// The probe replaces the name's real languages and its "multi" claim.
	const languages = [...probed];
	// Two real audio languages make the file multi-language whatever its name says.
	if (probed.length > 1) languages.push('multi');
	// The probe cannot tell which track is the original, so keep the name's marker.
	if (parsed.includes('orig')) languages.push('orig');
	return languages;
}

export function buildExistingAttrs(
	existingFile: ExistingFileRecord
): ReleaseAttributes | undefined {
	const quality = existingFile.quality;
	const sceneName = existingFile.sceneName || existingFile.relativePath;

	const UNKNOWN_VALUES = new Set(['unknown', 'undefined', '']);

	const hasStoredQuality =
		quality &&
		((quality.resolution && !UNKNOWN_VALUES.has(quality.resolution)) ||
			(quality.source && !UNKNOWN_VALUES.has(quality.source)) ||
			(quality.codec && !UNKNOWN_VALUES.has(quality.codec)) ||
			(quality.hdrFormats && quality.hdrFormats.length > 0) ||
			(quality.hdr && !UNKNOWN_VALUES.has(quality.hdr)));

	const probed = probedAudioLanguages(existingFile);

	if (!hasStoredQuality && probed.length === 0) {
		return undefined;
	}

	const attrs = parseRelease(sceneName);
	attrs.languages = existingFileLanguages(attrs.languages, probed);

	if (existingFile.releaseGroup && existingFile.releaseGroup !== 'Streaming') {
		attrs.releaseGroup = existingFile.releaseGroup;
	}

	if (!quality) {
		return attrs;
	}

	if (quality.resolution && !UNKNOWN_VALUES.has(quality.resolution)) {
		attrs.resolution = quality.resolution as ReleaseAttributes['resolution'];
	}
	if (quality.source && !UNKNOWN_VALUES.has(quality.source)) {
		attrs.source = quality.source as ReleaseAttributes['source'];
	}
	if (quality.codec && !UNKNOWN_VALUES.has(quality.codec)) {
		attrs.codec = quality.codec as ReleaseAttributes['codec'];
	}

	// Prefer the stored set. Rows written before hdrFormats existed only carry
	// the scalar, which is still better evidence than re-parsing a filename.
	const storedFormats = [
		...(quality.hdrFormats ?? []),
		...(quality.hdr ? [quality.hdr] : [])
	].filter((format): format is HdrFormat => isHdrFormat(format));
	const hdrFormats = storedFormats.length > 0 ? sortHdrFormats(storedFormats) : attrs.hdrFormats;

	if (hdrFormats.length > 0) {
		attrs.hdrFormats = hdrFormats;
		attrs.hdr = hdrFormats[0];
	}

	return attrs;
}
