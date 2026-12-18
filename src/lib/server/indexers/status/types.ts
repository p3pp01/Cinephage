/**
 * Status and health tracking types.
 */

/** Indexer health status */
export type HealthStatus = 'healthy' | 'warning' | 'failing' | 'disabled';

/** Why an indexer is currently auto-disabled */
export type DisabledReason = 'consecutive_failures' | 'quota_exceeded' | 'rate_limited' | 'manual';

/** Single failure record */
export interface FailureRecord {
	timestamp: Date;
	message: string;
	requestUrl?: string;
}

/** Indexer status snapshot */
export interface IndexerStatus {
	indexerId: string;

	/** Whether the indexer is enabled by user */
	isEnabled: boolean;

	/** Whether the indexer is disabled due to failures */
	isDisabled: boolean;

	/** When the indexer was auto-disabled */
	disabledAt?: Date;

	/** When the indexer can be retried */
	disabledUntil?: Date;

	/** Why the indexer is currently auto-disabled, if it is */
	disabledReason?: DisabledReason;

	/** Overall health assessment */
	health: HealthStatus;

	/** Consecutive failure count */
	consecutiveFailures: number;

	/** Last N failures for debugging */
	recentFailures: FailureRecord[];

	/** Last successful request */
	lastSuccess?: Date;

	/** Last failed request */
	lastFailure?: Date;

	/** Total request count (since startup) */
	totalRequests: number;

	/** Total failure count (since startup) */
	totalFailures: number;

	/** Average response time (ms) */
	avgResponseTime?: number;

	/** Priority (from config) */
	priority: number;
}

/** Status tracker configuration */
export interface StatusTrackerConfig {
	/** Failures before auto-disable */
	failuresBeforeDisable: number;
	/** Maximum recent failures to keep */
	maxRecentFailures: number;
	/** Base backoff time (ms) */
	baseBackoffMs: number;
	/** Maximum backoff time (ms) */
	maxBackoffMs: number;
	/** Backoff multiplier */
	backoffMultiplier: number;
	/** Minimum time between consecutive-failure increments (ms) */
	minFailureIncrementIntervalMs: number;
}

function parsePositiveIntEnv(name: string, fallback: number): number {
	const value = process.env[name];
	if (!value) return fallback;
	const parsed = Number(value);
	if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
	return Math.round(parsed);
}

/** Default configuration */
export const DEFAULT_STATUS_CONFIG: StatusTrackerConfig = {
	failuresBeforeDisable: parsePositiveIntEnv('INDEXER_FAILURES_BEFORE_DISABLE', 3),
	maxRecentFailures: 10,
	baseBackoffMs: parsePositiveIntEnv('INDEXER_BACKOFF_BASE_MS', 5_000), // 5 seconds
	maxBackoffMs: parsePositiveIntEnv('INDEXER_BACKOFF_MAX_MS', 60_000), // 1 minute
	backoffMultiplier: parsePositiveIntEnv('INDEXER_BACKOFF_MULTIPLIER', 2),
	minFailureIncrementIntervalMs: parsePositiveIntEnv(
		'INDEXER_FAILURE_INCREMENT_INTERVAL_MS',
		30_000
	)
};

/**
 * An indexer refusing a request because of its own limits comes in two kinds:
 *
 * - `quota`: an allowance used up for the period ("Daily API request limit of
 *   10000 reached", "Request limit reached"). Retrying before it resets is
 *   pointless, so the indexer is disabled until the reset.
 * - `rate_limit`: too many requests in a short time ("Too many requests",
 *   "Rate limit exceeded", HTTP 429). It clears within minutes, so a short
 *   pause is enough: disabling until midnight would lose a whole day of
 *   searches to one burst.
 *
 * Both are authoritative, not flaky, so they act on the first occurrence
 * instead of waiting for several consecutive failures.
 */
export type IndexerLimitKind = 'quota' | 'rate_limit';

const QUOTA_PATTERN = /\b(daily|hourly|api|request|grab|download)\s*(limit|quota)\b|\bquota\b/i;
const RATE_LIMIT_PATTERN = /\btoo many requests\b|\brate[\s-]?limit(ed)?\b|\bHTTP\s*429\b/i;
const GENERIC_LIMIT_PATTERN = /\b(limit|quota)\s*(reached|exceeded|hit)\b/i;
const HOURLY_PATTERN = /\bhourly\b|\bper hour\b/i;

export function classifyIndexerLimit(message: string): IndexerLimitKind | null {
	if (QUOTA_PATTERN.test(message)) return 'quota';
	if (RATE_LIMIT_PATTERN.test(message)) return 'rate_limit';
	if (GENERIC_LIMIT_PATTERN.test(message)) return 'quota';
	return null;
}

export function isQuotaExceededMessage(message: string): boolean {
	return classifyIndexerLimit(message) !== null;
}

/** When an exhausted quota is expected to reset: the next hour for hourly limits, else the next UTC day. */
export function quotaResetTime(message: string, from: Date = new Date()): Date {
	if (HOURLY_PATTERN.test(message)) {
		const next = new Date(from);
		next.setUTCMinutes(0, 0, 0);
		next.setUTCHours(next.getUTCHours() + 1);
		return next;
	}
	return nextUtcMidnight(from);
}

/**
 * Pause after the Nth rate limit in a row (1-based): 1, 5, 15, 30, then
 * 60 minutes. A burst that keeps hitting the limit backs off further; one
 * that clears goes back to the first step (see RATE_LIMIT_STREAK_RESET_MS).
 */
export const RATE_LIMIT_BACKOFF_MS = [1, 5, 15, 30, 60].map((m) => m * 60_000);
/** A rate limit this long after the previous one starts a new streak. */
export const RATE_LIMIT_STREAK_RESET_MS = 2 * 60 * 60_000;

export function rateLimitBackoffMs(streak: number): number {
	const index = Math.min(Math.max(streak, 1), RATE_LIMIT_BACKOFF_MS.length) - 1;
	return RATE_LIMIT_BACKOFF_MS[index];
}

/**
 * Next UTC midnight strictly after `from`. Most indexer API quotas reset on
 * a calendar-day boundary; this is a reasonable default retry point when the
 * indexer doesn't tell us its actual reset time.
 */
export function nextUtcMidnight(from: Date = new Date()): Date {
	const next = new Date(
		Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + 1, 0, 0, 0, 0)
	);
	return next;
}

/** Create a default status for a new indexer */
export function createDefaultStatus(
	indexerId: string,
	enabled: boolean = true,
	priority: number = 25
): IndexerStatus {
	return {
		indexerId,
		isEnabled: enabled,
		isDisabled: false,
		health: 'healthy',
		consecutiveFailures: 0,
		recentFailures: [],
		totalRequests: 0,
		totalFailures: 0,
		priority
	};
}
