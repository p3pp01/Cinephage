/**
 * Unified HTTP Service for Indexers
 *
 * Single HTTP layer with:
 * - Automatic retry with exponential backoff
 * - Rate limiting (per-indexer and per-host)
 * - Cloudflare challenge solving (transparent, automatic)
 * - Cookie management
 * - Request/response logging
 *
 * This replaces the inconsistent mix of raw fetch() calls
 * throughout the codebase with a single, reliable HTTP layer.
 */

import { INDEXER_USER_AGENT } from './userAgent.js';
import { createChildLogger } from '#lib/logging/index.js';
import { isCloudflareProtected, CloudflareProtectedError } from './CloudflareDetection';
import {
	getSolvedCookies,
	getSolvedUserAgent,
	hostOf,
	rememberSolvedSession
} from './browser-session.js';
import {
	browserSolveCooldownUntil,
	recordBrowserSolveFailure,
	recordBrowserSolveSuccess
} from './browser-solve-cooldown.js';
import {
	RetryPolicy,
	isRetryableStatusCode,
	isRetryableNetworkError,
	parseRetryAfter,
	type RetryConfig
} from './RetryPolicy';
import { getRateLimitRegistry, getHostRateLimiter } from '../ratelimit';
import { DEFAULT_RATE_LIMIT, type RateLimitConfig } from '../ratelimit/types';
import { captchaSolverSettingsService, getCaptchaSolver } from '#lib/server/captcha/index.js';
import { CloudflareBypassError } from '#lib/errors/index.js';
import { CookieStore } from '../auth/CookieStore';
import { decodeBuffer } from './EncodingUtils';

/** HTTP request options */
export interface HttpRequestOptions {
	/** HTTP method (default: GET) */
	method?: 'GET' | 'POST';
	/** Request headers */
	headers?: Record<string, string>;
	/** Request body (for POST) */
	body?: string | URLSearchParams;
	/** Follow redirects (default: true) */
	followRedirects?: boolean;
	/** Request timeout in ms (default: 30000) */
	timeout?: number;
	/** Optional abort signal */
	signal?: AbortSignal;
	/** Skip rate limiting for this request */
	skipRateLimiting?: boolean;
}

/** Internal request options with defaults applied */
interface ResolvedHttpOptions {
	method: 'GET' | 'POST';
	headers: Record<string, string>;
	body?: string | URLSearchParams;
	followRedirects: boolean;
	timeout: number;
	signal?: AbortSignal;
}

/** HTTP response */
export interface HttpResponse {
	/** Response body as text */
	body: string;
	/** HTTP status code */
	status: number;
	/** Response headers */
	headers: Headers;
	/** Final URL after redirects */
	url: string;
}

/** Indexer HTTP client configuration */
export interface IndexerHttpConfig {
	/** Indexer ID for logging/tracking */
	indexerId: string;
	/** Indexer name for logging */
	indexerName: string;
	/** Base URL */
	baseUrl: string;
	/** Alternate/fallback URLs */
	alternateUrls?: string[];
	/** Default User-Agent */
	userAgent?: string;
	/** Rate limit configuration */
	rateLimit?: RateLimitConfig;
	/** Retry configuration */
	retry?: RetryConfig;
	/** Default request timeout in ms */
	defaultTimeout?: number;
	/** Response encoding (default: UTF-8) */
	encoding?: string;
}

/** Cookie jar per indexer */
const cookieJars = new Map<string, Map<string, string>>();

/**
 * How a shared browser solve ended, for the requests waiting on it:
 * - `solved`: cookies and User-Agent are stored; replay over plain HTTP.
 * - `failed`: the browser tried this host and failed. Another browser right
 *   away would most likely fail the same way, so waiters fail too.
 * - `abandoned`: the solve ended without an answer about the host - its own
 *   request was cancelled, or it hung past its worst case. One waiter takes
 *   the solve over and the others wait for that one.
 */
type SharedSolveOutcome = 'solved' | 'failed' | 'abandoned';

