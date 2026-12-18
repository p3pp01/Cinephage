import { describe, expect, it } from 'vitest';
import { getMediaParseStem } from './media-utils';
import {
	extractSeasonFromPath,
	matchEpisodesByIdentifier,
	matchEpisodesByIdentifiers,
	matchEpisodesForIdentifiers,
	releaseNamesCountedAbsoluteEpisode,
	resolveEpisodeIdentifierWithFallback,
	resolveTvEpisodeIdentifier,
	resolveTvEpisodeIdentifiers
} from './tv-episode-resolver';

describe('tv-episode-resolver', () => {
	it('extracts season numbers from season folder paths', () => {
		expect(extractSeasonFromPath('/media/Series/Show/Season 01/Show - 018.mkv')).toBe(1);
		expect(extractSeasonFromPath('/media/Series/Show/S2/Show - 018.mkv')).toBe(2);
	});

	it('normalizes compound streaming file extensions before parsing', () => {
		expect(getMediaParseStem('/media/Series/Show/Season 01/Show - 003.mkv.strm')).toBe(
			'Show - 003'
		);
	});

	it('maps trailing episode numbers within a season folder to standard numbering', () => {
		const result = resolveTvEpisodeIdentifier({
			filePath: '/media/Series/Aggressive Retsuko/Season 01/[Horse] Aggressive Retsuko - 018.mkv',
			seriesType: 'standard'
		});

		expect(result).toEqual({
			numbering: 'standard',
			seasonNumber: 1,
			episodeNumbers: [18]
		});
	});

	it('keeps trailing episode numbers as absolute numbering for anime series', () => {
		const result = resolveTvEpisodeIdentifier({
			filePath: '/media/Anime/Show/Season 01/[SubsPlease] Example Show - 018.mkv',
			seriesType: 'anime'
		});

		expect(result).toEqual({
			numbering: 'absolute',
			absoluteEpisode: 18
		});
	});

	it('reads the episode of a file whose name also carries pack wording', () => {
		expect(
			resolveTvEpisodeIdentifier({
				filePath: '/downloads/Show.Complete.Series/Show.Complete.Series.S03E04.1080p.mkv',
				seriesType: 'standard'
			})
		).toEqual({ numbering: 'standard', seasonNumber: 3, episodeNumbers: [4] });

		expect(
			resolveTvEpisodeIdentifier({
				filePath: '/downloads/Show.S01-S05/Show S01-S05 S02E07E08.mkv',
				seriesType: 'standard'
			})
		).toEqual({ numbering: 'standard', seasonNumber: 2, episodeNumbers: [7, 8] });
	});

	it('does not read a multi-season range title as its first episode', () => {
		expect(
			resolveTvEpisodeIdentifier({
				filePath: '/downloads/Show.S01E01-S08E99.1080p',
				seriesType: 'standard'
			})
		).toBeNull();
	});

	it('matches episodes by standard, daily, and absolute identifiers', () => {
		const episodes = [
			{
				seasonNumber: 1,
				episodeNumber: 18,
				absoluteEpisodeNumber: 18,
				airDate: '2016-04-02'
			},
			{
				seasonNumber: 1,
				episodeNumber: 19,
				absoluteEpisodeNumber: 19,
				airDate: '2016-04-09'
			}
		];

		expect(
			matchEpisodesByIdentifier(episodes, {
				numbering: 'standard',
				seasonNumber: 1,
				episodeNumbers: [18]
			})
		).toHaveLength(1);
		expect(
			matchEpisodesByIdentifier(episodes, {
				numbering: 'daily',
				airDate: '2016-04-09'
			})[0].episodeNumber
		).toBe(19);
		expect(
			matchEpisodesByIdentifier(episodes, {
				numbering: 'absolute',
				absoluteEpisode: 18
			})[0].episodeNumber
		).toBe(18);
	});

	it('maps absolute numbers onto the single regular season when absolute metadata is absent (Cosmos shape)', () => {
		// Live TMDB 1430: season 0 has 14 specials (incl. E99), season 1 has
		// E01-E13. "Episode 13 - <title>" parses as absolute 13.
		const episodes = [
			{ seasonNumber: 0, episodeNumber: 1, absoluteEpisodeNumber: null, airDate: '1989-04-18' },
			{ seasonNumber: 0, episodeNumber: 99, absoluteEpisodeNumber: null, airDate: null },
			...Array.from({ length: 13 }, (_, i) => ({
				seasonNumber: 1,
				episodeNumber: i + 1,
				absoluteEpisodeNumber: null,
				airDate: `1980-${String((i % 12) + 1).padStart(2, '0')}-01`
			}))
		];

		const matches = matchEpisodesByIdentifier(episodes, {
			numbering: 'absolute',
			absoluteEpisode: 13
		});

		expect(matches).toHaveLength(1);
		expect(matches[0].seasonNumber).toBe(1);
		expect(matches[0].episodeNumber).toBe(13);
	});

	it('reads a parenthesised SxxExx and keeps the absolute number as a fallback', () => {
		// 9volt names anime packs "Title - <absolute> (SxxEyy)"; the parenthesis
		// made the SxxEyy unreadable, so the file resolved to a bare absolute
		// number and the whole season-2 pack failed to match. Both claims are
		// real and the library may use either, so keep both, best first.
		const identifiers = resolveTvEpisodeIdentifiers({
			filePath:
				'/downloads/tv/[9volt] Sousou no Frieren - Season 2 (WEB 1080p HEVC EAC-3 Dual Audio)/[9volt] Sousou no Frieren - 29 (S02E01) (Dual Audio) (WEB 1080p HEVC EAC-3) [E15A4F27].mkv',
			seriesType: 'anime'
		});

		expect(identifiers).toEqual([
			{ numbering: 'standard', seasonNumber: 2, episodeNumbers: [1] },
			{ numbering: 'absolute', absoluteEpisode: 29 }
		]);
	});

	it('matches split-course and continuous-season libraries from the same file', () => {
		const identifiers = resolveTvEpisodeIdentifiers({
			filePath:
				'/downloads/tv/[9volt] Sousou no Frieren - Season 2 (WEB 1080p HEVC EAC-3 Dual Audio)/[9volt] Sousou no Frieren - 29 (S02E01) (Dual Audio) (WEB 1080p HEVC EAC-3) [E15A4F27].mkv',
			seriesType: 'anime'
		});
		// An episode-group (cour) library: season 1 has 28, season 2 has 10.
		const split = [
			...Array.from({ length: 28 }, (_, i) => ({
				seasonNumber: 1,
				episodeNumber: i + 1,
				absoluteEpisodeNumber: null
			})),
			...Array.from({ length: 10 }, (_, i) => ({
				seasonNumber: 2,
				episodeNumber: i + 1,
				absoluteEpisodeNumber: null
			}))
		];
		// Default TMDB ordering: one continuous 38-episode season.
		const continuous = Array.from({ length: 38 }, (_, i) => ({
			seasonNumber: 1,
			episodeNumber: i + 1,
			absoluteEpisodeNumber: null
		}));

		expect(matchEpisodesByIdentifiers(split, identifiers)).toEqual([
			expect.objectContaining({ seasonNumber: 2, episodeNumber: 1 })
		]);
		expect(matchEpisodesByIdentifiers(continuous, identifiers)).toEqual([
			expect.objectContaining({ seasonNumber: 1, episodeNumber: 29 })
		]);
	});

	it('does not invent a second claim for a single-numbering file', () => {
		expect(
			resolveTvEpisodeIdentifiers({
				filePath: '/media/Series/Show/Season 01/Show - S01E04 - Title.mkv',
				seriesType: 'standard'
			})
		).toEqual([{ numbering: 'standard', seasonNumber: 1, episodeNumbers: [4] }]);
	});

	it('reads OVA/Special markers as season 0, not as a show-wide absolute number', () => {
		// Release groups number extras in the same order the metadata provider
		// files them: FMA:B season 0 is OVA 1-4, so "…Brotherhood.OVA1…" is S00E01.
		expect(
			resolveTvEpisodeIdentifier({
				filePath:
					'/downloads/tv/[NRN]Fullmetal.Alchemist.Brotherhood.[BDRip.1080p.10Bit.X265].[Dual-Audio.AAC5.1]/OVA/[NRN]Fullmetal.Alchemist.Brotherhood.OVA1.[BDRip.1080p.10Bit.X265].[Dual-Audio.AAC5.1].mkv',
				seriesType: 'standard'
			})
		).toEqual({ numbering: 'standard', seasonNumber: 0, episodeNumbers: [1] });

		expect(
			resolveTvEpisodeIdentifier({ filePath: '/tv/Show OVA 2 1080p.mkv', seriesType: 'anime' })
		).toEqual({ numbering: 'standard', seasonNumber: 0, episodeNumbers: [2] });

		expect(resolveTvEpisodeIdentifier({ filePath: '/tv/Show Special 03 1080p.mkv' })).toEqual({
			numbering: 'standard',
			seasonNumber: 0,
			episodeNumbers: [3]
		});

		expect(resolveTvEpisodeIdentifier({ filePath: '/tv/[Grp] Show - SP4 [1080p].mkv' })).toEqual({
			numbering: 'standard',
			seasonNumber: 0,
			episodeNumbers: [4]
		});
	});

	it('does not read creditless clips or a bare "OVA" word as an episode', () => {
		expect(resolveTvEpisodeIdentifier({ filePath: '/tv/[Grp] Show NCOP1 [1080p].mkv' })).toBeNull();
		expect(resolveTvEpisodeIdentifier({ filePath: '/tv/Show.OVA.1080p.mkv' })).toBeNull();
	});

	it('matches an OVA only when the library has that special', () => {
		const specials = [
			{ seasonNumber: 0, episodeNumber: 1, absoluteEpisodeNumber: null },
			{ seasonNumber: 0, episodeNumber: 2, absoluteEpisodeNumber: null },
			{ seasonNumber: 1, episodeNumber: 1, absoluteEpisodeNumber: null }
		];
		const identifiers = resolveTvEpisodeIdentifiers({
			filePath: '/tv/Show OVA 3.mkv',
			seriesType: 'standard'
		});

		expect(matchEpisodesByIdentifiers(specials, identifiers)).toEqual([]);

		const withThird = [
			...specials,
			{ seasonNumber: 0, episodeNumber: 3, absoluteEpisodeNumber: null }
		];
		expect(matchEpisodesByIdentifiers(withThird, identifiers)).toEqual([
			expect.objectContaining({ seasonNumber: 0, episodeNumber: 3 })
		]);
	});

	it('does not map absolute numbers for series with multiple regular seasons', () => {
		const episodes = [
			{ seasonNumber: 0, episodeNumber: 1, absoluteEpisodeNumber: null, airDate: null },
			{ seasonNumber: 1, episodeNumber: 1, absoluteEpisodeNumber: null, airDate: '1997-04-01' },
			{ seasonNumber: 2, episodeNumber: 1, absoluteEpisodeNumber: null, airDate: '1998-04-01' }
		];

		expect(
			matchEpisodesByIdentifier(episodes, { numbering: 'absolute', absoluteEpisode: 30 })
		).toHaveLength(0);
	});

	it('walks the seasons in order for a show-wide absolute number, on title evidence', () => {
		// Frieren as the Cours group files it: 28 + 10. A season-pack file that
		// names only the show-wide number ("… - Episode 08 - Frieren the Slayer")
		// belongs to S01E08, and 29 belongs to S02E01.
		const episodes = [
			...Array.from({ length: 28 }, (_, i) => ({
				seasonNumber: 1,
				episodeNumber: i + 1,
				title: i + 1 === 8 ? 'Frieren the Slayer' : `Chapter ${i + 1}`
			})),
			...Array.from({ length: 10 }, (_, i) => ({
				seasonNumber: 2,
				episodeNumber: i + 1,
				title: i + 1 === 1 ? 'The Hero of the South' : `Chapter ${29 + i}`
			}))
		];
		const sevFile = [
			"Frieren - Beyond Journey's End - Episode 08 - Frieren the Slayer 1080p BDRip x265 FLAC 2.0 Kira [SEV]"
		];

		expect(
			matchEpisodesByIdentifier(episodes, { numbering: 'absolute', absoluteEpisode: 8 }, sevFile)
		).toEqual([expect.objectContaining({ seasonNumber: 1, episodeNumber: 8 })]);

		expect(
			matchEpisodesByIdentifier(episodes, { numbering: 'absolute', absoluteEpisode: 29 }, [
				'Sousou no Frieren - 29 - The Hero of the South [1080p]'
			])
		).toEqual([expect.objectContaining({ seasonNumber: 2, episodeNumber: 1 })]);
	});

	it('refuses the cumulative mapping without title evidence', () => {
		const episodes = [
			{ seasonNumber: 1, episodeNumber: 1, title: "The Journey's End" },
			{ seasonNumber: 2, episodeNumber: 1, title: 'A Real Hero' }
		];

		expect(
			matchEpisodesByIdentifier(episodes, { numbering: 'absolute', absoluteEpisode: 2 })
		).toEqual([]);
	});

	it('does not file a numbered extra over an episode just because the number lines up', () => {
		// The same pack ships "… Marumaru no Mahou - 02": show-wide number 2,
		// no episode title in the name. It has no episode row and must not take
		// S01E02's place.
		const episodes = [
			{ seasonNumber: 1, episodeNumber: 1, title: "The Journey's End" },
			{ seasonNumber: 1, episodeNumber: 2, title: "It Didn't Have to Be Magic…" },
			{ seasonNumber: 2, episodeNumber: 1, title: 'A Real Hero' }
		];

		expect(
			matchEpisodesByIdentifier(episodes, { numbering: 'absolute', absoluteEpisode: 2 }, [
				'Sousou no Frieren - Marumaru no Mahou - 02'
			])
		).toEqual([]);
	});

	it('requires a title long enough to be evidence before a cumulative match', () => {
		const episodes = [
			{ seasonNumber: 1, episodeNumber: 1, title: 'Dog' },
			{ seasonNumber: 2, episodeNumber: 1, title: 'Reunion' }
		];

		expect(
			matchEpisodesByIdentifier(episodes, { numbering: 'absolute', absoluteEpisode: 1 }, [
				'[Grp] Show Dog 1080p'
			])
		).toEqual([]);

		// A real one-word episode title still confirms.
		expect(
			matchEpisodesByIdentifier(episodes, { numbering: 'absolute', absoluteEpisode: 2 }, [
				'[Grp] Show Reunion 1080p'
			])
		).toEqual([expect.objectContaining({ seasonNumber: 2, episodeNumber: 1 })]);
	});

	describe('renumbered packs (Il Corsaro Blu, Detective Conan 131-144)', () => {
		// The library's Detective Conan (TMDB episode group): seasons of 28, 26,
		// 28, 24 and 28 episodes. The real titles around the pack, plus a second
		// "Rapina in banca" in season 3, as in the library.
		const realTitles: Record<string, string> = {
			'3x25': 'Rapina in banca',
			'5x18': "L'assassino misterioso (1)",
			'5x19': "L'assassino misterioso (2)",
			'5x22': 'Rapina in banca',
			'5x23': 'La nuova studentessa (1-4)',
			'5x24': 'Minaccia allo stadio (1)',
			'5x25': 'Minaccia allo stadio (2)',
			'5x26': 'Il caso degli appassionati di magia (1)',
			'5x27': 'Il caso degli appassionati di magia (2)',
			'5x28': 'Il caso degli appassionati di magia (3)',
			'6x1': "Il caso dell'arma del delitto mancante"
		};
		const conan = [28, 26, 28, 24, 28, 28].flatMap((count, index) =>
			Array.from({ length: count }, (_, ep) => {
				const seasonNumber = index + 1;
				const episodeNumber = ep + 1;
				return {
					id: `s${seasonNumber}e${episodeNumber}`,
					seasonNumber,
					episodeNumber,
					absoluteEpisodeNumber: null,
					title:
						realTitles[`${seasonNumber}x${episodeNumber}`] ??
						`Caso numero ${seasonNumber}-${episodeNumber}`
				};
			})
		);
		const queue = { title: 'Detective Conan S01e131 144', seasonNumber: 6 };

		function importAs(fileName: string) {
			const path = `/downloads/Detective Conan 131-144/${fileName}`;
			const resolved = resolveEpisodeIdentifierWithFallback(path, queue, 'anime');
			const stem = getMediaParseStem(path);
			const matched = resolved
				? matchEpisodesForIdentifiers(conan, queue, resolved.identifiers, {
						fileTitles: [stem, 'Detective Conan 131-144']
					})
				: null;
			return matched?.episodes.map((episode) => episode.id) ?? [];
		}

		it('reads the number a file name starts with', () => {
			expect(
				resolveEpisodeIdentifierWithFallback(
					'/downloads/Detective Conan 131-144/135 - Rapina in banca.mkv',
					queue,
					'anime'
				)?.identifiers
			).toEqual([{ numbering: 'absolute', absoluteEpisode: 135 }]);
		});

		it('files each episode by its title near the Italian number', () => {
			expect(importAs("131 - L' assassino misterioso - 1a Parte.mkv")).toEqual(['s5e18']);
			expect(importAs("132 - L' assassino misterioso - 2a Parte.mkv")).toEqual(['s5e19']);
			// Library position 128; the season-3 namesake is too far away.
			expect(importAs('135 - Rapina in banca.mkv')).toEqual(['s5e22']);
			expect(importAs('136-137-138-139 - La nuova studentessa.mkv')).toEqual(['s5e23']);
			expect(importAs('141 - Minaccia allo stadio - 2a Parte.mkv')).toEqual(['s5e25']);
			expect(importAs('144 - Il caso degli appassionati di magia - 3a Parte.mkv')).toEqual([
				's5e28'
			]);
		});

		it('never files a renumbered episode at its number when the title disagrees', () => {
			// Position 135 is S06E01, "Il caso dell'arma del delitto mancante".
			expect(importAs('135 - Rapina in banca.mkv')).not.toContain('s6e1');
			expect(importAs('135 - Un caso che la libreria non conosce.mkv')).toEqual([]);
		});

		it('still files a part named as the library writes it', () => {
			expect(importAs('Detective Conan - 129 - Minaccia allo stadio (1).mkv')).toEqual(['s5e24']);
		});
	});
});

describe('releaseNamesCountedAbsoluteEpisode', () => {
	it('refuses an absolute-only release with no episode title', () => {
		expect(
			releaseNamesCountedAbsoluteEpisode(
				148,
				148,
				['Detective Conan - 148 [WAVE][E3CD4D91].mkv'],
				'Fermate quel tram!'
			)
		).toBe(false);
	});

	it('takes a release that names the episode near its counted position', () => {
		expect(
			releaseNamesCountedAbsoluteEpisode(
				135,
				128,
				['Detective Conan - 135 - Rapina in banca [1080p].mkv'],
				'Rapina in banca'
			)
		).toBe(true);
	});

	it('refuses a titled release too far from the counted position', () => {
		expect(
			releaseNamesCountedAbsoluteEpisode(
				626,
				160,
				['Detective Conan - 626 - La leggenda del tempio (2).mkv'],
				'La leggenda del tempio (2)'
			)
		).toBe(false);
	});

	it('refuses a release when the library has no title', () => {
		expect(
			releaseNamesCountedAbsoluteEpisode(148, 148, ['Detective Conan - 148 - Something'], undefined)
		).toBe(false);
	});
});
