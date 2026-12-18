/**
 * Runs queued on-add searches, at most as many at once as the search worker
 * limit allows (WORKER_MAX_SEARCH, default 3). Each running job is also a
 * SearchWorker, so it shows in the workers list and can be cancelled there.
 */

import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { movies, series } from '#lib/server/db/schema.js';
import { createChildLogger } from '#lib/logging/index.js';
import type { BackgroundService, ServiceStatus } from '#lib/server/services/background-service.js';
import { SearchWorker } from '#lib/server/workers/SearchWorker.js';
import { workerManager, ConcurrencyLimitError } from '#lib/server/workers/WorkerManager.js';
import { publishSearchRetriesExhausted } from '#lib/server/notifications/core/app-events.js';
import { runInSearchJob } from './context.js';
import { runSearchJob, type SearchJobRunResult } from './run-search-job.js';
import {
	searchJobService,
	type SearchJob,
	type SearchJobCancelResult,
	type SearchJobService
} from './SearchJobService.js';

const logger = createChildLogger({ logDomain: 'scans' as const });

/** A search still running after this long is stopped and counted as failed. */
const DEFAULT_JOB_TIMEOUT_MS = 30 * 60_000;
/** After the timeout, how long the search gets to unwind before its slot is freed anyway. */
const DEFAULT_UNWIND_GRACE_MS = 60_000;
const DEFAULT_POLL_MS = 2_000;
/** Retry delay when the worker registry refused to start a claimed job. */
const REGISTRY_FULL_RETRY_MS = 5_000;

export interface SearchJobWorkerDeps {
	service?: SearchJobService;
	run?: (job: SearchJob, signal: AbortSignal) => Promise<SearchJobRunResult>;
	/** How many searches may run at once; read on every pass. */
	slots?: () => number;
	/** Start a worker and resolve when it finished. */
	spawnAndRun?: (worker: SearchWorker) => Promise<unknown>;
	onRetriesExhausted?: (job: SearchJob, error: string) => void;
	pollMs?: number;
	jobTimeoutMs?: number;
	unwindGraceMs?: number;
}

interface RunningJob {
	worker: SearchWorker;
}

function describeJob(job: SearchJob): { title: string; tmdbId: number } {
	const row = job.movieId
		? db
				.select({ title: movies.title, tmdbId: movies.tmdbId })
				.from(movies)
				.where(eq(movies.id, job.movieId))
				.get()
		: job.seriesId
			? db
					.select({ title: series.title, tmdbId: series.tmdbId })
					.from(series)
					.where(eq(series.id, job.seriesId))
					.get()
			: undefined;
	return { title: row?.title ?? 'Unknown title', tmdbId: row?.tmdbId ?? 0 };
}

export class SearchJobWorker implements BackgroundService {
	readonly name = 'SearchJobWorker';
	private _status: ServiceStatus = 'pending';
	private _error?: Error;
	private running = false;
	private readonly active = new Map<string, RunningJob>();
	private wakeUp: (() => void) | null = null;
	private sleepTimer: ReturnType<typeof setTimeout> | null = null;
	private loopDone: Promise<void> | null = null;

	private readonly service: SearchJobService;
	private readonly run: (job: SearchJob, signal: AbortSignal) => Promise<SearchJobRunResult>;
	private readonly slots: () => number;
	private readonly spawnAndRun: (worker: SearchWorker) => Promise<unknown>;
	private readonly onRetriesExhausted: (job: SearchJob, error: string) => void;
	private readonly pollMs: number;
	private readonly jobTimeoutMs: number;
	private readonly unwindGraceMs: number;
	private readonly onEnqueued = () => this.wake();

