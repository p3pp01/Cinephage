import { describe, it, expect } from 'vitest';
import { parseSize } from './release';

const KiB = 1024;
const MiB = 1024 * KiB;
const GiB = 1024 * MiB;
const TiB = 1024 * GiB;

describe('parseSize', () => {
	it('parses a plain "<number> <unit>" string', () => {
		expect(parseSize('7.4 GB')).toBe(Math.round(7.4 * GiB));
		expect(parseSize('700 MB')).toBe(700 * MiB);
		expect(parseSize('1.5TB')).toBe(Math.round(1.5 * TiB));
		expect(parseSize('512 KB')).toBe(512 * KiB);
		expect(parseSize('42 B')).toBe(42);
	});

	it('accepts binary units and any letter case', () => {
		expect(parseSize('700 MiB')).toBe(700 * MiB);
		expect(parseSize('2 GiB')).toBe(2 * GiB);
		expect(parseSize('3 gb')).toBe(3 * GiB);
	});

	it('takes the size out of a cell with trailing text (1337x: "7.4 GB" + hidden seeders span)', () => {
		expect(parseSize('7.4 GB1552')).toBe(Math.round(7.4 * GiB));
	});

	it('takes the first size when the text has other words or numbers around it', () => {
		expect(parseSize('Size: 1.2 GB (approx.)')).toBe(Math.round(1.2 * GiB));
		expect(parseSize('Uploaded 2 days ago, 650 MB')).toBe(650 * MiB);
		expect(parseSize('\n\t 4.36 GB \n')).toBe(Math.round(4.36 * GiB));
	});

	it('treats a bare number as bytes', () => {
		expect(parseSize('123456')).toBe(123456);
		expect(parseSize(' 1024 ')).toBe(1024);
	});

	it('returns 0 when there is no recognisable size', () => {
		expect(parseSize('')).toBe(0);
		expect(parseSize('N/A')).toBe(0);
		expect(parseSize('12 seeders')).toBe(0);
		expect(parseSize('5 GBytes')).toBe(0);
	});
});
