/**
 * The `original` placeholder in a profile's ordered audio list, and the
 * subtitle-requirement audio coverage helper.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/server/db/index.js', () => ({ db: {} }));
vi.mock('#lib/server/subtitles/services/LanguageProfileService.js', () => ({
	getLanguageProfileService: vi.fn()
}));

const { materializeAudioPreference } = await import('./audio-preference-resolver');
const { AUDIO_PREFERENCE_BUCKETS, rankLanguageEvidenceSet, sortSourcesByAudioPreference } =
	await import('./audio-preference');
const { evaluateShortfall } = await import('./language-shortfall');
const { expandOriginalAudioLanguage, isRequirementCoveredByAudio } =
	await import('#lib/shared/language-profile.js');
const { audioPreferenceSchema, subtitleRequirementSchema } =
	await import('#lib/validation/schemas.js');

const IT_EN_ORIGINAL = {
	preferOriginal: false,
	languages: ['it', 'en', 'original'],
	mode: 'prefer' as const,
	requireAll: false
};

describe('expandOriginalAudioLanguage', () => {
	it('replaces the placeholder in place and drops it when the original is unknown', () => {
		expect(expandOriginalAudioLanguage(['it', 'original', 'en'], 'ja')).toEqual(['it', 'ja', 'en']);
		expect(expandOriginalAudioLanguage(['it', 'original'], null)).toEqual(['it']);
		expect(expandOriginalAudioLanguage(['it', 'original'], '  ')).toEqual(['it']);
	});
});

describe('materializeAudioPreference with the original placeholder', () => {
	it('resolves to the title original at its position', () => {
		expect(materializeAudioPreference(IT_EN_ORIGINAL, 'ja').languages).toEqual(['it', 'en', 'ja']);
		expect(materializeAudioPreference(IT_EN_ORIGINAL, 'ko').languages).toEqual(['it', 'en', 'ko']);
	});

	it('keeps the earliest position when the original is already listed', () => {
		expect(materializeAudioPreference(IT_EN_ORIGINAL, 'en').languages).toEqual(['it', 'en']);
		expect(
			materializeAudioPreference({ ...IT_EN_ORIGINAL, languages: ['original', 'it', 'ja'] }, 'jpn')
				.languages
		).toEqual(['ja', 'it']);
	});

	it('drops the placeholder when the original language is unknown', () => {
		expect(materializeAudioPreference(IT_EN_ORIGINAL, null).languages).toEqual(['it', 'en']);
	});

	it('turns preferOriginal off: the list alone places the original', () => {
		const resolved = materializeAudioPreference({ ...IT_EN_ORIGINAL, preferOriginal: true }, 'ja');
		expect(resolved.preferOriginal).toBe(false);
		expect(resolved.originalLanguage).toBe('ja');
	});

	it('leaves profiles without the placeholder unchanged', () => {
		const resolved = materializeAudioPreference(
			{ preferOriginal: true, languages: ['it'], mode: 'prefer', requireAll: false },
			'ja'
		);
		expect(resolved.preferOriginal).toBe(true);
		expect(resolved.languages).toEqual(['it']);
	});
});

describe('ranking with an IT > EN > original profile', () => {
	const japanese = materializeAudioPreference(IT_EN_ORIGINAL, 'ja');
	const rank = (tags: string[]) => rankLanguageEvidenceSet(tags, japanese);

	it('orders it > en > ja > untagged > other', () => {
		expect(rank(['it'])).toEqual({
			bucket: AUDIO_PREFERENCE_BUCKETS.preferred,
			preferenceIndex: 0
		});
		expect(rank(['en'])).toEqual({
			bucket: AUDIO_PREFERENCE_BUCKETS.preferred,
			preferenceIndex: 1
		});
		expect(rank(['ja'])).toEqual({
			bucket: AUDIO_PREFERENCE_BUCKETS.preferred,
			preferenceIndex: 2
		});
		expect(rank([]).bucket).toBe(AUDIO_PREFERENCE_BUCKETS.untagged);
		expect(rank(['fr']).bucket).toBe(AUDIO_PREFERENCE_BUCKETS.other);
	});

	it('ranks an "+ Original" mark at the original language position', () => {
		expect(rank(['orig'])).toEqual({
			bucket: AUDIO_PREFERENCE_BUCKETS.preferred,
			preferenceIndex: 2
		});
		expect(rank(['en', 'orig']).preferenceIndex).toBe(1);
	});

	it('keeps an "+ Original" mark unranked when the original is unknown', () => {
		const unknown = materializeAudioPreference(IT_EN_ORIGINAL, null);
		expect(rankLanguageEvidenceSet(['orig'], unknown).bucket).toBe(AUDIO_PREFERENCE_BUCKETS.other);
	});

	it('no longer treats the original as "other" in require mode', () => {
		const required = materializeAudioPreference({ ...IT_EN_ORIGINAL, mode: 'require' }, 'ko');
		expect(rankLanguageEvidenceSet(['ko'], required).bucket).not.toBe(
			AUDIO_PREFERENCE_BUCKETS.other
		);
	});

	it('orders playback sources the same way', () => {
		const sorted = sortSourcesByAudioPreference(
			[{ language: 'ja' }, { language: undefined }, { language: 'en' }, { language: 'it' }],
			japanese
		);
		expect(sorted.map((source) => source.language)).toEqual(['it', 'en', 'ja', undefined]);
	});

	it('does not flag original-only audio as a shortfall', () => {
		expect(evaluateShortfall(japanese, ['jpn'])).toBe('satisfied');
		expect(evaluateShortfall(japanese, ['fre'])).toBe('shortfall');
	});
});

describe('schemas', () => {
	it('accepts the placeholder once in the audio list', () => {
		expect(audioPreferenceSchema.parse({ languages: ['ITA', 'original'] }).languages).toEqual([
			'it',
			'original'
		]);
		expect(audioPreferenceSchema.safeParse({ languages: ['original', 'original'] }).success).toBe(
			false
		);
		expect(audioPreferenceSchema.safeParse({ languages: ['originale'] }).success).toBe(false);
	});

	it('canonicalizes and dedupes satisfiedByAudio, dropping an empty list', () => {
		expect(
			subtitleRequirementSchema.parse({ tag: 'it', satisfiedByAudio: ['ita', 'it', 'EN'] })
				.satisfiedByAudio
		).toEqual(['it', 'en']);
		expect(
			subtitleRequirementSchema.parse({ tag: 'it', satisfiedByAudio: [] }).satisfiedByAudio
		).toBeUndefined();
		expect(
			subtitleRequirementSchema.safeParse({ tag: 'it', satisfiedByAudio: ['xx-nope'] }).success
		).toBe(false);
	});
});

describe('isRequirementCoveredByAudio', () => {
	const requirement = { satisfiedByAudio: ['it'] };

	it('matches probed ISO 639-2 tags and regional variants', () => {
		expect(isRequirementCoveredByAudio(requirement, ['jpn', 'ita'])).toBe(true);
		expect(isRequirementCoveredByAudio({ satisfiedByAudio: ['pt'] }, ['pt-BR'])).toBe(true);
	});

	it('never covers with unknown audio or without a list', () => {
		expect(isRequirementCoveredByAudio(requirement, [])).toBe(false);
		expect(isRequirementCoveredByAudio(requirement, ['und'])).toBe(false);
		expect(isRequirementCoveredByAudio(requirement, ['eng'])).toBe(false);
		expect(isRequirementCoveredByAudio({}, ['ita'])).toBe(false);
	});
});
