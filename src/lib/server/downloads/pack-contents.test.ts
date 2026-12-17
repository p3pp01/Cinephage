import { describe, expect, it } from 'vitest';
import { describeEpisodes, judgePackContents, type PackEpisode } from './pack-contents.js';

// The library's Detective Conan (TMDB episode group): seasons of 28, 26, 28,
// 24, 28 and 28 episodes, with the real titles around Il Corsaro Blu's
// "Detective Conan S01e131 144" pack.
const realTitles: Record<string, string> = {
	'5x18': "L'assassino misterioso (1)",
	'5x19': "L'assassino misterioso (2)",
	'5x20': 'Delitto dietro le quinte (1)',
	'5x21': 'Delitto dietro le quinte (2)',
	'5x22': 'Rapina in banca',
	'5x23': 'La nuova studentessa (1-4)',
	'5x24': 'Minaccia allo stadio (1)',
	'5x25': 'Minaccia allo stadio (2)',
	'5x26': 'Il caso degli appassionati di magia (1)',
	'5x27': 'Il caso degli appassionati di magia (2)',
	'5x28': 'Il caso degli appassionati di magia (3)',
	'6x1': "Il caso dell'arma del delitto mancante"
};
const conan: PackEpisode[] = [28, 26, 28, 24, 28, 28].flatMap((count, index) =>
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

// The pack's real file list, as its .torrent carries it.
const MB = 1024 * 1024;
const corsaroPack = [
	"131 - L' assassino misterioso - 1a Parte.mkv",
	"132 - L' assassino misterioso - 2a Parte.mkv",
	'133 - Delitto dietro le quinte - 1a Parte.mkv',
	'134 - Delitto dietro le quinte - 2a Parte.mkv',
	'135 - Rapina in banca.mkv',
	'136-137-138-139 - La nuova studentessa.mkv',
	'140 - Minaccia allo stadio - 1a Parte.mkv',
	'141 - Minaccia allo stadio - 2a Parte.mkv',
	'142 - Il caso degli appassionati di magia - 1a Parte.mkv',
	'143 - Il caso degli appassionati di magia - 2a Parte.mkv',
	'144 - Il caso degli appassionati di magia - 3a Parte.mkv'
].map((name) => ({ path: `Detective Conan 131-144/${name}`, length: 330 * MB }));

describe('judgePackContents', () => {
	it('sees that the Italian 131-144 pack lacks S06E01', () => {
		const contents = judgePackContents({
			files: corsaroPack,
			episodes: conan,
			targetEpisodeIds: ['s6e1'],
			seriesType: 'anime'
		});

		expect(contents.verdict).toBe('lacks');
		if (contents.verdict !== 'lacks') return;
		expect(contents.heldEpisodes.map((episode) => episode.id)).toEqual(
			Array.from({ length: 11 }, (_, i) => `s5e${18 + i}`)
		);
		expect(describeEpisodes(contents.heldEpisodes)).toBe('S05E18-S05E28');
	});

	it('sees that the same pack holds an episode it does carry', () => {
		const contents = judgePackContents({
			files: corsaroPack,
			episodes: conan,
			targetEpisodeIds: ['s5e22'],
			seriesType: 'anime'
		});

		expect(contents).toEqual({ verdict: 'holds', heldEpisodeIds: ['s5e22'] });
	});

	it('reads a conventionally named pack', () => {
		const contents = judgePackContents({
			files: [
				{ path: 'Detective.Conan.S06.1080p/Detective.Conan.S06E01.1080p.mkv', length: 900 * MB },
				{ path: 'Detective.Conan.S06.1080p/Detective.Conan.S06E02.1080p.mkv', length: 900 * MB }
			],
			episodes: conan,
			targetEpisodeIds: ['s6e1'],
			seriesType: 'standard'
		});

		expect(contents).toEqual({ verdict: 'holds', heldEpisodeIds: ['s6e1'] });
	});

	it('does not condemn a pack whose files it cannot read', () => {
		const contents = judgePackContents({
			files: [
				{ path: 'Pack/Detective.Conan.S05E22.mkv', length: 330 * MB },
				{ path: 'Pack/a1b2c3d4.mkv', length: 330 * MB }
			],
			episodes: conan,
			targetEpisodeIds: ['s6e1'],
			seriesType: 'standard'
		});

		expect(contents).toEqual({ verdict: 'unknown', unresolvedFiles: ['a1b2c3d4.mkv'] });
	});

	it('ignores samples, extras and non-video files', () => {
		const contents = judgePackContents({
			files: [
				{ path: 'Pack/Detective.Conan.S05E22.mkv', length: 330 * MB },
				{ path: 'Pack/Sample/whatever.mkv', length: 20 * MB },
				{ path: 'Pack/Detective.Conan.S05E22.sample.mkv', length: 20 * MB },
				{ path: 'Pack/Extras/Making of.mkv', length: 200 * MB },
				{ path: 'Pack/info.nfo', length: 1000 }
			],
			episodes: conan,
			targetEpisodeIds: ['s6e1'],
			seriesType: 'standard'
		});

		expect(contents.verdict).toBe('lacks');
	});

	it('reads a single-file torrent by its own name', () => {
		const contents = judgePackContents({
			files: [{ path: 'Detective.Conan.S06E01.1080p.mkv', length: 900 * MB }],
			episodes: conan,
			targetEpisodeIds: ['s6e1'],
			seriesType: 'standard'
		});

		expect(contents.verdict).toBe('holds');
	});
});
