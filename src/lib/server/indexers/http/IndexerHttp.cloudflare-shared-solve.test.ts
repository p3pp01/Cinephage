/**
 * Concurrent requests that hit the same Cloudflare challenge must share one
 * browser solve, then replay over plain HTTP with the cookies and User-Agent
 * it stored, instead of each launching a browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const solverFetch = vi.fn();

vi.mock('#lib/server/captcha/index.js', () => ({
	captchaSolverSettingsService: { isEnabled: () => true },
	getCaptchaSolver: () => ({
		isAvailable: () => true,
		waitUntilReady: async () => true,
		fetch: (...args: unknown[]) => solverFetch(...args)
	})
}));

const { IndexerHttp } = await import('./IndexerHttp');
const { clearBrowserSolveCooldowns } = await import('./browser-solve-cooldown.js');
const { clearSolvedSessions } = await import('./browser-session.js');
const { resetHostRateLimiter, resetRateLimitRegistry } = await import('../ratelimit');

const SOLVED_UA = 'Mozilla/5.0 (solved-browser)';

function challengeResponse() {
	return new Response('<html><title>Just a moment...</title></html>', {
		status: 403,
		headers: { server: 'cloudflare' }
	});
}

function solveResult(url: string, success: boolean) {
	return {
		success,
		body: success ? '<html>solved by browser</html>' : '',
		url,
		status: success ? 200 : 0,
		headers: {},
		cookies: success ? [{ name: 'cf_clearance', value: 'granted' }] : [],
		userAgent: success ? SOLVED_UA : '',
		error: success ? undefined : 'Browser fetch error',
		timeMs: 10
	};
}

/** A solver call that stays open until the test releases it. */
function deferredSolve() {
	let release!: (success: boolean) => void;
	solverFetch.mockImplementationOnce(
		(request: { url: string }) =>
			new Promise((resolve) => {
				release = (success) => resolve(solveResult(request.url, success));
			})
	);
	return (success: boolean) => release(success);
}

/** Plain HTTP passes only with the clearance cookie and the UA that earned it. */
function mockSiteFetch() {
	return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init?: RequestInit) => {
		const headers = (init?.headers ?? {}) as Record<string, string>;
		const cleared =
			headers['Cookie']?.includes('cf_clearance=granted') && headers['User-Agent'] === SOLVED_UA;
		return cleared ? new Response('<html>plain http results</html>') : challengeResponse();
	});
}

function createClient(id: string) {
	return new IndexerHttp({
		indexerId: id,
		indexerName: id,
		baseUrl: 'https://cf.example',
		rateLimit: { requests: 100, periodMs: 1000, burst: 100 },
		defaultTimeout: 1000
	});
}

/** Let pending promise callbacks run so concurrent requests reach their wait point. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('IndexerHttp shared Cloudflare solve', () => {
	beforeEach(() => {
		resetRateLimitRegistry();
		resetHostRateLimiter();
		clearBrowserSolveCooldowns();
		clearSolvedSessions();
		solverFetch.mockReset();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		clearBrowserSolveCooldowns();
		clearSolvedSessions();
	});

	it('launches one browser for concurrent requests and replays the rest over plain HTTP', async () => {
		const siteFetch = mockSiteFetch();
		const releaseSolve = deferredSolve();
		const client = createClient('shared-ok');

		const requests = [1, 2, 3].map((i) => client.get(`https://cf.example/search/?q=v${i}`));
		await settle();
		releaseSolve(true);
		const responses = await Promise.all(requests);

		expect(solverFetch).toHaveBeenCalledTimes(1);
		expect(responses.map((r) => r.body)).toEqual([
			'<html>solved by browser</html>',
			'<html>plain http results</html>',
			'<html>plain http results</html>'
		]);

		// The waiters' replays carried what the solve earned.
		const replays = siteFetch.mock.calls.filter(([, init]) => {
			const headers = (init?.headers ?? {}) as Record<string, string>;
			return headers['User-Agent'] === SOLVED_UA;
		});
		expect(replays).toHaveLength(2);
	});

	it('fails the waiters with a failed solve instead of launching a browser each', async () => {
		mockSiteFetch();
		const releaseFirst = deferredSolve();
		solverFetch.mockImplementation(async (request: { url: string }) =>
			solveResult(request.url, true)
		);
		const client = createClient('shared-fail');

		const requests = [1, 2, 3].map((i) => client.get(`https://cf.example/search/?q=v${i}`));
		await settle();
		releaseFirst(false);

		const results = await Promise.allSettled(requests);
		expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
		expect(String((results[1] as PromiseRejectedResult).reason)).toContain(
			'The browser solve for this host just failed'
		);
		expect(solverFetch).toHaveBeenCalledTimes(1);
	});

	it('hands an abandoned solve to one waiter, and the rest wait for it', async () => {
		const siteFetch = mockSiteFetch();
		const releaseFirst = deferredSolve();
		const releaseTakeover = deferredSolve();
		const client = createClient('shared-abandoned');

		// The first request's own caller gives up mid-solve (an early exit).
		const controller = new AbortController();
		const first = client.get('https://cf.example/search/?q=first', {
			signal: controller.signal
		});
		await settle();
		const waiters = [2, 3, 4].map((i) => client.get(`https://cf.example/search/?q=v${i}`));
		await settle();
		controller.abort();
		releaseFirst(false);

		await expect(first).rejects.toThrow('Aborted');
		await settle();
		// One waiter took the solve over; the other two wait for it.
		expect(solverFetch).toHaveBeenCalledTimes(2);

		releaseTakeover(true);
		const responses = await Promise.all(waiters);
		expect(responses.map((r) => r.body).sort()).toEqual([
			'<html>plain http results</html>',
			'<html>plain http results</html>',
			'<html>solved by browser</html>'
		]);
		expect(solverFetch).toHaveBeenCalledTimes(2);
		expect(siteFetch).toHaveBeenCalled();
	});

	it('stops waiting when the waiting request is aborted', async () => {
		mockSiteFetch();
		const releaseSolve = deferredSolve();
		const client = createClient('shared-abort');

		const first = client.get('https://cf.example/search/?q=first');
		const controller = new AbortController();
		const second = client.get('https://cf.example/search/?q=second', {
			signal: controller.signal
		});
		await settle();
		controller.abort();

		await expect(second).rejects.toThrow('Aborted');
		releaseSolve(true);
		await expect(first).resolves.toMatchObject({ status: 200 });
		expect(solverFetch).toHaveBeenCalledTimes(1);
	});

	it('stops sharing a solve that never settles, so later requests solve on their own', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
		try {
			mockSiteFetch();
			deferredSolve(); // never released: the browser call hangs
			solverFetch.mockImplementationOnce(async (request: { url: string }) =>
				solveResult(request.url, true)
			);
			const client = createClient('shared-stuck');

			void client.get('https://cf.example/search/?q=stuck').catch(() => {});
			await vi.advanceTimersByTimeAsync(20);
			expect(solverFetch).toHaveBeenCalledTimes(1);

			// Past the stuck solve's worst case (two 60s browser budgets plus grace).
			await vi.advanceTimersByTimeAsync(151_000);

			const later = client.get('https://cf.example/search/?q=later');
			await expect(later).resolves.toMatchObject({ body: '<html>solved by browser</html>' });
			expect(solverFetch).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});
});