/**
 * Browser solves in progress, per host. A search fans out into several
 * variants at once, and each used to hit the challenge and launch its own
 * browser for the same host. The first one now solves; the others wait for it
 * and replay over plain HTTP with the cookies and User-Agent it stored. Never
 * rejects.
 */
const inFlightBrowserSolves = new Map<string, Promise<SharedSolveOutcome>>();

/**
 * Slack past a solve's own worst case (queueing for a browser slot, then its
 * timeout budget) before a solve that never settled stops being shared.
 */
const SHARED_SOLVE_GRACE_MS = 30_000;

/** Wait for another request's browser solve, giving up when our own request is aborted. */
function waitForSharedSolve(
	solve: Promise<SharedSolveOutcome>,
	signal?: AbortSignal
): Promise<SharedSolveOutcome> {
	if (!signal) return solve;
	if (signal.aborted) return Promise.reject(new Error('Aborted'));
	return new Promise<SharedSolveOutcome>((resolve, reject) => {
		const onAbort = () => reject(new Error('Aborted'));
		signal.addEventListener('abort', onAbort, { once: true });
		void solve.then((outcome) => {
			signal.removeEventListener('abort', onAbort);
			resolve(outcome);
		});
	});
}

/**
 * Unified HTTP client for indexer requests.
 *
 * Features:
 * - Automatic Cloudflare solving (transparent to caller)
 * - Rate limiting with per-host tracking
 * - Retry with exponential backoff
 * - Cookie persistence per indexer
 * - Failover to alternate URLs
 */
export class IndexerHttp {
	private readonly config: Required<IndexerHttpConfig>;
	private readonly retryPolicy: RetryPolicy;
	private readonly log: ReturnType<typeof createChildLogger>;
	private readonly allUrls: string[];

	constructor(config: IndexerHttpConfig) {
		this.config = {
			indexerId: config.indexerId,
			indexerName: config.indexerName,
			baseUrl: config.baseUrl.replace(/\/$/, ''),
			alternateUrls: config.alternateUrls?.map((u) => u.replace(/\/$/, '')) ?? [],
			userAgent: config.userAgent ?? INDEXER_USER_AGENT,
			rateLimit: config.rateLimit ?? DEFAULT_RATE_LIMIT,
			retry: config.retry ?? { maxRetries: 2, initialDelayMs: 1000 },
			defaultTimeout: config.defaultTimeout ?? 30000,
			encoding: config.encoding ?? 'UTF-8'
		};

		this.log = createChildLogger({
			module: 'IndexerHttp',
			indexer: config.indexerName,
			indexerId: config.indexerId
		});

		this.retryPolicy = new RetryPolicy(this.config.retry);

		// Build URL list for failover
		this.allUrls = [this.config.baseUrl, ...this.config.alternateUrls];

		// Initialize cookie jar for this indexer
		if (!cookieJars.has(config.indexerId)) {
			cookieJars.set(config.indexerId, new Map());
		}
	}

	/**
	 * Make a GET request.
	 */
	async get(
		url: string,
		options: Omit<HttpRequestOptions, 'method' | 'body'> = {}
	): Promise<HttpResponse> {
		return this.request(url, { ...options, method: 'GET' });
	}

	/**
	 * Make a POST request.
	 */
	async post(
		url: string,
		body: string | URLSearchParams,
		options: Omit<HttpRequestOptions, 'method' | 'body'> = {}
	): Promise<HttpResponse> {
		return this.request(url, { ...options, method: 'POST', body });
	}

	/**
	 * Make an HTTP request with full options.
	 */
	async request(url: string, options: HttpRequestOptions = {}): Promise<HttpResponse> {
		const {
			method = 'GET',
			headers = {},
			body,
			followRedirects = true,
			timeout = this.config.defaultTimeout,
			signal,
			skipRateLimiting = false
		} = options;

		// Apply rate limiting
		if (!skipRateLimiting) {
			await this.waitForRateLimit(url, signal);
		}

		// Try request with failover
		return this.requestWithFailover(url, {
			method,
			headers,
			body,
			followRedirects,
			timeout,
			signal
		});
	}

