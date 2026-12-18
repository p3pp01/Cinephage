/**
 * Persistent queue of on-add searches (UP-01).
 *
 * Every state change is one synchronous better-sqlite3 transaction, so two
 * loops (or a request and the loop) never see a half-applied transition.
 */

import { EventEmitter } from 'node:events';
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { searchJobs } from '#lib/server/db/schema.js';

export type SearchJobSource = 'request' | 'library_add' | 'bulk_add' | 'redownload' | 'smart_list';

export type SearchJobStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'needs_attention';

export type SearchJobOutcome = 'grabbed' | 'no_results' | 'error' | 'outage' | 'cancelled';

export interface SearchJobCounts {
	searched: number;
	found: number;
	grabbed: number;
}

export type SearchJob = typeof searchJobs.$inferSelect;

/**
 * Who is waiting decides who goes first: a requester ahead of a manual add,
 * and both ahead of a smart list adding two hundred titles.
 */
export const SEARCH_JOB_PRIORITY: Record<SearchJobSource, number> = {
	request: 100,
	library_add: 80,
	redownload: 60,
	bulk_add: 40,
	smart_list: 20
};

export const SEARCH_JOB_MAX_ATTEMPTS = 5;

/** Waits before attempts 2..5 after an outage: about ten hours in all. */
export const SEARCH_JOB_RETRY_DELAYS_MS = [
	15 * 60_000,
	60 * 60_000,
	3 * 60 * 60_000,
	6 * 60 * 60_000
];

const RETRY_JITTER = 0.2;

/** Delay before the next attempt, after `attempt` attempts have started. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
	const base =
		SEARCH_JOB_RETRY_DELAYS_MS[
			Math.min(Math.max(attempt, 1), SEARCH_JOB_RETRY_DELAYS_MS.length) - 1
		];
	const jitter = 1 + (random() * 2 - 1) * RETRY_JITTER;
	return Math.round(base * jitter);
}

export interface EnqueueSearchJobInput {
	movieId?: string;
	seriesId?: string;
	source: SearchJobSource;
	requestId?: string | null;
}

export interface EnqueueSearchJobResult {
	jobId: string;
	/** True when the search joined a job already waiting for the same title. */
	merged: boolean;
}

export type SearchJobCancelResult =
	'cancelled' | 'cancel_requested' | 'not_cancellable' | 'not_found';

export type SearchJobRetryResult =
	| { status: 'queued'; job: SearchJob }
	| { status: 'already_queued'; job: SearchJob }
	| { status: 'not_retryable' }
	| { status: 'not_found' };

function dedupeKeyOf(input: { movieId?: string | null; seriesId?: string | null }): string {
	if (input.movieId) return `movie:${input.movieId}`;
	if (input.seriesId) return `series:${input.seriesId}`;
	throw new Error('A search job needs a movie or a series');
}

export class SearchJobService {
	/** Emits `enqueued` so the worker wakes up instead of waiting for its poll. */
	readonly events = new EventEmitter();

	constructor(private readonly now: () => Date = () => new Date()) {}

	enqueue(input: EnqueueSearchJobInput): EnqueueSearchJobResult {
		const dedupeKey = dedupeKeyOf(input);
		const priority = SEARCH_JOB_PRIORITY[input.source];
		const timestamp = this.now().toISOString();

		const result = db.transaction((tx) => {
			const waiting = tx
				.select()
				.from(searchJobs)
				.where(and(eq(searchJobs.dedupeKey, dedupeKey), eq(searchJobs.status, 'queued')))
				.get();

			if (waiting) {
				// A new add counts as "now", even when the waiting job was backing
				// off after an outage, and keeps the more urgent of the two reasons.
				tx.update(searchJobs)
					.set({
						priority: Math.max(waiting.priority, priority),
						source: priority > waiting.priority ? input.source : waiting.source,
						requestId: waiting.requestId ?? input.requestId ?? null,
						nextAttemptAt: null,
						updatedAt: timestamp
					})
					.where(eq(searchJobs.id, waiting.id))
					.run();
				return { jobId: waiting.id, merged: true };
			}

			const inserted = tx
				.insert(searchJobs)
				.values({
					movieId: input.movieId ?? null,
					seriesId: input.seriesId ?? null,
					source: input.source,
					requestId: input.requestId ?? null,
					priority,
					status: 'queued',
					maxAttempts: SEARCH_JOB_MAX_ATTEMPTS,
					dedupeKey,
					createdAt: timestamp,
					updatedAt: timestamp
				})
				.returning({ id: searchJobs.id })
				.get();
			return { jobId: inserted.id, merged: false };
		});

		this.events.emit('enqueued', result.jobId);
		return result;
	}