	constructor(deps: SearchJobWorkerDeps = {}) {
		this.service = deps.service ?? searchJobService;
		this.run = deps.run ?? runSearchJob;
		this.slots = deps.slots ?? (() => workerManager.getConfig().maxConcurrent.search);
		this.spawnAndRun = deps.spawnAndRun ?? ((worker) => workerManager.spawnAndRun(worker));
		this.onRetriesExhausted =
			deps.onRetriesExhausted ??
			((job, error) =>
				publishSearchRetriesExhausted({
					movieId: job.movieId,
					seriesId: job.seriesId,
					attempts: job.attempt,
					error
				}));
		this.pollMs = deps.pollMs ?? DEFAULT_POLL_MS;
		this.jobTimeoutMs = deps.jobTimeoutMs ?? DEFAULT_JOB_TIMEOUT_MS;
		this.unwindGraceMs = deps.unwindGraceMs ?? DEFAULT_UNWIND_GRACE_MS;
	}

	get status(): ServiceStatus {
		return this._status;
	}

	get error(): Error | undefined {
		return this._error;
	}

	/** Searches running right now, by job id. */
	get activeJobIds(): string[] {
		return [...this.active.keys()];
	}

	start(): void {
		if (this.running) return;
		this._status = 'starting';
		try {
			const recovered = this.service.recoverInterrupted();
			if (recovered.requeued > 0 || recovered.needsAttention > 0) {
				logger.info(recovered, '[SearchJobWorker] Recovered searches interrupted by a restart');
			}
		} catch (err) {
			logger.error({ err }, '[SearchJobWorker] Could not recover interrupted searches');
		}
		this.service.events.on('enqueued', this.onEnqueued);
		this.running = true;
		setImmediate(() => {
			this._status = 'ready';
			this.loopDone = this.loop().catch((err: unknown) => {
				this._error = err instanceof Error ? err : new Error(String(err));
				this._status = 'error';
				logger.error({ err: this._error }, '[SearchJobWorker] Loop failed');
			});
		});
	}

	/**
	 * Stop taking jobs. Running searches are left alone: at the next start
	 * they are found `running` and go back to the queue.
	 */
	async stop(): Promise<void> {
		this.running = false;
		this.service.events.off('enqueued', this.onEnqueued);
		this.wake();
		await this.loopDone;
		this._status = 'pending';
	}

	/** Cancel a job: a waiting one at once, a running one by stopping its search. */
	cancel(jobId: string): SearchJobCancelResult {
		const result = this.service.requestCancel(jobId);
		if (result === 'cancel_requested') {
			this.active.get(jobId)?.worker.cancel();
		}
		return result;
	}

	wake(): void {
		const resolve = this.wakeUp;
		this.wakeUp = null;
		if (this.sleepTimer) {
			clearTimeout(this.sleepTimer);
			this.sleepTimer = null;
		}
		resolve?.();
	}

	/** Claim and start due jobs until every slot is busy. Exposed for tests. */
	fillSlots(): number {
		let started = 0;
		while (this.active.size < Math.max(this.slots(), 0)) {
			const job = this.service.claimNext();
			if (!job) break;
			this.launch(job);
			started++;
		}
		return started;
	}

	private async loop(): Promise<void> {
		while (this.running) {
			try {
				this.fillSlots();
			} catch (err) {
				// A failed claim must never kill the loop: every later search
				// would wait forever (the LibraryJobWorker lesson, #513).
				logger.error({ err }, '[SearchJobWorker] Could not claim the next search; retrying');
			}
			await this.sleep(this.nextWakeDelay());
		}
	}

	private nextWakeDelay(): number {
		if (this.active.size >= this.slots()) return this.pollMs;
		try {
			const due = this.service.nextDueAt();
			if (!due) return this.pollMs;
			return Math.min(this.pollMs, Math.max(due.getTime() - Date.now(), 10));
		} catch {
			return this.pollMs;
		}
	}

	private sleep(ms: number): Promise<void> {
		return new Promise((resolve) => {
			this.wakeUp = resolve;
			this.sleepTimer = setTimeout(() => this.wake(), ms);
			this.sleepTimer.unref?.();
		});
	}

