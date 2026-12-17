/**
 * Per-host browser-session memo for Cloudflare solves.
 *
 * A solve produces a pair, not a cookie: the `cf_clearance` cookie and the
 * User-Agent that earned it. Cloudflare issues the clearance to the client
 * that passed the challenge, so the two travel together. Keeping only the
 * cookie throws the solve away: the next request looks like a different
 * client, gets challenged again, and pays for another browser launch.
 *
 * Prowlarr keeps the same memo (`IndexerProxies/FlareSolverr`: the solved UA is
 * cached per host and injected in `PreRequest`), and Jackett lets
 * FlareSolverrSharp's `ClearanceHandler` carry it inside the handler. One memo,
 * used by both `IndexerHttp` and `AuthManager`, is what stops the two paths
 * from solving the same host independently.
 *
 * A pair lives as long as its clearance cookie says, capped at
 * MAX_SESSION_TTL_MS. Measured on 1337x and kickasstorrents, the clearance
 * lasts a year, while a solve costs 30-90s of browser time. Once the server
 * enables persistence (`enableSolvedSessionPersistence`), pairs that carry a
 * clearance survive restarts. Without that, every restart and every idle half
 * hour cost one solve per host. A pair the site no longer honours costs what
 * not keeping it would: the request is challenged, solved again, and the new
 * pair replaces it.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createChildLogger } from '#lib/logging/index.js';

const logger = createChildLogger({ module: 'BrowserSession' });

/** Lifetime of a pair whose solve left no clearance cookie to read it from. */
const DEFAULT_TTL_MS = 30 * 60 * 1000;
/** Upper bound on a pair's lifetime, whatever the cookie claims. */
const MAX_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** The only cookie kept with a pair: the one bound to its User-Agent. */
const CLEARANCE_COOKIE = 'cf_clearance';

/** A cookie as a browser solve reports it (Playwright's shape). */
export interface SolvedCookie {
	name: string;
	value?: string;
	/** Unix time in seconds; -1 or absent for a session cookie. */
	expires?: number;
}

interface SolvedSession {
	userAgent: string;
	solvedAt: number;
	expiresAt: number;
	/** The clearance this User-Agent earned, when the solve reported one. */
	clearance?: string;
}

interface PersistedFile {
	version: 1;
	sessions: Record<string, SolvedSession>;
}

const sessions = new Map<string, SolvedSession>();
let persistPath: string | null = null;

function normaliseHost(host: string): string {
	return host
		.trim()
		.toLowerCase()
		.replace(/^www\./, '');
}

/** Host of a URL, or undefined when the URL cannot be parsed. */
export function hostOf(url: string | undefined | null): string | undefined {
	if (!url) return undefined;
	try {
		return normaliseHost(new URL(url).hostname);
	} catch {
		return undefined;
	}
}

function isLive(entry: SolvedSession, now: number): boolean {
	return now < entry.expiresAt;
}

/**
 * Record a solve against this host: the User-Agent it used and, when the solve
 * reported one, the clearance cookie it earned. A solve without a clearance
 * drops any clearance kept from an earlier solve, since that one belongs to a
 * different User-Agent.
 */
export function rememberSolvedSession(
	host: string,
	userAgent?: string | null,
	cookies: readonly SolvedCookie[] = [],
	now: number = Date.now()
): void {
	if (!host || !userAgent) return;

	const clearance = cookies.find((cookie) => cookie.name === CLEARANCE_COOKIE && cookie.value);
	const cookieExpiresAt =
		clearance?.expires !== undefined && clearance.expires > 0
			? clearance.expires * 1000
			: undefined;
	const expiresAt = clearance
		? Math.min(cookieExpiresAt ?? now + DEFAULT_TTL_MS, now + MAX_SESSION_TTL_MS)
		: now + DEFAULT_TTL_MS;

	sessions.set(normaliseHost(host), {
		userAgent,
		solvedAt: now,
		expiresAt,
		clearance: clearance?.value
	});
	persist(now);
}

/**
 * Record the User-Agent a browser solve used against this host, for callers
 * whose solve keeps its cookies elsewhere.
 */
export function rememberSolvedUserAgent(host: string, userAgent?: string | null): void {
	rememberSolvedSession(host, userAgent);
}

function liveSession(host: string, now: number): SolvedSession | undefined {
	const key = normaliseHost(host);
	const entry = sessions.get(key);
	if (!entry) return undefined;
	if (!isLive(entry, now)) {
		sessions.delete(key);
		return undefined;
	}
	return entry;
}

/**
 * The User-Agent to present to this host, or undefined when nothing has been
 * solved for it (or the solve has gone stale).
 */
export function getSolvedUserAgent(host: string, now: number = Date.now()): string | undefined {
	return liveSession(host, now)?.userAgent;
}

/**
 * The clearance cookie earned together with this host's solved User-Agent, as
 * name/value pairs to send with it. Empty when there is none.
 */
export function getSolvedCookies(host: string, now: number = Date.now()): Record<string, string> {
	const clearance = liveSession(host, now)?.clearance;
	return clearance ? { [CLEARANCE_COOKIE]: clearance } : {};
}

/**
 * Keep pairs that carry a clearance in `path` across restarts, and load the
 * ones saved there that are still live. Called once at server start; until
 * then (and in tests) the memo stays in memory.
 */
export function enableSolvedSessionPersistence(path: string, now: number = Date.now()): void {
	persistPath = path;
	let loaded = 0;
	try {
		const file = JSON.parse(readFileSync(path, 'utf8')) as Partial<PersistedFile>;
		for (const [host, entry] of Object.entries(file.sessions ?? {})) {
			if (
				typeof entry?.userAgent === 'string' &&
				typeof entry.expiresAt === 'number' &&
				isLive(entry, now) &&
				!sessions.has(host)
			) {
				sessions.set(host, entry);
				loaded++;
			}
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
			logger.warn(
				{ path, error: error instanceof Error ? error.message : String(error) },
				'Could not read saved Cloudflare sessions; starting without them'
			);
		}
	}
	if (loaded > 0) {
		logger.info({ path, sessions: loaded }, 'Restored saved Cloudflare sessions');
	}
}

/** Write the live pairs that carry a clearance. Best effort: a failure only costs a solve. */
function persist(now: number): void {
	if (!persistPath) return;
	const saved: Record<string, SolvedSession> = {};
	for (const [host, entry] of sessions) {
		if (entry.clearance && isLive(entry, now)) saved[host] = entry;
	}
	const body: PersistedFile = { version: 1, sessions: saved };
	const tmp = `${persistPath}.tmp`;
	try {
		mkdirSync(dirname(persistPath), { recursive: true });
		writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
		renameSync(tmp, persistPath);
	} catch (error) {
		logger.warn(
			{ path: persistPath, error: error instanceof Error ? error.message : String(error) },
			'Could not save Cloudflare sessions'
		);
	}
}

/** Test seam: drop every memo and stop persisting. */
export function clearSolvedSessions(): void {
	sessions.clear();
	persistPath = null;
}