	/**
	 * Take the most urgent job that is due, and mark it running with its
	 * attempt counted. Counting at claim time means a search that keeps
	 * crashing the process still runs out of attempts.
	 */
	claimNext(): SearchJob | null {
		const timestamp = this.now().toISOString();
		return db.transaction((tx) => {
			const candidate = tx
				.select()
				.from(searchJobs)
				.where(
					and(
						eq(searchJobs.status, 'queued'),
						eq(searchJobs.cancelRequested, false),
						or(isNull(searchJobs.nextAttemptAt), lte(searchJobs.nextAttemptAt, timestamp))
					)
				)
				.orderBy(desc(searchJobs.priority), asc(searchJobs.createdAt))
				.limit(1)
				.get();
			if (!candidate) return null;

			const claimed = tx
				.update(searchJobs)
				.set({
					status: 'running',
					attempt: candidate.attempt + 1,
					startedAt: timestamp,
					updatedAt: timestamp
				})
				.where(and(eq(searchJobs.id, candidate.id), eq(searchJobs.status, 'queued')))
				.returning()
				.get();
			return claimed ?? null;
		});
	}

	/**
	 * Hand a claimed job back without counting the attempt, when it could not
	 * be started at all (the worker registry refused another search).
	 */
	releaseClaim(id: string, delayMs: number): void {
		const now = this.now();
		const timestamp = now.toISOString();
		db.transaction((tx) => {
			const job = tx.select().from(searchJobs).where(eq(searchJobs.id, id)).get();
			if (!job || job.status !== 'running') return;
			const waiting = tx
				.select({ id: searchJobs.id })
				.from(searchJobs)
				.where(and(eq(searchJobs.dedupeKey, job.dedupeKey), eq(searchJobs.status, 'queued')))
				.get();
			if (waiting) {
				// A newer job for the title is already waiting and will search it.
				tx.update(searchJobs)
					.set({ status: 'completed', completedAt: timestamp, updatedAt: timestamp })
					.where(eq(searchJobs.id, id))
					.run();
				return;
			}
			tx.update(searchJobs)
				.set({
					status: 'queued',
					attempt: Math.max(job.attempt - 1, 0),
					nextAttemptAt: new Date(now.getTime() + delayMs).toISOString(),
					updatedAt: timestamp
				})
				.where(eq(searchJobs.id, id))
				.run();
		});
	}

	/** When the next waiting job becomes due, or null when none is waiting. */
	nextDueAt(): Date | null {
		const row = db
			.select({ next: sql<string | null>`min(coalesce(${searchJobs.nextAttemptAt}, ''))` })
			.from(searchJobs)
			.where(and(eq(searchJobs.status, 'queued'), eq(searchJobs.cancelRequested, false)))
			.get();
		if (!row || row.next === null) return null;
		return row.next === '' ? this.now() : new Date(row.next);
	}

	/** A finished attempt that needs no retry: grabbed, nothing found, or refused. */
	markCompleted(
		id: string,
		outcome: Exclude<SearchJobOutcome, 'outage' | 'cancelled'>,
		counts: SearchJobCounts,
		error?: string | null
	): void {
		const timestamp = this.now().toISOString();
		db.update(searchJobs)
			.set({
				status: 'completed',
				lastOutcome: outcome,
				lastError: error ?? null,
				result: counts,
				completedAt: timestamp,
				updatedAt: timestamp
			})
			.where(eq(searchJobs.id, id))
			.run();
	}

	markCancelled(id: string): void {
		const timestamp = this.now().toISOString();
		db.update(searchJobs)
			.set({
				status: 'cancelled',
				lastOutcome: 'cancelled',
				completedAt: timestamp,
				updatedAt: timestamp
			})
			.where(eq(searchJobs.id, id))
			.run();
	}

	/**
	 * An attempt that could not search (every indexer unreachable, or the
	 * search threw). Waits and goes again, or, out of attempts, stops for the
	 * user to look at. Returns the job's new status.
	 *
	 * Another job for the same title may have been queued while this one ran
	 * (the dedupe index only covers `queued`); then that job carries the
	 * search on and this one closes, instead of two waiting for the same title.
	 */
	markFailedAttempt(
		id: string,
		outcome: 'outage' | 'error',
		error: string,
		counts?: SearchJobCounts
	): 'queued' | 'needs_attention' | 'superseded' | 'not_found' {
		const now = this.now();
		const timestamp = now.toISOString();
		return db.transaction((tx) => {
			const job = tx.select().from(searchJobs).where(eq(searchJobs.id, id)).get();
			if (!job) return 'not_found';

			if (job.attempt >= job.maxAttempts) {
				tx.update(searchJobs)
					.set({
						status: 'needs_attention',
						lastOutcome: outcome,
						lastError: error,
						result: counts ?? job.result,
						completedAt: timestamp,
						updatedAt: timestamp
					})
					.where(eq(searchJobs.id, id))
					.run();
				return 'needs_attention';
			}

			const waiting = tx
				.select({ id: searchJobs.id })
				.from(searchJobs)
				.where(and(eq(searchJobs.dedupeKey, job.dedupeKey), eq(searchJobs.status, 'queued')))
				.get();
			if (waiting) {
				tx.update(searchJobs)
					.set({
						status: 'completed',
						lastOutcome: outcome,
						lastError: error,
						result: counts ?? job.result,
						completedAt: timestamp,
						updatedAt: timestamp
					})
					.where(eq(searchJobs.id, id))
					.run();
				return 'superseded';
			}

			tx.update(searchJobs)
				.set({
					status: 'queued',
					lastOutcome: outcome,
					lastError: error,
					result: counts ?? job.result,
					nextAttemptAt: new Date(now.getTime() + retryDelayMs(job.attempt)).toISOString(),
					updatedAt: timestamp
				})
				.where(eq(searchJobs.id, id))
				.run();
			return 'queued';
		});
	}

