import { randomUUID } from 'node:crypto';
import { link, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * - ok: a hardlink from the download folder into the library folder works.
 * - cross-device: link() refused with EXDEV. Either the folders are on
 *   different filesystems, or they are separate mounts of the same one (two
 *   Docker bind mounts of one share count as different devices to link()).
 * - unavailable: one of the folders is missing or not writable here, so the
 *   probe could not tell.
 */
export type HardlinkProbeResult = 'ok' | 'cross-device' | 'unavailable';

async function isDirectory(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isDirectory();
	} catch {
		return false;
	}
}

/**
 * Try for real: write a tiny file in `sourceDir`, hardlink it into `destDir`,
 * then remove both. Comparing st_dev is not enough: bind mounts of one NFS
 * share report the same device and still fail with EXDEV.
 */
export async function probeHardlink(
	sourceDir: string,
	destDir: string
): Promise<HardlinkProbeResult> {
	if (!(await isDirectory(sourceDir)) || !(await isDirectory(destDir))) return 'unavailable';

	const name = `.cinephage-hardlink-probe-${randomUUID()}`;
	const source = join(sourceDir, name);
	const dest = join(destDir, name);
	try {
		await writeFile(source, '');
	} catch {
		return 'unavailable';
	}
	try {
		await link(source, dest);
		return 'ok';
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EXDEV' ? 'cross-device' : 'unavailable';
	} finally {
		await unlink(dest).catch(() => {});
		await unlink(source).catch(() => {});
	}
}

export interface HardlinkPathPair {
	downloadClient: string;
	downloadPath: string;
	rootFolder: string;
	rootFolderPath: string;
}

export interface HardlinkPairResult extends HardlinkPathPair {
	result: HardlinkProbeResult;
}

/** Probe every download folder against every library folder. */
export async function probeHardlinkPairs(pairs: HardlinkPathPair[]): Promise<HardlinkPairResult[]> {
	return Promise.all(
		pairs.map(async (pair) => ({
			...pair,
			result: await probeHardlink(pair.downloadPath, pair.rootFolderPath)
		}))
	);
}
