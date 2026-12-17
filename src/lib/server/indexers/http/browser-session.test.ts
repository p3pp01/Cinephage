import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	clearSolvedSessions,
	enableSolvedSessionPersistence,
	getSolvedCookies,
	getSolvedUserAgent,
	hostOf,
	rememberSolvedSession,
	rememberSolvedUserAgent
} from './browser-session.js';

const UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:156.0) Gecko/20100101 Firefox/156.0';

describe('browser-session', () => {
	afterEach(() => clearSolvedSessions());

	it('returns nothing for a host that was never solved', () => {
		expect(getSolvedUserAgent('rutracker.org')).toBeUndefined();
	});

	it('remembers the UA a solve used, per host', () => {
		rememberSolvedUserAgent('rutracker.org', UA);

		expect(getSolvedUserAgent('rutracker.org')).toBe(UA);
		expect(getSolvedUserAgent('rutracker.net')).toBeUndefined();
	});

	it('matches the host regardless of case or a www prefix', () => {
		rememberSolvedUserAgent('WWW.Rutracker.org', UA);

		expect(getSolvedUserAgent('rutracker.org')).toBe(UA);
	});

	it('expires a solve that is no longer fresh', () => {
		rememberSolvedUserAgent('rutracker.org', UA);

		expect(getSolvedUserAgent('rutracker.org', Date.now() + 31 * 60 * 1000)).toBeUndefined();
	});

	it('ignores an empty User-Agent', () => {
		rememberSolvedUserAgent('rutracker.org', '');

		expect(getSolvedUserAgent('rutracker.org')).toBeUndefined();
	});

	it('parses the host out of a URL and gives up on junk', () => {
		expect(hostOf('https://rutracker.org/forum/index.php')).toBe('rutracker.org');
		expect(hostOf('https://WWW.Example.COM/')).toBe('example.com');
		expect(hostOf('not a url')).toBeUndefined();
		expect(hostOf(undefined)).toBeUndefined();
	});

	it('keeps a pair as long as its clearance cookie lasts', () => {
		const now = Date.now();
		const inOneYear = Math.floor(now / 1000) + 365 * 24 * 3600;
		rememberSolvedSession(
			'1337x.st',
			UA,
			[{ name: 'cf_clearance', value: 'c1', expires: inOneYear }],
			now
		);

		const inTwoDays = now + 2 * 24 * 3600 * 1000;
		expect(getSolvedUserAgent('1337x.st', inTwoDays)).toBe(UA);
		expect(getSolvedCookies('1337x.st', inTwoDays)).toEqual({ cf_clearance: 'c1' });
		// Capped at 30 days whatever the cookie claims.
		expect(getSolvedUserAgent('1337x.st', now + 31 * 24 * 3600 * 1000)).toBeUndefined();
	});

	it('keeps only the clearance cookie', () => {
		rememberSolvedSession('1337x.st', UA, [
			{ name: '__cf_bm', value: 'bm', expires: -1 },
			{ name: 'cf_clearance', value: 'c1', expires: -1 },
			{ name: 'PHPSESSID', value: 'login' }
		]);

		expect(getSolvedCookies('1337x.st')).toEqual({ cf_clearance: 'c1' });
	});

	it('drops an earlier clearance when a new solve reports none', () => {
		rememberSolvedSession('1337x.st', UA, [{ name: 'cf_clearance', value: 'old' }]);
		rememberSolvedUserAgent('1337x.st', 'Mozilla/5.0 (another solve)');

		expect(getSolvedCookies('1337x.st')).toEqual({});
		expect(getSolvedUserAgent('1337x.st')).toBe('Mozilla/5.0 (another solve)');
	});

	describe('persistence', () => {
		let dir: string;
		let path: string;

		beforeEach(() => {
			dir = mkdtempSync(join(tmpdir(), 'cf-sessions-'));
			path = join(dir, 'cache', 'cloudflare-sessions.json');
		});

		afterEach(() => rmSync(dir, { recursive: true, force: true }));

		it('restores pairs with a clearance after a restart', () => {
			enableSolvedSessionPersistence(path);
			rememberSolvedSession('1337x.st', UA, [{ name: 'cf_clearance', value: 'c1' }]);
			rememberSolvedUserAgent('no-clearance.example', UA);

			clearSolvedSessions(); // restart
			enableSolvedSessionPersistence(path);

			expect(getSolvedUserAgent('1337x.st')).toBe(UA);
			expect(getSolvedCookies('1337x.st')).toEqual({ cf_clearance: 'c1' });
			expect(getSolvedUserAgent('no-clearance.example')).toBeUndefined();
			expect(statSync(path).mode & 0o777).toBe(0o600);
		});

		it('skips pairs that expired while the server was down', () => {
			const now = Date.now();
			enableSolvedSessionPersistence(path, now);
			rememberSolvedSession(
				'1337x.st',
				UA,
				[{ name: 'cf_clearance', value: 'c1', expires: Math.floor(now / 1000) + 60 }],
				now
			);

			clearSolvedSessions();
			enableSolvedSessionPersistence(path, now + 120 * 1000);

			expect(getSolvedUserAgent('1337x.st', now + 120 * 1000)).toBeUndefined();
		});

		it('starts empty from a missing or unreadable file', () => {
			enableSolvedSessionPersistence(join(dir, 'missing.json'));
			expect(getSolvedUserAgent('1337x.st')).toBeUndefined();

			writeFileSync(join(dir, 'junk.json'), '{not json');
			enableSolvedSessionPersistence(join(dir, 'junk.json'));
			expect(getSolvedUserAgent('1337x.st')).toBeUndefined();
			expect(readFileSync(join(dir, 'junk.json'), 'utf8')).toBe('{not json');
		});
	});
});
