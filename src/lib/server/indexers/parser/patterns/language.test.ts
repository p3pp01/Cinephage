import { describe, expect, it } from 'vitest';
import { extractAudioLanguages, extractLanguages, stripSubtitleClauses } from './language';

/**
 * Real titles, because the distinction only matters where releases actually
 * mix audio and subtitle groups: a RuTracker line like
 * `Dub + MVO + Sub Rus, Eng, Zho + Original Zho` carries Russian/Chinese audio
 * and an English subtitle, and the English tag used to count as audio.
 */
describe('stripSubtitleClauses', () => {
	it('drops a subtitle group but keeps the audio groups around it', () => {
		const title =
			'Bu feng zhui ying / The Shadow\u2019s Edge (Larry Yang) [2025, BDRip 1080p] Dub + MVO + VO + Sub Rus, Eng, Zho + Original Zho';
		expect(stripSubtitleClauses(title)).toBe(
			'Bu feng zhui ying / The Shadow\u2019s Edge (Larry Yang) [2025, BDRip 1080p] Dub + MVO + VO + Original Zho'
		);
	});

	it('drops an inline subtitle marker and what follows it', () => {
		expect(stripSubtitleClauses('Movie.2026.Sub.Eng.1080p')).toBe('Movie.2026');
	});

	it('leaves titles without a subtitle clause untouched', () => {
		const title = 'The Shadow\u2019s Edge 2025 iTA-CHi Bluray 2160p HEVC HDR x265-CYBER';
		expect(stripSubtitleClauses(title)).toBe(title);
	});

	it('does not treat a word merely starting with "sub" as a marker', () => {
		const title = 'The Substitute (1996) 1080p BluRay x264';
		expect(stripSubtitleClauses(title)).toBe(title);
	});
});

describe('extractAudioLanguages', () => {
	it('ignores subtitle-only language tags', () => {
		const title =
			'Bu feng zhui ying / The Shadow\u2019s Edge (Larry Yang) [2025, BDRip 1080p] Dub + MVO + VO + Sub Rus, Eng, Zho + Original Zho';
		expect(extractAudioLanguages(title).languages).not.toContain('en');
		expect(extractAudioLanguages(title).languages).toContain('orig');
	});

	it('sees subtitle tags while the raw extractor still reports them', () => {
		const title = 'Movie.2026.Sub.Eng.1080p.WEB-DL';
		expect(extractLanguages(title).languages).toContain('en');
		expect(extractAudioLanguages(title).languages).toEqual([]);
	});

	it('keeps audio language tags intact', () => {
		expect(extractAudioLanguages('Movie.2026.GERMAN.DL.1080p').languages).toContain('de');
		expect(extractAudioLanguages('Movie.2026.MULTi.1080p').languages).toContain('multi');
		expect(
			extractAudioLanguages('The Shadow\u2019s Edge 2025 iTA-CHi Bluray 2160p').languages
		).toEqual(['it', 'zh']);
	});
});

/**
 * Italian and French scene titles: a language tag next to a subtitle word
 * names the subtitles. Reading it as audio made "ENG SUB ITA" pass an
 * Italian-audio requirement and outrank real Italian dubs.
 */
describe('extractAudioLanguages - subtitle tags in Italian and French releases', () => {
	it.each([
		['Dune Part Two 2024 1080p WEB-DL ENG SUB ITA', ['en']],
		['Dune.Part.Two.2024.1080p.WEB-DL.ENG.SUB.ITA.x264-GRP', ['en']],
		['Shogun 2024 S01E01 1080p WEB-DL ENG Sub-Ita', ['en']],
		['Dune.2021.SUB.ITA.1080p.BluRay.x264', []],
		['One Piece 1100 Sub Ita 720p', []],
		['[SUB ITA] Frieren - 05 [1080p]', []],
		['(Sub Ita) Frieren - 05 [1080p]', []],
		['Frieren 05 [JAP SUB ITA][1080p]', ['ja']],
		['Frieren 05 [JAP ITA-SUB][1080p]', ['ja']],
		['Movie 2024 ENG-SUB 1080p', []],
		['Movie.2024.ENG_SUBS.1080p', []],
		['The.Bear.S03E01.ENG.Subbed.ITA.1080p', ['en']],
		['Amelie.2001.VOSTFR.1080p', []],
		['Amelie 2001 VOST ITA 1080p', []],
		['Parasite 2019 KOR Sottotitoli ITA 1080p', ['ko']],
		['Parasite.2019.KOR.Sottotitolato.ITA.1080p', ['ko']],
		['Movie.2024.ENG.SoftSub.ITA.1080p', ['en']],
		['Movie.2024.ENG.HardSub.ITA.1080p', ['en']],
		['Movie 2024 ENG HC SUB ITA 1080p', ['en']]
	])('%s', (title, expected) => {
		expect(extractAudioLanguages(title).languages.sort()).toEqual([...expected].sort());
	});

	it.each([
		['Oppenheimer 2023 iTA ENG 1080p BluRay x264', ['it', 'en']],
		['Oppenheimer.2023.1080p.ITA.ENG.AC3.Subs.x264', ['it', 'en']],
		['Oppenheimer.2023.iTALiAN.MD.1080p', ['it']],
		['Movie 2024 1080p WEB-DL [ITA ENG] [Sub ITA ENG]', ['it', 'en']],
		['Movie 2024 [ITA AC3 5.1 - ENG AC3 5.1 - SUB ITA ENG] 1080p', ['it', 'en']],
		['The Shadow\u2019s Edge 2025 iTA-CHi Bluray 2160p', ['it', 'zh']],
		['Movie.2024.Multi.Sub.1080p', ['multi']],
		['Movie.2024.MULTi-SUBS.1080p', ['multi']]
	])('keeps the audio tags of %s', (title, expected) => {
		expect(extractAudioLanguages(title).languages.sort()).toEqual([...expected].sort());
	});

	it('still reports the subtitle languages to the raw extractor', () => {
		expect(extractLanguages('Amelie.2001.VOSTFR.1080p').languages).toContain('fr');
		expect(extractLanguages('Dune 2024 ENG SUB ITA').languages).toContain('it');
	});

	it('does not take words that merely contain a subtitle word as markers', () => {
		for (const title of [
			'Subway (1985) 1080p BluRay x264',
			'The Substance 2024 iTA ENG 1080p',
			'Vostok 2024 ITA 1080p'
		]) {
			expect(stripSubtitleClauses(title)).toBe(title);
		}
	});
});
