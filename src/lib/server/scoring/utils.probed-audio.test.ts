import { describe, expect, it } from 'vitest';
import { buildExistingAttrs, probedAudioLanguages } from './utils.js';
import { evaluateCondition } from './matcher.js';
import type { FormatCondition } from './types.js';

/**
 * LANG-07: upgrade decisions score the file already on disk. Its audio
 * languages come from ffprobe (ISO 639-2 tags such as "ita", "jpn"), not
 * from re-reading its name.
 */
const italianAudio = {
	name: 'Italian audio',
	type: 'language',
	language: 'it',
	required: true,
	negate: false
} as FormatCondition;

describe('probedAudioLanguages', () => {
	it('canonicalizes, dedupes and drops untagged tracks', () => {
		expect(
			probedAudioLanguages({
				relativePath: 'x.mkv',
				mediaInfo: { audioLanguages: ['ita', 'ita', 'jpn', 'und', '', null] }
			})
		).toEqual(['it', 'ja']);
	});

	it('maps bibliographic codes', () => {
		expect(
			probedAudioLanguages({ relativePath: 'x.mkv', mediaInfo: { audioLanguages: ['ger', 'fre'] } })
		).toEqual(['de', 'fr']);
	});

	it('is empty for a file never probed', () => {
		expect(probedAudioLanguages({ relativePath: 'x.mkv' })).toEqual([]);
		expect(probedAudioLanguages({ relativePath: 'x.mkv', mediaInfo: null })).toEqual([]);
	});
});

describe('buildExistingAttrs - audio languages', () => {
	const quality = { resolution: '1080p', source: 'webdl' };

	it('gives an untagged file with an Italian track its Italian audio', () => {
		const attrs = buildExistingAttrs({
			relativePath: 'Movie (2024)/Movie (2024) WEBDL-1080p.mkv',
			quality,
			mediaInfo: { audioLanguages: ['ita'] }
		});

		expect(attrs?.languages).toEqual(['it']);
		expect(evaluateCondition(italianAudio, attrs!).matches).toBe(true);
	});

	it('takes the Italian bonus away from a file named ITA with only English audio', () => {
		const attrs = buildExistingAttrs({
			relativePath: 'Movie.2024.1080p.WEB-DL.ITA.x264-GRP.mkv',
			quality,
			mediaInfo: { audioLanguages: ['eng'] }
		});

		expect(attrs?.languages).toEqual(['en']);
		expect(evaluateCondition(italianAudio, attrs!).matches).toBe(false);
	});

	it('marks a file with two audio languages as multi, and drops a false multi claim', () => {
		const dual = buildExistingAttrs({
			relativePath: 'Show.S01E01.1080p.WEB-DL.mkv',
			quality,
			mediaInfo: { audioLanguages: ['ita', 'jpn'] }
		});
		const single = buildExistingAttrs({
			relativePath: 'Show.S01E01.MULTi.1080p.WEB-DL.mkv',
			quality,
			mediaInfo: { audioLanguages: ['jpn', 'jpn'] }
		});

		expect(dual?.languages).toEqual(['it', 'ja', 'multi']);
		expect(single?.languages).toEqual(['ja']);
	});

	it('keeps the name tags of a file never probed', () => {
		const attrs = buildExistingAttrs({
			relativePath: 'Movie.2024.1080p.WEB-DL.MULTi.ITA.x264-GRP.mkv',
			quality
		});

		expect(attrs?.languages).toEqual(expect.arrayContaining(['multi', 'it']));
	});

	it('uses the probe even when no quality was stored', () => {
		const attrs = buildExistingAttrs({
			relativePath: 'Movie.2024.1080p.WEB-DL.x264-GRP.mkv',
			mediaInfo: { audioLanguages: ['ita'] }
		});

		expect(attrs?.languages).toEqual(['it']);
		expect(attrs?.resolution).toBe('1080p');
	});

	it('still returns nothing when there is neither stored quality nor a probe', () => {
		expect(buildExistingAttrs({ relativePath: 'Movie.2024.mkv' })).toBeUndefined();
	});
});
