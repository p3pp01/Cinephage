import { mkdtemp, readdir, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const linkError = vi.hoisted(() => ({ code: null as string | null }));

vi.mock('node:fs/promises', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:fs/promises')>();
	return {
		...actual,
		link: async (...args: Parameters<typeof actual.link>) => {
			if (linkError.code) {
				throw Object.assign(new Error(linkError.code), { code: linkError.code });
			}
			return actual.link(...args);
		}
	};
});

const { probeHardlink, probeHardlinkPairs } = await import('./hardlink-probe');

let base: string;
let downloads: string;
let library: string;

beforeEach(async () => {
	linkError.code = null;
	base = await mkdtemp(join(tmpdir(), 'hardlink-probe-'));
	downloads = join(base, 'downloads');
	library = join(base, 'library');
	await mkdir(downloads);
	await mkdir(library);
});

afterEach(async () => {
	await rm(base, { recursive: true, force: true });
});

describe('probeHardlink', () => {
	it('reports ok when a hardlink works and leaves no probe files behind', async () => {
		expect(await probeHardlink(downloads, library)).toBe('ok');
		expect(await readdir(downloads)).toEqual([]);
		expect(await readdir(library)).toEqual([]);
	});

	it('reports cross-device when link() refuses with EXDEV, and cleans up', async () => {
		linkError.code = 'EXDEV';
		expect(await probeHardlink(downloads, library)).toBe('cross-device');
		expect(await readdir(downloads)).toEqual([]);
		expect(await readdir(library)).toEqual([]);
	});

	it('reports unavailable for other link errors', async () => {
		linkError.code = 'EACCES';
		expect(await probeHardlink(downloads, library)).toBe('unavailable');
	});

	it('reports unavailable when a folder does not exist', async () => {
		expect(await probeHardlink(join(base, 'missing'), library)).toBe('unavailable');
		expect(await probeHardlink(downloads, join(base, 'missing'))).toBe('unavailable');
	});
});

describe('probeHardlinkPairs', () => {
	it('keeps each pair and adds its result', async () => {
		const results = await probeHardlinkPairs([
			{
				downloadClient: 'qBit',
				downloadPath: downloads,
				rootFolder: 'Anime',
				rootFolderPath: library
			},
			{
				downloadClient: 'qBit',
				downloadPath: downloads,
				rootFolder: 'Gone',
				rootFolderPath: join(base, 'missing')
			}
		]);
		expect(results.map((r) => [r.rootFolder, r.result])).toEqual([
			['Anime', 'ok'],
			['Gone', 'unavailable']
		]);
	});
});