	private launch(job: SearchJob): void {
		const { title, tmdbId } = describeJob(job);
		const timeout = new AbortController();
		let outcome: SearchJobRunResult | null = null;
		let timedOut = false;

		const worker = new SearchWorker({
			mediaType: job.movieId ? 'movie' : 'series',
			mediaId: (job.movieId ?? job.seriesId)!,
			title,
			tmdbId,
			searchFn: async () => {
				const signal = AbortSignal.any([worker.signal, timeout.signal]);
				outcome = await runInSearchJob(signal, () => this.run(job, signal));
				return outcome.counts;
			}
		});
		this.active.set(job.id, { worker });
		logger.info(
			{ jobId: job.id, title, source: job.source, attempt: job.attempt },
			'[SearchJobWorker] Starting search'
		);

		let settled = false;
		let graceTimer: ReturnType<typeof setTimeout> | undefined;

		const settle = (spawnError?: unknown) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutTimer);
			clearTimeout(graceTimer);
			this.active.delete(job.id);
			try {
				this.finish(job, worker, outcome, timedOut, spawnError);
			} catch (err) {
				logger.error({ err, jobId: job.id }, '[SearchJobWorker] Could not record a search outcome');
			}
			this.wake();
		};

		const timeoutTimer = setTimeout(() => {
			timedOut = true;
			timeout.abort();
			logger.warn(
				{ jobId: job.id, title, timeoutMs: this.jobTimeoutMs },
				'[SearchJobWorker] Search timed out; stopping it'
			);
			// A search that ignores the abort must not hold its slot forever.
			graceTimer = setTimeout(() => {
				logger.error(
					{ jobId: job.id, title },
					'[SearchJobWorker] Search did not stop after its timeout; freeing its slot'
				);
				// Frees its place under the registry's search limit too.
				worker.cancel();
				settle();
			}, this.unwindGraceMs);
			graceTimer.unref?.();
		}, this.jobTimeoutMs);
		timeoutTimer.unref?.();

		this.spawnAndRun(worker).then(
			() => settle(),
			(err: unknown) => settle(err ?? new Error('Search could not start'))
		);
	}

	private finish(
		job: SearchJob,
		worker: SearchWorker,
		outcome: SearchJobRunResult | null,
		timedOut: boolean,
		spawnError: unknown
	): void {
		if (spawnError instanceof ConcurrencyLimitError) {
			this.service.releaseClaim(job.id, REGISTRY_FULL_RETRY_MS);
			return;
		}

		const current = this.service.getJob(job.id);
		if (!current || current.status !== 'running') return;

		if (current.cancelRequested || (!timedOut && worker.status === 'cancelled')) {
			this.service.markCancelled(job.id);
			logger.info({ jobId: job.id }, '[SearchJobWorker] Search cancelled');
			return;
		}

		let failure: { outcome: 'outage' | 'error'; error: string } | null = null;
		if (timedOut) {
			failure = {
				outcome: 'error',
				error: `Search timed out after ${Math.round(this.jobTimeoutMs / 60_000)} min`
			};
		} else if (spawnError || worker.status === 'failed' || !outcome) {
			const err = spawnError ?? worker.error;
			failure = {
				outcome: 'error',
				error: err instanceof Error ? err.message : String(err ?? 'Search failed')
			};
		} else if (outcome.outcome === 'outage') {
			failure = { outcome: 'outage', error: outcome.error ?? 'No indexer could be reached' };
		} else if (outcome.outcome === 'cancelled') {
			this.service.markCancelled(job.id);
			return;
		}

		if (!failure && outcome) {
			const completed = outcome.outcome as 'grabbed' | 'no_results' | 'error';
			this.service.markCompleted(job.id, completed, outcome.counts, outcome.error);
			logger.info(
				{ jobId: job.id, outcome: completed, ...outcome.counts },
				'[SearchJobWorker] Search finished'
			);
			return;
		}
		if (!failure) return;

		const next = this.service.markFailedAttempt(
			job.id,
			failure.outcome,
			failure.error,
			outcome?.counts
		);
		logger.warn(
			{ jobId: job.id, attempt: job.attempt, outcome: failure.outcome, error: failure.error, next },
			'[SearchJobWorker] Search could not run'
		);
		if (next === 'needs_attention') {
			this.onRetriesExhausted(job, failure.error);
		}
	}
}

let instance: SearchJobWorker | null = null;

export function getSearchJobWorker(): SearchJobWorker {
	instance ??= new SearchJobWorker();
	return instance;
}