	/**
	 * Execute request with failover to alternate URLs.
	 */
	private async requestWithFailover(
		url: string,
		options: ResolvedHttpOptions
	): Promise<HttpResponse> {
		const errors: string[] = [];

		for (const [index, base] of this.failoverOrder(url).entries()) {
			const target =
				base === this.config.baseUrl ? url : this.replaceBaseUrl(url, this.config.baseUrl, base);
			const isPrimaryUrl = target === url;

			try {
				if (index > 0) {
					this.log.debug({ altUrl: target }, 'Trying alternate URL');
					await this.delay(500); // Small delay before failover
				}

				const response = await this.executeSingleRequest(target, options);
				if (!isPrimaryUrl) this.log.info({ altUrl: target }, 'Alternate URL succeeded');
				return response;
			} catch (error) {
				if (error instanceof Error && error.message === 'Aborted') {
					throw error;
				}

				const message = error instanceof Error ? error.message : String(error);
				errors.push(`${target}: ${message}`);
				this.log.debug(
					{ url: target, error: message },
					index === 0 ? 'Primary URL failed' : 'Alternate URL failed'
				);
			}
		}

		throw new Error(`All URLs failed: ${errors.join('; ')}`);
	}

	/**
	 * Base URLs in the order to try them for `url`. Mirrors holding a Cloudflare
	 * clearance go first: on a mirror without one every request waits for a
	 * browser solve (a minute, and it may fail) before failing over, while a
	 * cleared mirror answers over plain HTTP. Otherwise the configured order.
	 */
	private failoverOrder(url: string): string[] {
		const bases = [this.config.baseUrl, ...this.config.alternateUrls];
		if (!url.startsWith(this.config.baseUrl)) return bases;

		const hasClearance = (base: string) => {
			const host = hostOf(base);
			return host !== undefined && Object.keys(getSolvedCookies(host)).length > 0;
		};
		const cleared = bases.filter(hasClearance);
		if (cleared.length === 0 || hasClearance(this.config.baseUrl)) return bases;
		return [...cleared, ...bases.filter((base) => !hasClearance(base))];
	}

	/**
	 * Execute a single request with retry logic.
	 */
	private async executeSingleRequest(
		url: string,
		options: ResolvedHttpOptions
	): Promise<HttpResponse> {
		// Build request headers
		const requestHeaders = this.buildRequestHeaders(url, options.headers);

		// Try with retry policy
		const { result } = await this.retryPolicy.execute(
			async () => this.doFetch(url, options, requestHeaders),
			(error) => this.shouldRetry(error)
		);
		return result;
	}