	/**
	 * At startup nothing is running yet: a `running` row is a search the
	 * restart interrupted. It goes back to the queue with its attempt already
	 * counted, or stops for the user when it has been interrupted too often.
	 */
	recoverInterrupted(): { requeued: number; needsAttention: number } {
		const timestamp = this.now().toISOString();
		return db.transaction((tx) => {
			const running = tx.select().from(searchJobs).where(eq(searchJobs.status, 'running')).all();
			let requeued = 0;
			let needsAttention = 0;
			for (const job of running) {
				const waiting = tx
					.select({ id: searchJobs.id })
					.from(searchJobs)
					.where(and(eq(searchJobs.dedupeKey, job.dedupeKey), eq(searchJobs.status, 'queued')))
					.get();
				if (job.attempt >= job.maxAttempts || waiting) {
					tx.update(searchJobs)
						.set({
							status: waiting ? 'completed' : 'needs_attention',
							lastOutcome: 'error',
							lastError: waiting
								? 'Interrupted by a restart; a newer search for this title is queued'
								: 'Interrupted by restarts too many times',
							completedAt: timestamp,
							updatedAt: timestamp
						})
						.where(eq(searchJobs.id, job.id))
						.run();
					if (!waiting) needsAttention++;
					continue;
				}
				tx.update(searchJobs)
					.set({
						status: 'queued',
						lastOutcome: 'error',
						lastError: 'Interrupted by a restart',
						nextAttemptAt: null,
						updatedAt: timestamp
					})
					.where(eq(searchJobs.id, job.id))
					.run();
				requeued++;
			}
			return { requeued, needsAttention };
		});
	}

	/**
	 * Cancel a job: a waiting one ends now, a running one is flagged and its
	 * search is told to stop (by the caller, which owns the running search).
	 */
	requestCancel(id: string): SearchJobCancelResult {
		const timestamp = this.now().toISOString();
		return db.transaction((tx) => {
			const job = tx.select().from(searchJobs).where(eq(searchJobs.id, id)).get();
			if (!job) return 'not_found';
			if (job.status === 'queued') {
				tx.update(searchJobs)
					.set({
						status: 'cancelled',
						lastOutcome: 'cancelled',
						completedAt: timestamp,
						updatedAt: timestamp
					})
					.where(eq(searchJobs.id, id))
					.run();
				return 'cancelled';
			}
			if (job.status === 'running') {
				tx.update(searchJobs)
					.set({ cancelRequested: true, updatedAt: timestamp })
					.where(eq(searchJobs.id, id))
					.run();
				return 'cancel_requested';
			}
			return 'not_cancellable';
		});
	}

	/** Queue a stopped job again with a fresh set of attempts. */
	retry(id: string): SearchJobRetryResult {
		const timestamp = this.now().toISOString();
		const result = db.transaction((tx): SearchJobRetryResult => {
			const job = tx.select().from(searchJobs).where(eq(searchJobs.id, id)).get();
			if (!job) return { status: 'not_found' };
			if (job.status !== 'needs_attention' && job.status !== 'cancelled') {
				return { status: 'not_retryable' };
			}
			const waiting = tx
				.select()
				.from(searchJobs)
				.where(and(eq(searchJobs.dedupeKey, job.dedupeKey), eq(searchJobs.status, 'queued')))
				.get();
			if (waiting) return { status: 'already_queued', job: waiting };

			const updated = tx
				.update(searchJobs)
				.set({
					status: 'queued',
					attempt: 0,
					nextAttemptAt: null,
					cancelRequested: false,
					completedAt: null,
					updatedAt: timestamp
				})
				.where(eq(searchJobs.id, id))
				.returning()
				.get();
			return { status: 'queued', job: updated };
		});
		if (result.status === 'queued') this.events.emit('enqueued', id);
		return result;
	}

	getJob(id: string): SearchJob | null {
		return db.select().from(searchJobs).where(eq(searchJobs.id, id)).get() ?? null;
	}

	list(options: { statuses?: SearchJobStatus[]; limit?: number } = {}): SearchJob[] {
		const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
		const query = db.select().from(searchJobs);
		const filtered =
			options.statuses && options.statuses.length > 0
				? query.where(inArray(searchJobs.status, options.statuses))
				: query;
		return filtered
			.orderBy(desc(searchJobs.priority), asc(searchJobs.createdAt))
			.limit(limit)
			.all();
	}
}

export const searchJobService = new SearchJobService();
