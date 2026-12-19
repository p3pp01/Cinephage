import { describe, expect, it } from 'vitest';

import { isRarContent, readRarEntries } from './archive-rar';
import { buildStoredRar } from '../../../test/fixtures/subtitle-archives';

const LIMITS = { maxEntries: 200, maxUncompressedBytes: 50 * 1024 * 1024 };

const SRT = '1\n00:00:01,000 --> 00:00:02,500\nCiao a tutti\n';

describe('isRarContent', () => {
	it('recognises the RAR signature and nothing else', () => {
		expect(isRarContent(buildStoredRar([{ name: 'a.srt', data: SRT }]))).toBe(true);
		expect(isRarContent(Buffer.from('PK\x03\x04'))).toBe(false);
		expect(isRarContent(Buffer.from(SRT))).toBe(false);
		expect(isRarContent(Buffer.from('Rar'))).toBe(false);
	});
});

describe('readRarEntries', () => {
	it('extracts the subtitle entries and drops directories and other files', async () => {
		const rar = buildStoredRar([
			{ name: 'Subs', directory: true },
			{ name: 'Subs\\Movie.2010.ita.srt', data: SRT },
			{ name: 'Movie.2010.eng.srt', data: SRT.replace('Ciao a tutti', 'Hello') },
			{ name: 'release.nfo', data: 'not a subtitle' }
		]);

		const entries = await readRarEntries(rar, LIMITS);

		expect(entries.map((entry) => entry.entryName).sort()).toEqual([
			'Movie.2010.eng.srt',
			expect.stringMatching(/^Subs[\\/]Movie\.2010\.ita\.srt$/)
		]);
		const italian = entries.find((entry) => entry.entryName.endsWith('ita.srt'));
		expect(italian?.isDirectory).toBe(false);
		expect(italian?.getData().toString('utf8')).toBe(SRT);
	});

	it('returns nothing for an archive without subtitles', async () => {
		const rar = buildStoredRar([{ name: 'readme.txt', data: 'hi' }]);
		expect(await readRarEntries(rar, LIMITS)).toEqual([]);
	});

	it('refuses an archive above the entry cap before extracting', async () => {
		const rar = buildStoredRar([
			{ name: 'a.srt', data: SRT },
			{ name: 'b.srt', data: SRT },
			{ name: 'c.srt', data: SRT }
		]);
		await expect(readRarEntries(rar, { ...LIMITS, maxEntries: 2 })).rejects.toThrow(
			/too many entries/
		);
	});

	it('refuses an archive that would expand past the size cap', async () => {
		const rar = buildStoredRar([{ name: 'a.srt', data: SRT }]);
		await expect(readRarEntries(rar, { ...LIMITS, maxUncompressedBytes: 10 })).rejects.toThrow(
			/cap/
		);
	});

	it('throws on a damaged archive', async () => {
		const rar = buildStoredRar([{ name: 'a.srt', data: SRT }]);
		await expect(readRarEntries(rar.subarray(0, 30), LIMITS)).rejects.toThrow();
	});
});
