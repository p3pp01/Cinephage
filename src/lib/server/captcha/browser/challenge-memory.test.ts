import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/logging/index.js', () => {
	const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
	return { logger, createChildLogger: () => logger };
});

const {
	challengeHostOf,
	challengeNeedsAddon,
	clearChallengeMemory,
	enableChallengeMemoryPersistence,
	forgetChallengeNeedsAddon,
	rememberChallengeNeedsAddon
} = await import('./challenge-memory.js');

const DAY = 24 * 60 * 60 * 1000;

describe('challenge memory', () => {
	const dirs: string[] = [];
	afterEach(() => {
		clearChallengeMemory();
		for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	});

	it('names hosts the same way for every URL of a site', () => {
		expect(challengeHostOf('https://www.1337x.st/search/x/1/')).toBe('1337x.st');
		expect(challengeHostOf('https://KICKASS.torrentsbay.org/')).toBe('kickass.torrentsbay.org');
		expect(challengeHostOf('not a url')).toBeUndefined();
	});

	it('remembers a host for thirty days from its last addon win', () => {
		rememberChallengeNeedsAddon('1337x.st', 0);
		expect(challengeNeedsAddon('1337x.st', 29 * DAY)).toBe(true);
		expect(challengeNeedsAddon('1337x.st', 30 * DAY)).toBe(false);
	});

	it('forgets a host on request', () => {
		rememberChallengeNeedsAddon('1337x.st');
		forgetChallengeNeedsAddon('1337x.st');
		expect(challengeNeedsAddon('1337x.st')).toBe(false);
	});

	it('survives a restart through the saved file', () => {
		const dir = mkdtempSync(join(tmpdir(), 'challenge-memory-'));
		dirs.push(dir);
		const path = join(dir, 'cache', 'cloudflare-challenge-memory.json');

		enableChallengeMemoryPersistence(path, 0);
		rememberChallengeNeedsAddon('1337x.st', 0);
		rememberChallengeNeedsAddon('kickass.torrentsbay.org', 0);
		forgetChallengeNeedsAddon('kickass.torrentsbay.org', 0);
		expect(statSync(path).isFile()).toBe(true);
		expect(Object.keys(JSON.parse(readFileSync(path, 'utf8')).addonHosts)).toEqual(['1337x.st']);

		clearChallengeMemory(); // the restart
		enableChallengeMemoryPersistence(path, DAY);
		expect(challengeNeedsAddon('1337x.st', DAY)).toBe(true);
		expect(challengeNeedsAddon('kickass.torrentsbay.org', DAY)).toBe(false);
	});

	it('starts empty when the saved file is missing or unreadable', () => {
		const dir = mkdtempSync(join(tmpdir(), 'challenge-memory-'));
		dirs.push(dir);
		expect(() => enableChallengeMemoryPersistence(join(dir, 'missing.json'))).not.toThrow();
		expect(challengeNeedsAddon('1337x.st')).toBe(false);
	});
});
