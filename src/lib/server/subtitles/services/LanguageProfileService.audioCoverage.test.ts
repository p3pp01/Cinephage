/**
 * Subtitle requirements covered by the file's probed audio
 * (`SubtitleRequirement.satisfiedByAudio`): such a requirement counts as
 * satisfied, so it is neither missing nor searched, and cutoff/progress
 * treat it like a present subtitle. Only ffprobe languages count; unknown
 * audio never covers anything.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { createTestDb, destroyTestDb, type TestDatabase } from '../../../../test/db-helper';
import {
	episodeFiles,
	episodes,
	languageProfiles,
	movieFiles,
	movies,
	rootFolders,
	series
} from '#lib/server/db/schema.js';
import type { SubtitleRequirement } from '#lib/shared/language-profile.js';

const testDb: TestDatabase = createTestDb();

vi.mock('#lib/server/db/index.js', () => ({
	get db() {
		return testDb.db;
	},
	get sqlite() {
		return testDb.sqlite;
	},
	initializeDatabase: vi.fn().mockResolvedValue(undefined)
}));

const { LanguageProfileService, parseSubtitleRequirements } =
	await import('./LanguageProfileService');
const { LanguageSettingsService } = await import('./LanguageSettingsService');

const PROFILE_ID = 'b0000000-0000-4000-8000-000000000001';

const IT_UNLESS_IT_AUDIO: SubtitleRequirement = {
	tag: 'it',
	variant: 'regular',
	accessibility: 'any',
	satisfiedByAudio: ['it']
};
const EN: SubtitleRequirement = { tag: 'en', variant: 'regular', accessibility: 'any' };

async function seedDefaultProfile(
	subtitleRequirements: SubtitleRequirement[],
	cutoffRank: number | null = null
): Promise<void> {
	await testDb.db.insert(languageProfiles).values({
		id: PROFILE_ID,
		name: 'Italian',
		audio: { preferOriginal: false, languages: ['it'], mode: 'prefer', requireAll: false },
		subtitles: subtitleRequirements,
		cutoffRank,
		minimumScore: 70,
		upgradesAllowed: true
	});
	await LanguageSettingsService.getInstance().update({ defaultProfileId: PROFILE_ID });
}

async function seedMovie(id: string, audioLanguages: string[] | null): Promise<string> {
	await testDb.db
		.insert(rootFolders)
		.values({ id: `rf-${id}`, name: 'Movies', path: `/media/${id}`, mediaType: 'movie' })
		.run();
	await testDb.db
		.insert(movies)
		.values({ id, tmdbId: id.length * 1000, title: id, path: id, rootFolderId: `rf-${id}` })
		.run();
	await testDb.db.insert(movieFiles).values({
		id: `mf-${id}`,
		movieId: id,
		relativePath: `${id}.mkv`,
		mediaInfo: audioLanguages === null ? null : { audioLanguages }
	});
	return id;
}

async function seedSeries(id: string): Promise<string> {
	await testDb.db
		.insert(rootFolders)
		.values({ id: `rf-${id}`, name: 'TV', path: `/media/${id}`, mediaType: 'tv' })
		.run();
	await testDb.db
		.insert(series)
		.values({ id, tmdbId: 7000, title: id, path: id, rootFolderId: `rf-${id}` })
		.run();
	return id;
}

async function seedEpisode(
	id: string,
	seriesId: string,
	episodeNumber: number,
	override: SubtitleRequirement[] | null = null
): Promise<void> {
	await testDb.db
		.insert(episodes)
		.values({
			id,
			seriesId,
			tmdbId: 8000 + episodeNumber,
			seasonNumber: 1,
			episodeNumber,
			title: `E${episodeNumber}`,
			hasFile: true,
			subtitleRequirementsOverride: override
		})
		.run();
}

async function seedEpisodeFile(
	id: string,
	seriesId: string,
	episodeIds: string[],
	audioLanguages: string[] | null
): Promise<void> {
	await testDb.db.insert(episodeFiles).values({
		id,
		seriesId,
		seasonNumber: 1,
		relativePath: `Season 1/${id}.mkv`,
		episodeIds,
		mediaInfo: audioLanguages === null ? null : { audioLanguages }
	});
}

describe('LanguageProfileService - subtitle requirements covered by audio', () => {
	const service = () => LanguageProfileService.getInstance();

	beforeEach(() => {
		for (const table of [
			'language_settings',
			'language_profiles',
			'subtitles',
			'movie_files',
			'movies',
			'episode_files',
			'episodes',
			'series',
			'root_folders'
		]) {
			testDb.sqlite.prepare(`DELETE FROM ${table}`).run();
		}
	});

	afterAll(() => {
		destroyTestDb(testDb);
	});

	describe('movies', () => {
		it('treats the requirement as met when the probed audio has the language', async () => {
			await seedDefaultProfile([IT_UNLESS_IT_AUDIO]);
			const movieId = await seedMovie('dubbed', ['ita', 'jpn']);

			const status = await service().getMovieSubtitleStatus(movieId);

			expect(status.satisfied).toBe(true);
			expect(status.missing).toEqual([]);
		});

		it('still requires the subtitles when the audio is another language', async () => {
			await seedDefaultProfile([IT_UNLESS_IT_AUDIO]);
			const movieId = await seedMovie('original', ['jpn']);

			const status = await service().getMovieSubtitleStatus(movieId);

			expect(status.satisfied).toBe(false);
			expect(status.missing.map((r) => r.tag)).toEqual(['it']);
		});

		it('still requires the subtitles when the file was never probed or is only und', async () => {
			await seedDefaultProfile([IT_UNLESS_IT_AUDIO]);
			const unprobed = await seedMovie('unprobed', null);
			const undOnly = await seedMovie('undonly', ['und']);

			expect((await service().getMovieSubtitleStatus(unprobed)).missing).toHaveLength(1);
			expect((await service().getMovieSubtitleStatus(undOnly)).missing).toHaveLength(1);
		});

		it('ignores the audio for requirements without satisfiedByAudio', async () => {
			await seedDefaultProfile([{ tag: 'it', variant: 'regular', accessibility: 'any' }]);
			const movieId = await seedMovie('dubbed-plain', ['ita']);

			const status = await service().getMovieSubtitleStatus(movieId);

			expect(status.missing.map((r) => r.tag)).toEqual(['it']);
		});

		it('counts a covered requirement at the cutoff rank as reaching the cutoff', async () => {
			await seedDefaultProfile([IT_UNLESS_IT_AUDIO, EN], 0);
			const movieId = await seedMovie('cutoff-hit', ['ita']);

			const status = await service().getMovieSubtitleStatus(movieId);

			expect(status.satisfied).toBe(true);
			expect(status.missing).toEqual([]);
		});

		it('keeps later requirements missing when the cutoff is past the covered one', async () => {
			await seedDefaultProfile([IT_UNLESS_IT_AUDIO, EN], 1);
			const movieId = await seedMovie('cutoff-later', ['ita']);

			const status = await service().getMovieSubtitleStatus(movieId);

			expect(status.satisfied).toBe(false);
			expect(status.missing.map((r) => r.tag)).toEqual(['en']);
		});
	});

	describe('episodes', () => {
		it('uses the audio of the file that holds the episode, multi-episode files included', async () => {
			await seedDefaultProfile([IT_UNLESS_IT_AUDIO]);
			const seriesId = await seedSeries('show');
			await seedEpisode('ep1', seriesId, 1);
			await seedEpisode('ep2', seriesId, 2);
			await seedEpisode('ep3', seriesId, 3);
			await seedEpisodeFile('f12', seriesId, ['ep1', 'ep2'], ['ita']);
			await seedEpisodeFile('f3', seriesId, ['ep3'], ['jpn']);

			expect((await service().getEpisodeSubtitleStatus('ep1')).satisfied).toBe(true);
			expect((await service().getEpisodeSubtitleStatus('ep2')).satisfied).toBe(true);
			expect((await service().getEpisodeSubtitleStatus('ep3')).missing.map((r) => r.tag)).toEqual([
				'it'
			]);
		});

		it('applies satisfiedByAudio from a per-episode override', async () => {
			await seedDefaultProfile([EN]);
			const seriesId = await seedSeries('show-override');
			await seedEpisode('ep-o', seriesId, 1, [IT_UNLESS_IT_AUDIO]);
			await seedEpisodeFile('f-o', seriesId, ['ep-o'], ['ita']);

			const status = await service().getEpisodeSubtitleStatus('ep-o');

			expect(status.satisfied).toBe(true);
		});

		it('lists only episodes whose audio does not cover the requirement as missing', async () => {
			await seedDefaultProfile([IT_UNLESS_IT_AUDIO]);
			const seriesId = await seedSeries('show-batch');
			await seedEpisode('b1', seriesId, 1);
			await seedEpisode('b2', seriesId, 2);
			await seedEpisode('b3', seriesId, 3);
			await seedEpisodeFile('fb1', seriesId, ['b1'], ['ita']);
			await seedEpisodeFile('fb2', seriesId, ['b2'], ['jpn', 'eng']);
			await seedEpisodeFile('fb3', seriesId, ['b3'], null);

			const missing = await service().getSeriesEpisodesMissingSubtitles(seriesId);

			expect(missing.sort()).toEqual(['b2', 'b3']);
		});

		it('counts covered requirements as satisfied in the batch episode counts', async () => {
			await seedDefaultProfile([IT_UNLESS_IT_AUDIO]);
			const seriesId = await seedSeries('show-counts');
			await seedEpisode('c1', seriesId, 1);
			await seedEpisode('c2', seriesId, 2);
			await seedEpisodeFile('fc1', seriesId, ['c1'], ['ita']);
			await seedEpisodeFile('fc2', seriesId, ['c2'], ['jpn']);

			const counts = await service().getSeriesEpisodeSubtitleCounts(
				seriesId,
				new Map([
					['c1', []],
					['c2', []]
				])
			);

			expect(counts.get('c1')).toEqual({
				satisfiedCount: 1,
				totalRequirements: 1,
				satisfiedViaCutoff: false
			});
			expect(counts.get('c2')?.satisfiedCount).toBe(0);
		});
	});

	describe('persistence', () => {
		it('round-trips satisfiedByAudio through profile update and parsing', async () => {
			await seedDefaultProfile([EN]);

			const updated = await service().updateProfile(PROFILE_ID, {
				subtitles: [{ ...IT_UNLESS_IT_AUDIO, satisfiedByAudio: ['ita', 'it'] }]
			});

			expect(updated.subtitles).toEqual([IT_UNLESS_IT_AUDIO]);
			expect(parseSubtitleRequirements([IT_UNLESS_IT_AUDIO, EN], PROFILE_ID)).toEqual([
				IT_UNLESS_IT_AUDIO,
				EN
			]);
		});
	});
});