	/**
	 * Perform the actual fetch.
	 */
	private async doFetch(
		url: string,
		options: ResolvedHttpOptions,
		headers: Record<string, string>,
		skipCaptchaSolver = false,
		afterSharedSolve = false
	): Promise<HttpResponse> {
		if (options.signal?.aborted) {
			throw new Error('Aborted');
		}

		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), options.timeout);
		const abortListener = () => controller.abort();
		options.signal?.addEventListener('abort', abortListener, { once: true });

		let captchaSolverAvailable = false;

		try {
			const response = await fetch(url, {
				method: options.method,
				headers,
				body: options.body?.toString(),
				redirect: options.followRedirects ? 'follow' : 'manual',
				signal: controller.signal
			});

			// Get raw buffer and decode with proper encoding
			const arrayBuffer = await response.arrayBuffer();
			const buffer = Buffer.from(arrayBuffer);
			const { text: body } = decodeBuffer(buffer, this.config.encoding);

			// Check for Cloudflare challenge
			if (isCloudflareProtected(response.status, response.headers, body)) {
				const host = new URL(url).hostname;

				// Try browser fetch if available (bypasses TLS fingerprinting)
				if (!skipCaptchaSolver) {
					const captchaSolver = getCaptchaSolver();
					const captchaEnabled = captchaSolverSettingsService.isEnabled();

					if (!captchaEnabled) {
						this.log.info({ url, host }, 'Cloudflare detected, captcha solver disabled');
						throw new CloudflareProtectedError(host, response.status);
					}

					// A host whose solves keep failing does not get another browser
					// until its cool-down ends: report the challenge at once, so the
					// indexer health tracker backs the indexer off too.
					const cooldownUntil = browserSolveCooldownUntil(host);
					if (cooldownUntil !== undefined) {
						this.log.debug(
							{ url, host, cooldownUntil: new Date(cooldownUntil).toISOString() },
							'Cloudflare detected, browser solves for this host are cooling down'
						);
						throw new CloudflareProtectedError(host, response.status);
					}

					// A restart leaves the availability probe running for a couple of
					// seconds; wait for it rather than reporting "no solver" to a
					// challenge that arrived first.
					captchaSolverAvailable =
						captchaSolver.isAvailable() || (await captchaSolver.waitUntilReady());
					const solveKey = hostOf(url) ?? host;
					// Wait while another request's solve runs for this host. When that
					// solve is abandoned, every waiter wakes at once: the first to run
					// registers its own solve below, synchronously, and the others find
					// it here and wait again, so only one browser takes over.
					let sharedSolve = afterSharedSolve ? undefined : inFlightBrowserSolves.get(solveKey);
					while (captchaSolverAvailable && sharedSolve) {
						this.log.info(
							{ url, host },
							'Cloudflare detected, waiting for the browser solve already running for this host'
						);
						const outcome = await waitForSharedSolve(sharedSolve, options.signal);
						if (outcome === 'solved') {
							// Replay once over plain HTTP. Headers are rebuilt so they carry
							// the cookies and User-Agent the shared solve just stored.
							return await this.doFetch(
								url,
								options,
								this.buildRequestHeaders(url, options.headers),
								skipCaptchaSolver,
								true
							);
						}
						if (outcome === 'failed') {
							this.log.debug(
								{ url, host },
								'The browser solve this request waited for failed; not launching another'
							);
							throw new CloudflareBypassError(
								host,
								'The browser solve for this host just failed',
								'cloudflare'
							);
						}
						// Abandoned. If the host's cool-down started meanwhile, report
						// the challenge instead of launching another browser.
						if (browserSolveCooldownUntil(host) !== undefined) {
							throw new CloudflareProtectedError(host, response.status);
						}
						sharedSolve = inFlightBrowserSolves.get(solveKey);
					}

					if (captchaSolverAvailable) {
						this.log.info({ url, host }, 'Cloudflare detected, fetching through browser');
						const solveStartedAt = Date.now();

						let settleSolve: (outcome: SharedSolveOutcome) => void = () => {};
						const solve = new Promise<SharedSolveOutcome>((resolve) => (settleSolve = resolve));
						inFlightBrowserSolves.set(solveKey, solve);
						// Anything that ends the solve without an answer about the host
						// (our caller's abort, an unexpected throw) leaves it abandoned.
						let outcome: SharedSolveOutcome = 'abandoned';

						// A browser call can hang past its own budget (seen live on 1337x.to).
						// Left registered, that solve would capture every later request for
						// the host until restart; after its worst case it stops being shared
						// and its waiters fall back to solving on their own.
						const browserTimeoutSeconds = Math.max(options.timeout / 1000, 60);
						const releaseStuckSolve = setTimeout(
							() => {
								if (inFlightBrowserSolves.get(solveKey) === solve) {
									inFlightBrowserSolves.delete(solveKey);
								}
								settleSolve('abandoned');
							},
							2 * browserTimeoutSeconds * 1000 + SHARED_SOLVE_GRACE_MS
						);
						releaseStuckSolve.unref?.();

						try {
							// Fetch directly through the browser - this bypasses JA3/TLS fingerprinting
							// that prevents Node.js fetch from working even with valid cookies
							const fetchResult = await captchaSolver.fetch({
								url,
								method: options.method,
								body: options.body?.toString(),
								timeout: browserTimeoutSeconds,
								signal: options.signal,
								// Inject stored session cookies so the browser request is
								// authenticated (e.g. tracker auth cookies from AuthManager).
								cookies: CookieStore.toPlaywrightCookies(
									Object.fromEntries(this.getCookieJar()),
									host
								)
							});

							if (fetchResult.success) {
								recordBrowserSolveSuccess(host);
								this.log.info(
									{
										host,
										status: fetchResult.status,
										bodyLength: fetchResult.body.length,
										timeMs: fetchResult.timeMs
									},
									'Browser fetch succeeded'
								);

								// Keep what the solve actually earned: its cookies (a fresh
								// clearance is minted for this path) and the UA it used.
								// Without this the next request starts from the challenge
								// again and pays for another browser launch.
								const solvedCookies = fetchResult.cookies ?? [];
								rememberSolvedSession(host, fetchResult.userAgent, solvedCookies);
								for (const cookie of solvedCookies) {
									if (cookie?.name) this.setCookie(cookie.name, cookie.value ?? '');
								}
								if (solvedCookies.length > 0) {
									this.log.debug(
										{ host, cookieNames: solvedCookies.map((cookie) => cookie.name) },
										'Stored cookies from browser solve'
									);
								}
								outcome = 'solved';

								const responseHeaders = new Headers();
								if (fetchResult.headers) {
									for (const [key, value] of Object.entries(fetchResult.headers)) {
										if (value !== undefined) {
											responseHeaders.set(key, value);
										}
									}
								}

								// Return the browser-fetched response
								return {
									body: fetchResult.body,
									status: fetchResult.status,
									headers: responseHeaders,
									url: fetchResult.url
								};
							}

							// Browser fetch failed. A solve cut off by the search timeout
							// counts against the host as well (see browser-solve-cooldown).
							const counted = recordBrowserSolveFailure(host, solveStartedAt);
							const cooldownStarted = browserSolveCooldownUntil(host);
							if (counted && cooldownStarted !== undefined) {
								this.log.warn(
									{ host, cooldownUntil: new Date(cooldownStarted).toISOString() },
									'Browser solves keep failing for this host; pausing them'
								);
							}

							if (!options.signal?.aborted) outcome = 'failed';

							if (options.signal?.aborted) {
								// The caller's abort (early-exit sibling or search
								// timeout) closed the browser mid-solve. Classify as a
								// clean cancellation so it is neither retried, recorded
								// as a bypass failure, nor logged as a warning.
								this.log.debug({ host, error: fetchResult.error }, 'Browser fetch cancelled');
								throw new Error('Aborted');
							}

							this.log.warn(
								{
									host,
									error: fetchResult.error
								},
								'Browser fetch failed'
							);

							throw new CloudflareBypassError(
								host,
								fetchResult.error ?? 'Browser fetch failed',
								'cloudflare'
							);
						} finally {
							// Release waiters only now: on success the cookies and UA are stored.
							clearTimeout(releaseStuckSolve);
							if (inFlightBrowserSolves.get(solveKey) === solve) {
								inFlightBrowserSolves.delete(solveKey);
							}
							settleSolve(outcome);
						}
					}
				}

				// Captcha solver not available or already tried, throw original error.
				// Log why: an unsolved challenge used to surface as a bare
				// "Cloudflare protection detected" with nothing to diagnose.
				this.log.warn(
					{ host, skipCaptchaSolver, solverAvailable: captchaSolverAvailable },
					'Cloudflare challenge left unsolved'
				);
				throw new CloudflareProtectedError(host, response.status);
			}

			// Check for HTTP errors
			if (!response.ok) {
				throw new HttpError(response.status, response.statusText, response.headers);
			}

			// Record successful request for rate limiting
			this.recordRequest(url);

			return {
				body,
				status: response.status,
				headers: response.headers,
				url: response.url
			};
		} finally {
			clearTimeout(timeoutId);
			options.signal?.removeEventListener('abort', abortListener);
		}
	}

	/**
	 * Build request headers including cookies and User-Agent.
	 */
	private buildRequestHeaders(
		url: string,
		additionalHeaders: Record<string, string>
	): Record<string, string> {
		const headers: Record<string, string> = {};

		// A solve leaves behind both cookies and the User-Agent that passed the
		// challenge. Presenting the cookies under a different UA is how the solve
		// gets spent and then thrown away, so the memo wins over the shared
		// constant for any host we have solved.
		const solvedHost = hostOf(url);
		const solvedUserAgent = solvedHost ? getSolvedUserAgent(solvedHost) : undefined;
		headers['User-Agent'] = solvedUserAgent ?? this.config.userAgent;

		// Build cookie header from indexer cookies. The jar is per indexer, not per
		// host, so mirrors overwrite each other's clearance in it: the clearance
		// earned with this host's solved User-Agent wins. It also outlives a
		// restart, which the jar does not.
		const cookieJar = new Map(this.getCookieJar());
		if (solvedHost) {
			for (const [name, value] of Object.entries(getSolvedCookies(solvedHost))) {
				cookieJar.set(name, value);
			}
		}
		const cookies: string[] = [];
		for (const [name, value] of cookieJar) {
			cookies.push(`${name}=${value}`);
		}

		if (cookies.length > 0) {
			headers['Cookie'] = cookies.join('; ');
		}

		// Add additional headers
		for (const [key, value] of Object.entries(additionalHeaders)) {
			const lowerKey = key.toLowerCase();
			if (lowerKey === 'cookie') {
				// Merge with existing cookies
				headers['Cookie'] = headers['Cookie'] ? `${headers['Cookie']}; ${value}` : value;
			} else {
				headers[key] = value;
			}
		}

		return headers;
	}

	/**
	 * Wait for rate limit if needed.
	 */
	private async waitForRateLimit(url: string, signal?: AbortSignal): Promise<void> {
		// Check indexer-level rate limit
		const indexerLimiter = getRateLimitRegistry().get(this.config.indexerId);
		const indexerWait = indexerLimiter.getWaitTime();
		if (indexerWait > 0) {
			this.log.debug({ waitMs: indexerWait }, 'Rate limited by indexer');
			await this.delayWithSignal(indexerWait, signal);
		}

		// Check host-level rate limit
		const host = new URL(url).hostname;
		const hostLimiter = getHostRateLimiter().getLimiterForHost(host);
		const hostWait = hostLimiter.getWaitTime();
		if (hostWait > 0) {
			this.log.debug({ host, waitMs: hostWait }, 'Rate limited by host');
			await this.delayWithSignal(hostWait, signal);
		}
	}

	private async delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
		if (signal?.aborted) {
			throw new Error('Aborted');
		}

		await new Promise<void>((resolve, reject) => {
			const onAbort = () => {
				clearTimeout(timeoutId);
				reject(new Error('Aborted'));
			};

			const timeoutId = setTimeout(() => {
				signal?.removeEventListener('abort', onAbort);
				resolve();
			}, ms);

			signal?.addEventListener('abort', onAbort, { once: true });
		});
	}

	/**
	 * Record a successful request for rate limiting.
	 */
	private recordRequest(url: string): void {
		getRateLimitRegistry().get(this.config.indexerId).recordRequest();
		getHostRateLimiter().recordRequest(url);
	}

	/**
	 * Determine if an error should be retried.
	 */
	private shouldRetry(error: unknown): {
		shouldRetry: boolean;
		suggestedDelayMs?: number;
		reason: string;
	} {
		// A managed challenge does not clear in three seconds. Retrying it two
		// more times only multiplies the requests that triggered the block, and
		// when the captcha solver is enabled each retry can launch another
		// browser. Let the caller decide when to come back.
		if (error instanceof CloudflareProtectedError) {
			return {
				shouldRetry: false,
				reason: 'Cloudflare challenge (retrying would deepen the block)'
			};
		}

		// Don't retry CloudflareBypassError - captcha solver already tried
		if (error instanceof CloudflareBypassError) {
			return {
				shouldRetry: false,
				reason: 'Cloudflare bypass already attempted'
			};
		}

		// Retry on network errors
		if (error instanceof Error && error.message === 'Aborted') {
			return {
				shouldRetry: false,
				reason: 'Request aborted'
			};
		}

		if (isRetryableNetworkError(error)) {
			return { shouldRetry: true, reason: 'Network error' };
		}

		// Retry on certain HTTP errors
		if (error instanceof HttpError) {
			if (isRetryableStatusCode(error.status)) {
				return {
					shouldRetry: true,
					suggestedDelayMs: parseRetryAfter(error.headers),
					reason: `HTTP ${error.status}`
				};
			}
		}

		return { shouldRetry: false, reason: 'Non-retryable error' };
	}

	/**
	 * Get the cookie jar for this indexer.
	 */
	private getCookieJar(): Map<string, string> {
		return cookieJars.get(this.config.indexerId)!;
	}

	/**
	 * Set a cookie in the indexer's cookie jar.
	 */
	setCookie(name: string, value: string): void {
		this.getCookieJar().set(name, value);
	}

	/**
	 * Set multiple cookies.
	 */
	setCookies(cookies: Record<string, string>): void {
		const jar = this.getCookieJar();
		for (const [name, value] of Object.entries(cookies)) {
			jar.set(name, value);
		}
	}

	/**
	 * Get a cookie from the jar.
	 */
	getCookie(name: string): string | undefined {
		return this.getCookieJar().get(name);
	}

	/**
	 * Get all cookies as a header string.
	 */
	getCookieHeader(): string {
		const jar = this.getCookieJar();
		return Array.from(jar.entries())
			.map(([name, value]) => `${name}=${value}`)
			.join('; ');
	}

	/**
	 * Clear all cookies for this indexer.
	 */
	clearCookies(): void {
		this.getCookieJar().clear();
	}

	/**
	 * Remove this indexer's cookie jar from the global map.
	 * Call this when an indexer is deleted to prevent memory leaks.
	 */
	destroy(): void {
		cookieJars.delete(this.config.indexerId);
	}

	/**
	 * Parse Set-Cookie headers and store cookies.
	 */
	parseAndStoreCookies(headers: Headers): void {
		const setCookies = headers.getSetCookie?.() ?? [];
		for (const setCookie of setCookies) {
			const match = setCookie.match(/^([^=]+)=([^;]*)/);
			if (match) {
				this.setCookie(match[1], match[2]);
			}
		}
	}

	/**
	 * Replace base URL for failover.
	 */
	private replaceBaseUrl(url: string, oldBase: string, newBase: string): string {
		return url.replace(oldBase, newBase);
	}

	/**
	 * Utility delay.
	 */
	private delay(ms: number): Promise<void> {
		return new Promise((resolve) => setTimeout(resolve, ms));
	}
}

/**
 * Error thrown for HTTP failures.
 */
export class HttpError extends Error {
	constructor(
		public readonly status: number,
		public readonly statusText: string,
		public readonly headers: Headers
	) {
		super(`HTTP ${status}: ${statusText}`);
		this.name = 'HttpError';
	}
}

/**
 * Factory to create IndexerHttp instances.
 */
export function createIndexerHttp(config: IndexerHttpConfig): IndexerHttp {
	return new IndexerHttp(config);
}

/**
 * Remove a cookie jar for a deleted indexer.
 * Call this when an indexer is permanently removed.
 */
export function cleanupIndexerCookies(indexerId: string): void {
	cookieJars.delete(indexerId);
}

/**
 * Get count of active cookie jars (for debugging/monitoring).
 */
export function getCookieJarCount(): number {
	return cookieJars.size;
}
