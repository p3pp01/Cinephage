import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/server/db/index.js', () => ({ db: {} }));

const { computeAbsoluteEpisodeNumber, isAbsoluteEpisodeNumberKnown } =
	await import('./absolute-episode');

/** Regular seasons with the given episode counts, no stored absolute numbers. */
function seasons(...counts: number[]) {
	return counts.flatMap((count, index) =>
		Array.from({ length: count }, (_, ep) => ({
			seasonNumber: index + 1,
			episodeNumber: ep + 1,
			absoluteEpisodeNumber: null as number | null
		}))
	);
}

describe('computeAbsoluteEpisodeNumber', () => {
	it('counts the regular episodes before it (Detective Conan S06E01 is 135)', () => {
		expect(computeAbsoluteEpisodeNumber(seasons(28, 26, 28, 24, 28, 28), 6, 1)).toBe(135);
	});

	it('is the episode number in season 1', () => {
		expect(computeAbsoluteEpisodeNumber(seasons(12, 12), 1, 7)).toBe(7);
	});

	it('does not count specials', () => {
		const withSpecials = [
			{ seasonNumber: 0, episodeNumber: 1, absoluteEpisodeNumber: null },
			{ seasonNumber: 0, episodeNumber: 2, absoluteEpisodeNumber: null },
			...seasons(10, 10)
		];
		expect(computeAbsoluteEpisodeNumber(withSpecials, 2, 1)).toBe(11);
	});

	it('uses stored absolute numbers and continues from them', () => {
		const episodes = seasons(2, 2);
		episodes[1].absoluteEpisodeNumber = 50;
		expect(computeAbsoluteEpisodeNumber(episodes, 1, 2)).toBe(50);
		expect(computeAbsoluteEpisodeNumber(episodes, 2, 1)).toBe(51);
	});

	it('is undefined for specials and episodes not in the list', () => {
		expect(computeAbsoluteEpisodeNumber(seasons(5), 0, 1)).toBeUndefined();
		expect(computeAbsoluteEpisodeNumber(seasons(5), 2, 1)).toBeUndefined();
	});
});

describe('isAbsoluteEpisodeNumberKnown', () => {
	it('is false for a counted number across several seasons (Detective Conan S06E14)', () => {
		expect(isAbsoluteEpisodeNumberKnown(seasons(28, 26, 28, 24, 28, 28), 6, 14)).toBe(false);
	});

	it('is true when the episode stores its absolute number', () => {
		const rows = seasons(28, 28).map((ep) =>
			ep.seasonNumber === 2 && ep.episodeNumber === 3 ? { ...ep, absoluteEpisodeNumber: 31 } : ep
		);
		expect(isAbsoluteEpisodeNumberKnown(rows, 2, 3)).toBe(true);
		expect(isAbsoluteEpisodeNumberKnown(rows, 2, 4)).toBe(false);
	});

	it('is true for a single regular season, specials aside', () => {
		const rows = [
			{ seasonNumber: 0, episodeNumber: 1, absoluteEpisodeNumber: null },
			...seasons(12)
		];
		expect(isAbsoluteEpisodeNumberKnown(rows, 1, 7)).toBe(true);
	});

	it('is false for an episode not in the list', () => {
		expect(isAbsoluteEpisodeNumberKnown(seasons(12), 2, 1)).toBe(false);
	});
});
