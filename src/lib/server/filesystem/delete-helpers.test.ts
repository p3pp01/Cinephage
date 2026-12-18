import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	deleteDirectoryWithinRoot,
	deleteFilesWithinRoot,
	namesRootItself,
	recycleDirectoryWithinRoot,
	recycleFilesWithinRoot,
	resolvePathWithinRoot
} from './delete-helpers.js';

/**
 * Regression coverage for the root-equals-inside bug: `resolvePathWithinRoot`
 * treated a path equal to the root as contained, and MediaMatcher stores `.`
 * for a file sitting at the top of a library root. A single movie delete then
 * ran `rm -rf` on the entire library.
 */
describe('delete-helpers', () => {
	let root: string;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), 'cinephage-del-'));
		await mkdir(join(root, 'Test Movie (2024)'), { recursive: true });
		await writeFile(join(root, 'Test Movie (2024)', 'movie.mkv'), 'data');
		await writeFile(join(root, 'loose-movie.mkv'), 'data');
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	describe('resolvePathWithinRoot', () => {
		it('resolves a normal child path', () => {
			expect(resolvePathWithinRoot(root, 'Test Movie (2024)')).toBe(
				join(root, 'Test Movie (2024)')
			);
		});

		it.each(['.', './', '', '/'])('rejects %j, which names the root itself', (relativePath) => {
			expect(() => resolvePathWithinRoot(root, relativePath)).toThrow(/root folder itself/);
		});

		it('rejects traversal outside the root', () => {
			expect(() => resolvePathWithinRoot(root, '../escape')).toThrow(/outside root folder/);
			expect(() => resolvePathWithinRoot(root, 'a/../../escape')).toThrow(/outside root folder/);
		});

		it('treats an absolute-looking path as a child, not an escape', () => {
			// path.join does not reset on a leading slash, so '/etc' becomes
			// '<root>/etc'. This is safe (still inside the root); the assertion
			// pins the behaviour rather than the error message.
			expect(resolvePathWithinRoot(root, '/etc')).toBe(join(root, 'etc'));
		});
	});

	describe('namesRootItself', () => {
		it('is true for the root-level sentinel', () => {
			expect(namesRootItself(root, '.')).toBe(true);
			expect(namesRootItself(root, '')).toBe(true);
		});

		it('is false for a real child folder', () => {
			expect(namesRootItself(root, 'Test Movie (2024)')).toBe(false);
		});
	});

	describe('deleteDirectoryWithinRoot', () => {
		it('deletes a child directory and leaves the root intact', async () => {
			await deleteDirectoryWithinRoot(root, 'Test Movie (2024)');

			const remaining = await readdir(root);
			expect(remaining).toEqual(['loose-movie.mkv']);
		});

		it('refuses to delete the root itself', async () => {
			await expect(deleteDirectoryWithinRoot(root, '.')).rejects.toThrow(/root folder itself/);

			// The root and all of its contents must survive.
			const remaining = await readdir(root);
			expect(remaining.sort()).toEqual(['Test Movie (2024)', 'loose-movie.mkv']);
		});

		it('refuses to delete through a symlinked path component', async () => {
			const outside = await mkdtemp(join(tmpdir(), 'cinephage-outside-'));
			const victim = join(outside, 'victim');
			await mkdir(victim);
			await writeFile(join(victim, 'important.txt'), 'keep me');
			await symlink(outside, join(root, 'escape-link'));

			try {
				await expect(deleteDirectoryWithinRoot(root, 'escape-link/victim')).rejects.toThrow(
					/escapes root folder/
				);
				await expect(readdir(victim)).resolves.toEqual(['important.txt']);
			} finally {
				await rm(outside, { recursive: true, force: true });
			}
		});
	});

	describe('deleteFilesWithinRoot', () => {
		it('deletes only the named root-level files', async () => {
			await deleteFilesWithinRoot(root, ['loose-movie.mkv']);

			const remaining = await readdir(root);
			expect(remaining).toEqual(['Test Movie (2024)']);
		});

		it('rejects a traversal path', async () => {
			await expect(deleteFilesWithinRoot(root, ['../outside.mkv'])).rejects.toThrow(
				/outside root folder/
			);
		});
	});

	describe('recycleDirectoryWithinRoot', () => {
		it('moves the folder under <root>/.trash with its contents', async () => {
			const destination = await recycleDirectoryWithinRoot(root, 'Test Movie (2024)');

			expect(destination).toBe(join(root, '.trash', 'Test Movie (2024)'));
			expect(await readFile(join(destination, 'movie.mkv'), 'utf8')).toBe('data');
			expect(await readdir(root)).not.toContain('Test Movie (2024)');
		});

		it('keeps both copies when the same folder is recycled twice', async () => {
			const first = await recycleDirectoryWithinRoot(root, 'Test Movie (2024)');
			await mkdir(join(root, 'Test Movie (2024)'));
			await writeFile(join(root, 'Test Movie (2024)', 'movie.mkv'), 'second');

			const second = await recycleDirectoryWithinRoot(root, 'Test Movie (2024)');

			expect(second).not.toBe(first);
			expect(second.startsWith(`${first} (deleted `)).toBe(true);
			expect(await readFile(join(first, 'movie.mkv'), 'utf8')).toBe('data');
			expect(await readFile(join(second, 'movie.mkv'), 'utf8')).toBe('second');
		});

		it('refuses the root itself, the recycle bin and paths outside the root', async () => {
			await expect(recycleDirectoryWithinRoot(root, '.')).rejects.toThrow(/root folder itself/);
			await mkdir(join(root, '.trash', 'old'), { recursive: true });
			await expect(recycleDirectoryWithinRoot(root, '.trash')).rejects.toThrow(/recycle bin/);
			await expect(recycleDirectoryWithinRoot(root, '.trash/old')).rejects.toThrow(/recycle bin/);
			await expect(recycleDirectoryWithinRoot(root, '../elsewhere')).rejects.toThrow(
				/outside root folder/
			);
		});

		it('refuses a folder reached through a symlink that leaves the root', async () => {
			const outside = await mkdtemp(join(tmpdir(), 'cinephage-out-'));
			await mkdir(join(outside, 'Victim'));
			await symlink(outside, join(root, 'link'));
			try {
				await expect(recycleDirectoryWithinRoot(root, 'link/Victim')).rejects.toThrow(
					/escapes root folder/
				);
				expect(await readdir(outside)).toContain('Victim');
			} finally {
				await rm(outside, { recursive: true, force: true });
			}
		});

		it('returns quietly when the folder is already gone', async () => {
			const result = await recycleDirectoryWithinRoot(root, 'Missing (1999)');
			expect(result).toBe(join(root, 'Missing (1999)'));
			expect(await readdir(root)).not.toContain('.trash');
		});
	});

	describe('recycleFilesWithinRoot', () => {
		it('moves root-level files under <root>/.trash and skips missing ones', async () => {
			const moved = await recycleFilesWithinRoot(root, ['loose-movie.mkv', 'missing.mkv']);

			expect(moved).toEqual([join(root, '.trash', 'loose-movie.mkv')]);
			expect(await readdir(root)).not.toContain('loose-movie.mkv');
			expect(await readFile(moved[0], 'utf8')).toBe('data');
		});
	});
});
