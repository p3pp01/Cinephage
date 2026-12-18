import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/server/db/index.js', () => ({ db: {} }));

import type { ScoringResult } from '#lib/server/scoring/types.js';
import { audioPreferenceSchema } from '#lib/validation/schemas.js';
import { parseAudioPreference } from '#lib/server/subtitles/services/LanguageProfileService.js';
import { materializeAudioPreference } from './audio-preference-resolver.js';
import {
	evaluateAudioUpgrade,
	fileNeedsAudioUpgrade,
	qualityScore,
	releaseReachesAudioTarget
} from './audio-upgrade.js';
import { audioClaimContradicted } from './audio-claim-guard.js';

/** Italian Anime: Italian, then English, then the original; upgrade until Italian. */
function italianAnime(extra: { upgradeUntil?: string | null; allowLower?: boolean } = {}) {
	return materializeAudioPreference(
		{
			preferOriginal: false,
			languages: ['it', 'en', 'original'],
			mode: 'prefer',
			requireAll: false,
			upgradeUntil: 'upgradeUntil' in extra ? extra.upgradeUntil : 'it',
			upgradeAllowLowerQuality: extra.allowLower ?? false
		},
		'ja'
	);
}

function scored(
	resolution: ScoringResult['resolution'],
	totalScore: number,
	extra: Partial<ScoringResult> = {}
): ScoringResult {
	return {
		releaseName: 'x',
		profile: 'p',
		resolution,
		totalScore,
		breakdown: {} as ScoringResult['breakdown'],
		matchedFormats: [],
		meetsMinimum: true,
		isBanned: false,
		bannedReasons: [],
		sizeRejected: false,
		protocolRejected: false,
		...extra
	};
}

function decide(
	probed: string[],
	releaseLanguages: string[],
	existing: ScoringResult,
	candidate: ScoringResult,
	options: { allowLower?: boolean; preventDowngrades?: boolean; upgradeUntil?: string | null } = {}
) {
	return evaluateAudioUpgrade({
		preference: italianAnime({
			allowLower: options.allowLower,
			...('upgradeUntil' in options ? { upgradeUntil: options.upgradeUntil } : {})
		}),
		probedAudioLanguages: probed,
		releaseLanguages,
		comparison: { existing, candidate },
		preventDowngrades: options.preventDowngrades ?? true
	}).kind;
}

describe('profile fields', () => {
	it('keeps upgradeUntil and the lower-quality flag through the schema', () => {
		const parsed = audioPreferenceSchema.parse({
			languages: ['it', 'en', 'original'],
			upgradeUntil: 'original',
			upgradeAllowLowerQuality: true
		});
		expect(parsed.upgradeUntil).toBe('original');
		expect(parsed.upgradeAllowLowerQuality).toBe(true);
	});

	it('refuses a target that is not in the audio list', () => {
		const result = audioPreferenceSchema.safeParse({ languages: ['en'], upgradeUntil: 'it' });
		expect(result.success).toBe(false);
	});

	it('adds no keys for profiles without a target', () => {
		const parsed = audioPreferenceSchema.parse({ languages: ['it'] });
		expect('upgradeUntil' in parsed).toBe(false);
		expect(parseAudioPreference(JSON.stringify({ languages: ['it'] }), 'p')).toEqual({
			preferOriginal: true,
			languages: ['it'],
			mode: 'prefer',
			requireAll: false
		});
	});

	it('drops a stored target that left the list, and the flag with it', () => {
		const audio = parseAudioPreference(
			JSON.stringify({ languages: ['en'], upgradeUntil: 'it', upgradeAllowLowerQuality: true }),
			'p'
		);
		expect(audio.upgradeUntil).toBeUndefined();
		expect(audio.upgradeAllowLowerQuality).toBeUndefined();
	});

	it('resolves the original-language target to the title language', () => {
		const pref = materializeAudioPreference(
			{
				preferOriginal: false,
				languages: ['original', 'it'],
				mode: 'prefer',
				upgradeUntil: 'original'
			},
			'ja'
		);
		expect(pref.upgradeTarget).toBe('ja');
	});

	it('has no target when the original language is unknown', () => {
		const pref = materializeAudioPreference(
			{
				preferOriginal: false,
				languages: ['original', 'it'],
				mode: 'prefer',
				upgradeUntil: 'original'
			},
			null
		);
		expect(pref.upgradeTarget).toBeUndefined();
	});
});

describe('fileNeedsAudioUpgrade', () => {
	it('asks for an upgrade below the target only', () => {
		const pref = italianAnime();
		expect(fileNeedsAudioUpgrade(pref, ['en'])).toBe(true);
		expect(fileNeedsAudioUpgrade(pref, ['ja'])).toBe(true);
		expect(fileNeedsAudioUpgrade(pref, ['fr'])).toBe(true);
		expect(fileNeedsAudioUpgrade(pref, ['it'])).toBe(false);
		expect(fileNeedsAudioUpgrade(pref, ['ja', 'it'])).toBe(false);
	});

	it('never acts without probe data or without a target', () => {
		expect(fileNeedsAudioUpgrade(italianAnime(), [])).toBe(false);
		expect(fileNeedsAudioUpgrade(italianAnime(), ['und'])).toBe(false);
		expect(fileNeedsAudioUpgrade(italianAnime({ upgradeUntil: null }), ['ja'])).toBe(false);
	});
});

