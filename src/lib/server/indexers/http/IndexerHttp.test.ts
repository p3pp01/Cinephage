import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexerHttp } from './IndexerHttp';
import {
	clearSolvedSessions,
	rememberSolvedSession,
	rememberSolvedUserAgent
} from './browser-session.js';
import {
	getRateLimitRegistry,
	getHostRateLimiter,
	resetHostRateLimiter,
	resetRateLimitRegistry
} from '../ratelimit';

const SOLVED_USER_AGENT =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:156.0) Gecko/20100101 Firefox/156.0';

describe('IndexerHttp', () => {
	beforeEach(() => {
		resetRateLimitRegistry();
		resetHostRateLimiter();
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('aborts while waiting for rate limits before issuing the request', async () => {
		const client = new IndexerHttp({
			indexerId: 'test-indexer',
			indexerName: 'Test Indexer',
			baseUrl: 'https://example.com',
			rateLimit: { requests: 1, periodMs: 1000, burst: 0 },
			defaultTimeout: 1000
		});

		const limiter = getRateLimitRegistry().get('test-indexer');
		limiter.recordRequest();

		getHostRateLimiter().setHostConfig('example.com', {
			requests: 100,
			periodMs: 1000,
			burst: 0
		});

		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const controller = new AbortController();

		const requestPromise = client.get('https://example.com/stream', {
			signal: controller.signal
		});
		const rejection = expect(requestPromise).rejects.toThrow('Aborted');

		controller.abort();
		await vi.runAllTimersAsync();

		await rejection;
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('presents the User-Agent a browser solve used for that host', async () => {
		clearSolvedSessions();
		rememberSolvedUserAgent('solved.example', SOLVED_USER_AGENT);

		const client = new IndexerHttp({
			indexerId: 'ua-indexer',
			indexerName: 'UA Indexer',
			baseUrl: 'https://solved.example',
			rateLimit: { requests: 100, periodMs: 1000, burst: 100 },
			defaultTimeout: 1000
		});

		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(new Response('ok', { status: 200 }));

		await client.get('https://solved.example/forum/tracker.php');

		const headers = fetchSpy.mock.calls[0][1]?.headers as Record<string, string>;
		expect(headers['User-Agent']).toBe(SOLVED_USER_AGENT);

		clearSolvedSessions();
		fetchSpy.mockRestore();
	});

	it("sends each mirror the clearance its own solve earned, not the jar's last one", async () => {
		clearSolvedSessions();
		const client = new IndexerHttp({
			indexerId: 'mirror-indexer',
			indexerName: 'Mirror Indexer',
			baseUrl: 'https://mirror-a.example',
			alternateUrls: ['https://mirror-b.example'],
			rateLimit: { requests: 100, periodMs: 1000, burst: 100 },
			defaultTimeout: 1000
		});
		rememberSolvedSession('mirror-a.example', SOLVED_USER_AGENT, [
			{ name: 'cf_clearance', value: 'for-a' }
		]);
		// The last solve (mirror B) left its clearance in the indexer's jar.
		client.setCookie('cf_clearance', 'for-b');
		client.setCookie('session', 'kept');

		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(new Response('ok', { status: 200 }));

		await client.get('https://mirror-a.example/search');

		const headers = fetchSpy.mock.calls[0][1]?.headers as Record<string, string>;
		expect(headers['Cookie']).toContain('cf_clearance=for-a');
		expect(headers['Cookie']).not.toContain('for-b');
		expect(headers['Cookie']).toContain('session=kept');

		client.clearCookies();
		clearSolvedSessions();
		fetchSpy.mockRestore();
	});

	it('tries first the mirror holding a clearance, then the configured order', async () => {
		clearSolvedSessions();
		rememberSolvedSession('mirror-b.example', SOLVED_USER_AGENT, [
			{ name: 'cf_clearance', value: 'for-b' }
		]);
		const client = new IndexerHttp({
			indexerId: 'failover-order-indexer',
			indexerName: 'Failover Order Indexer',
			baseUrl: 'https://mirror-a.example',
			alternateUrls: ['https://mirror-b.example', 'https://mirror-c.example'],
			rateLimit: { requests: 100, periodMs: 1000, burst: 100 },
			defaultTimeout: 1000
		});

		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(new Response('ok', { status: 200 }));

		await client.get('https://mirror-a.example/search/?q=dune');

		expect(String(fetchSpy.mock.calls[0][0])).toBe('https://mirror-b.example/search/?q=dune');
		const headers = fetchSpy.mock.calls[0][1]?.headers as Record<string, string>;
		expect(headers['Cookie']).toContain('cf_clearance=for-b');
		expect(headers['User-Agent']).toBe(SOLVED_USER_AGENT);

		clearSolvedSessions();
		fetchSpy.mockRestore();
	});
});
