import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PackEpisode } from './pack-contents.js';

let seriesType: string | null = 'anime';
let libraryEpisodes: PackEpisode[] = [];
let failLoad = false;

vi.mock('#lib/logging/index.js', () => {
	const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
	return { logger, createChildLogger: () => logger };
});

vi.mock('#lib/server/db/index.js', async () => {
	const schema = await import('#lib/server/db/schema.js');
	return {
		db: {
			select: () => ({
				from: (table: unknown) => ({
					where: () => {
						if (failLoad) throw new Error('no such table: episodes');
						const rows = table === schema.series ? [{ seriesType }] : libraryEpisodes;
						return Object.assign(Promise.resolve(rows), {
							limit: async () => rows
						});
					}
				})
			})
		}
	};
});

const { checkPackContentsForGrab } = await import('./pack-contents-gate.js');

const MB = 1024 * 1024;

function season(seasonNumber: number, count: number, titles: Record<number, string> = {}) {
	return Array.from({ length: count }, (_, i) => ({
		id: `s${seasonNumber}e${i + 1}`,
		seasonNumber,
		episodeNumber: i + 1,
		absoluteEpisodeNumber: null,
		title: titles[i + 1] ?? `Caso numero ${seasonNumber}-${i + 1}`
	}));
}

describe('checkPackContentsForGrab', () => {
	beforeEach(() => {
		seriesType = 'anime';
		failLoad = false;
		libraryEpisodes = [
			...[28, 26, 28, 24].flatMap((count, i) => season(i + 1, count)),
			...season(5, 28, { 22: 'Rapina in banca' }),
			...season(6, 28, { 1: "Il caso dell'arma del delitto mancante" })
		];
	});

	it('refuses a pack whose files hold other episodes', async () => {
		const check = await checkPackContentsForGrab({
			releaseTitle: 'Detective Conan S01e131 144',
			seriesId: 'conan',
			targetEpisodeIds: ['s6e1'],
			files: [{ path: 'Detective Conan 131-144/135 - Rapina in banca.mkv', length: 330 * MB }]
		});

		expect(check.allowed).toBe(false);
		if (check.allowed) return;
		expect(check.reason).toBe('Pack holds S05E22, not the wanted S06E01');
	});

	it('takes a season-1 numbered pack when its files confirm the episode', async () => {
		const check = await checkPackContentsForGrab({
			releaseTitle: 'Detective Conan S01e131 144',
			seriesId: 'conan',
			targetEpisodeIds: ['s6e1'],
			files: [
				{
					path: "Detective Conan 131-144/135 - Il caso dell'arma del delitto mancante.mkv",
					length: 330 * MB
				}
			]
		});

		expect(check.allowed).toBe(true);
	});

	it('refuses a season-1 numbered release it cannot look inside', async () => {
		const check = await checkPackContentsForGrab({
			releaseTitle: 'Detective Conan S01e131 144',
			seriesId: 'conan',
			targetEpisodeIds: ['s6e1'],
			files: null
		});

		expect(check).toMatchObject({
			allowed: false,
			reason:
				'Release numbers its episodes as season 1 and no file list is available to confirm S06E01'
		});
	});

	it('refuses a season-1 numbered pack whose files say nothing', async () => {
		const check = await checkPackContentsForGrab({
			releaseTitle: 'Detective Conan S01e131 144',
			seriesId: 'conan',
			targetEpisodeIds: ['s6e1'],
			files: [{ path: 'Detective Conan 131-144/a1b2c3.mkv', length: 330 * MB }]
		});

		expect(check.allowed).toBe(false);
	});

	it('leaves a release named for the episode alone when it cannot look inside', async () => {
		const check = await checkPackContentsForGrab({
			releaseTitle: 'Detective Conan S06E01 1080p WEB',
			seriesId: 'conan',
			targetEpisodeIds: ['s6e1'],
			files: null
		});

		expect(check.allowed).toBe(true);
	});

	it('leaves files it cannot read to the import', async () => {
		seriesType = 'standard';
		const check = await checkPackContentsForGrab({
			releaseTitle: 'Detective Conan S06E01 1080p WEB',
			seriesId: 'conan',
			targetEpisodeIds: ['s6e1'],
			files: [{ path: 'a1b2c3d4e5.mkv', length: 900 * MB }]
		});

		expect(check.allowed).toBe(true);
	});

	it('does not block grabs when the library cannot be read', async () => {
		failLoad = true;
		const check = await checkPackContentsForGrab({
			releaseTitle: 'Detective Conan S01e131 144',
			seriesId: 'conan',
			targetEpisodeIds: ['s6e1'],
			files: null
		});

		expect(check.allowed).toBe(true);
	});
});