describe('releaseReachesAudioTarget', () => {
	it('needs the target language in the title', () => {
		const pref = italianAnime();
		expect(releaseReachesAudioTarget(pref, ['it'])).toBe(true);
		expect(releaseReachesAudioTarget(pref, ['ja', 'it'])).toBe(true);
		expect(releaseReachesAudioTarget(pref, ['en'])).toBe(false);
		expect(releaseReachesAudioTarget(pref, ['multi'])).toBe(false);
		expect(releaseReachesAudioTarget(pref, [])).toBe(false);
	});

	it('reads orig as the original language', () => {
		const pref = materializeAudioPreference(
			{
				preferOriginal: false,
				languages: ['original', 'it'],
				mode: 'prefer',
				upgradeUntil: 'original'
			},
			'ja'
		);
		expect(releaseReachesAudioTarget(pref, ['orig'])).toBe(true);
		expect(releaseReachesAudioTarget(pref, ['it'])).toBe(false);
	});
});

describe('evaluateAudioUpgrade', () => {
	const p1080 = scored('1080p', 100);
	const p720 = scored('720p', 60);

	it('accepts English to Italian at equal quality', () => {
		expect(decide(['en'], ['it'], p1080, scored('1080p', 100))).toBe('accept');
	});

	it('accepts original to Italian, never to an English dub', () => {
		expect(decide(['ja'], ['it'], p1080, scored('1080p', 100))).toBe('accept');
		expect(decide(['ja'], ['en'], p1080, scored('1080p', 200))).toBe('reject');
	});

	it('leaves Italian files to the quality rules', () => {
		expect(decide(['it'], ['en'], p1080, scored('2160p', 300))).toBe('not-applicable');
		expect(decide(['it'], ['it'], p1080, scored('2160p', 300))).toBe('not-applicable');
	});

	it('leaves same-language quality upgrades to the quality rules', () => {
		expect(decide(['ja'], ['ja'], p720, p1080)).toBe('not-applicable');
		expect(decide(['ja'], [], p720, p1080)).toBe('not-applicable');
	});

	it('refuses lower quality unless the profile accepts it', () => {
		expect(decide(['en'], ['it'], p1080, p720)).toBe('reject');
		expect(decide(['en'], ['it'], p1080, scored('1080p', 90))).toBe('reject');
		expect(
			decide(['en'], ['it'], p1080, p720, { allowLower: true, preventDowngrades: false })
		).toBe('accept');
	});

	it('keeps the quality profile’s resolution-downgrade rule with lower quality accepted', () => {
		expect(decide(['en'], ['it'], p1080, p720, { allowLower: true, preventDowngrades: true })).toBe(
			'reject'
		);
		expect(
			decide(['en'], ['it'], p1080, scored('1080p', 40), {
				allowLower: true,
				preventDowngrades: true
			})
		).toBe('accept');
	});

	it('never takes a release the quality profile refuses', () => {
		expect(decide(['en'], ['it'], p1080, scored('1080p', 100, { isBanned: true }))).toBe('reject');
		expect(
			decide(['en'], ['it'], p1080, scored('1080p', 100, { meetsMinimum: false }), {
				allowLower: true
			})
		).toBe('reject');
	});

	it('does not count a language bonus as quality', () => {
		const languageFormat = {
			format: { conditions: [{ type: 'language', language: 'it' }] },
			conditionResults: [],
			score: 50
		} as unknown as ScoringResult['matchedFormats'][number];
		const candidate = scored('1080p', 140, { matchedFormats: [languageFormat] });
		expect(qualityScore(candidate)).toBe(90);
		expect(decide(['en'], ['it'], p1080, candidate)).toBe('reject');
	});
});

describe('audioClaimContradicted', () => {
	it('flags a title claiming Italian whose audio is English', () => {
		expect(audioClaimContradicted(italianAnime(), 'Show.S01E01.ITA.1080p.WEB', ['en'])).toBe(true);
	});

	it('accepts the claim when the audio has Italian, or nothing was probed', () => {
		expect(audioClaimContradicted(italianAnime(), 'Show.S01E01.ITA.1080p.WEB', ['it', 'ja'])).toBe(
			false
		);
		expect(audioClaimContradicted(italianAnime(), 'Show.S01E01.ITA.1080p.WEB', [])).toBe(false);
	});

	it('ignores titles that do not claim the target, and profiles without one', () => {
		expect(audioClaimContradicted(italianAnime(), 'Show.S01E01.1080p.WEB', ['en'])).toBe(false);
		expect(
			audioClaimContradicted(italianAnime({ upgradeUntil: null }), 'Show.ITA.1080p', ['en'])
		).toBe(false);
	});
});
