import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDb, destroyTestDb, type TestDatabase } from '../../../test/db-helper.js';
import { eq } from 'drizzle-orm';
import { movies, searchJobs, series } from '#lib/server/db/schema.js';
import { createMovie, createSeries } from '../../../test/fixtures/media.js';

const testDb: TestDatabase = createTestDb();

vi.mock('#lib/server/db/index.js', () => ({
	get db() {
		return testDb.db;
	},
	get sqlite() {
		return testDb.sqlite;
	},
	initializeDatabase: vi.fn().mockResolvedValue(undefined)
}));

const { SearchJobService, retryDelayMs, SEARCH_JOB_RETRY_DELAYS_MS } =
	await import('./SearchJobService.js');

let clock = new Date('2026-12-18T12:00:00.000Z');
const realService = new SearchJobService(() => clock);
let nextTmdbId = 1;

/** The service, with each job's movie or series created first (FKs are enforced). */
const service = new Proxy(realService, {
	get(target, prop, receiver) {
		if (prop === 'enqueue') {
			return (input: Parameters<typeof realService.enqueue>[0]) => {
				if (
					input.movieId &&
					!testDb.db.select().from(movies).where(eq(movies.id, input.movieId)).get()
				) {
					testDb.db
						.insert(movies)
						.values(
							createMovie({ id: input.movieId, tmdbId: nextTmdbId++ }) as typeof movies.$inferInsert
						)
						.run();
				}
				if (
					input.seriesId &&
					!testDb.db.select().from(series).where(eq(series.id, input.seriesId)).get()
				) {
					testDb.db
						.insert(series)
						.values(
							createSeries({
								id: input.seriesId,
								tmdbId: nextTmdbId++
							}) as typeof series.$inferInsert
						)
						.run();
				}
				return target.enqueue(input);
			};
		}
		return Reflect.get(target, prop, receiver);
	}
});

function advance(ms: number) {
	clock = new Date(clock.getTime() + ms);
}

beforeEach(() => {
	testDb.db.delete(searchJobs).run();
	testDb.db.delete(movies).run();
	testDb.db.delete(series).run();
	clock = new Date('2026-12-18T12:00:00.000Z');
});

afterAll(() => destroyTestDb(testDb));

describe('enqueue', () => {
	it('keeps one waiting job per title and raises it to the more urgent source', () => {
		const first = service.enqueue({ movieId: 'm1', source: 'smart_list' });
		// The request row itself is beside the point here.
		testDb.sqlite.pragma('foreign_keys = OFF');
		const second = service.enqueue({ movieId: 'm1', source: 'request', requestId: 'r1' });
		testDb.sqlite.pragma('foreign_keys = ON');

		expect(second).toEqual({ jobId: first.jobId, merged: true });
		const jobs = service.list();
		expect(jobs).toHaveLength(1);
		expect(jobs[0]).toMatchObject({
			priority: 100,
			source: 'request',
			requestId: 'r1',
			status: 'queued'
		});
	});

	it('never lowers the priority of the waiting job', () => {
		service.enqueue({ movieId: 'm1', source: 'request' });
		service.enqueue({ movieId: 'm1', source: 'smart_list' });

		expect(service.list()[0]).toMatchObject({ priority: 100, source: 'request' });
	});

	it('queues one more search while one runs for the same title', () => {
		service.enqueue({ seriesId: 's1', source: 'library_add' });
		const running = service.claimNext();
		const again = service.enqueue({ seriesId: 's1', source: 'request' });

		expect(again.merged).toBe(false);
		expect(again.jobId).not.toBe(running!.id);
		expect(service.enqueue({ seriesId: 's1', source: 'library_add' })).toEqual({
			jobId: again.jobId,
			merged: true
		});
	});

	it('makes a waiting retry due now when the title is added again', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.claimNext();
		service.markFailedAttempt(jobId, 'outage', 'No indexer available: A (temporarily paused)');
		expect(service.claimNext()).toBeNull();

		service.enqueue({ movieId: 'm1', source: 'library_add' });

		expect(service.claimNext()?.id).toBe(jobId);
	});

	it('wakes the worker', () => {
		const listener = vi.fn();
		service.events.on('enqueued', listener);
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.events.off('enqueued', listener);

		expect(listener).toHaveBeenCalledWith(jobId);
	});
});

describe('latestByRequest', () => {
	it('gives the newest job of each request', () => {
		service.enqueue({ movieId: 'm2', source: 'library_add' });
		testDb.sqlite.pragma('foreign_keys = OFF');
		const first = service.enqueue({ movieId: 'm1', source: 'request', requestId: 'r1' });
		service.requestCancel(first.jobId);
		advance(1000);
		const second = service.enqueue({ movieId: 'm1', source: 'request', requestId: 'r1' });
		testDb.sqlite.pragma('foreign_keys = ON');

		const latest = service.latestByRequest(['r1', 'r2']);

		expect([...latest.keys()]).toEqual(['r1']);
		expect(latest.get('r1')?.id).toBe(second.jobId);
	});
});

describe('episode lists', () => {
	it('joins two re-searches of the same series into one list', () => {
		const first = service.enqueue({
			seriesId: 's1',
			source: 'redownload',
			episodeIds: ['e1', 'e2']
		});
		service.enqueue({ seriesId: 's1', source: 'redownload', episodeIds: ['e2', 'e3'] });

		expect(service.getJob(first.jobId)?.episodeIds).toEqual(['e1', 'e2', 'e3']);
	});

	it('widens to every missing episode when a full search joins', () => {
		const first = service.enqueue({ seriesId: 's1', source: 'redownload', episodeIds: ['e1'] });
		service.enqueue({ seriesId: 's1', source: 'library_add' });
		service.enqueue({ seriesId: 's1', source: 'redownload', episodeIds: ['e2'] });

		expect(service.getJob(first.jobId)?.episodeIds).toBeNull();
	});

	it('ignores an episode list on a movie', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'redownload', episodeIds: ['e1'] });

		expect(service.getJob(jobId)?.episodeIds).toBeNull();
	});
});

describe('the title going away', () => {
	it('deletes its search jobs with it', () => {
		service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.enqueue({ seriesId: 's1', source: 'library_add' });

		testDb.db.delete(movies).where(eq(movies.id, 'm1')).run();

		expect(service.list().map((j) => j.seriesId)).toEqual(['s1']);
	});
});

describe('claimNext', () => {
	it('takes a request before older smart list jobs', () => {
		for (let i = 0; i < 20; i++) {
			service.enqueue({ movieId: `list-${i}`, source: 'smart_list' });
			advance(1000);
		}
		const request = service.enqueue({ movieId: 'wanted', source: 'request' });

		expect(service.claimNext()?.id).toBe(request.jobId);
		expect(service.claimNext()?.movieId).toBe('list-0');
	});

	it('marks the job running with its attempt counted, once', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });

		const claimed = service.claimNext();

		expect(claimed).toMatchObject({ id: jobId, status: 'running', attempt: 1 });
		expect(service.claimNext()).toBeNull();
	});

	it('skips a job waiting for its retry until it is due', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.claimNext();
		service.markFailedAttempt(jobId, 'outage', 'All 2 indexers failed: A: x; B: y');

		expect(service.claimNext()).toBeNull();
		advance(SEARCH_JOB_RETRY_DELAYS_MS[0] * 1.21);
		expect(service.claimNext()).toMatchObject({ id: jobId, attempt: 2 });
	});
});

describe('nextDueAt', () => {
	it('is now for a job waiting without a delay, the retry time otherwise, null when empty', () => {
		expect(service.nextDueAt()).toBeNull();

		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		expect(service.nextDueAt()).toEqual(clock);

		service.claimNext();
		service.markFailedAttempt(jobId, 'outage', 'The only indexer failed: A: x');
		const due = service.nextDueAt()!;
		expect(due.getTime() - clock.getTime()).toBeGreaterThan(SEARCH_JOB_RETRY_DELAYS_MS[0] * 0.79);
	});
});

describe('markFailedAttempt', () => {
	it('waits longer after each failed attempt and stops after the last one', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		const waits: number[] = [];
		for (let attempt = 1; attempt <= 4; attempt++) {
			service.claimNext();
			expect(service.markFailedAttempt(jobId, 'outage', 'down')).toBe('queued');
			const job = service.getJob(jobId)!;
			waits.push(new Date(job.nextAttemptAt!).getTime() - clock.getTime());
			clock = new Date(job.nextAttemptAt!);
		}
		service.claimNext();

		expect(service.markFailedAttempt(jobId, 'outage', 'still down')).toBe('needs_attention');
		expect(service.getJob(jobId)).toMatchObject({
			status: 'needs_attention',
			attempt: 5,
			lastOutcome: 'outage',
			lastError: 'still down'
		});
		waits.forEach((wait, i) => {
			expect(wait).toBeGreaterThanOrEqual(SEARCH_JOB_RETRY_DELAYS_MS[i] * 0.8);
			expect(wait).toBeLessThanOrEqual(SEARCH_JOB_RETRY_DELAYS_MS[i] * 1.2);
		});
	});

	it('closes the attempt when a newer search for the title is already waiting', () => {
		const first = service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.claimNext();
		const second = service.enqueue({ movieId: 'm1', source: 'request' });

		expect(service.markFailedAttempt(first.jobId, 'outage', 'down')).toBe('superseded');
		expect(service.getJob(first.jobId)?.status).toBe('completed');
		expect(service.getJob(second.jobId)?.status).toBe('queued');
	});
});

describe('retryDelayMs', () => {
	it('stays within 20% of the planned wait', () => {
		expect(retryDelayMs(1, () => 0)).toBe(SEARCH_JOB_RETRY_DELAYS_MS[0] * 0.8);
		expect(retryDelayMs(1, () => 1)).toBe(SEARCH_JOB_RETRY_DELAYS_MS[0] * 1.2);
		expect(retryDelayMs(4, () => 0.5)).toBe(SEARCH_JOB_RETRY_DELAYS_MS[3]);
		expect(retryDelayMs(9, () => 0.5)).toBe(SEARCH_JOB_RETRY_DELAYS_MS[3]);
	});
});

describe('recoverInterrupted', () => {
	it('puts searches a restart interrupted back in the queue, attempt counted', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.claimNext();

		expect(service.recoverInterrupted()).toEqual({ requeued: 1, needsAttention: 0 });
		expect(service.getJob(jobId)).toMatchObject({
			status: 'queued',
			attempt: 1,
			lastError: 'Interrupted by a restart'
		});
		expect(service.claimNext()).toMatchObject({ id: jobId, attempt: 2 });
	});

	it('stops a search that keeps being interrupted', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		for (let i = 0; i < 5; i++) {
			service.claimNext();
			service.recoverInterrupted();
		}

		expect(service.getJob(jobId)).toMatchObject({
			status: 'needs_attention',
			attempt: 5,
			lastError: 'Interrupted by restarts too many times'
		});
	});

	it('closes an interrupted search when a newer one for the title waits', () => {
		const first = service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.claimNext();
		const second = service.enqueue({ movieId: 'm1', source: 'request' });

		expect(service.recoverInterrupted()).toEqual({ requeued: 0, needsAttention: 0 });
		expect(service.getJob(first.jobId)?.status).toBe('completed');
		expect(service.getJob(second.jobId)?.status).toBe('queued');
	});
});

describe('requestCancel', () => {
	it('drops a waiting job at once and flags a running one', () => {
		const waiting = service.enqueue({ movieId: 'm1', source: 'library_add' });
		const running = service.enqueue({ movieId: 'm2', source: 'request' });
		service.claimNext();

		expect(service.requestCancel(waiting.jobId)).toBe('cancelled');
		expect(service.requestCancel(running.jobId)).toBe('cancel_requested');
		expect(service.getJob(waiting.jobId)?.status).toBe('cancelled');
		expect(service.getJob(running.jobId)).toMatchObject({
			status: 'running',
			cancelRequested: true
		});
		expect(service.requestCancel(waiting.jobId)).toBe('not_cancellable');
		expect(service.requestCancel('missing')).toBe('not_found');
	});

	it('dismisses a search that gave up', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		for (let i = 0; i < 5; i++) {
			service.claimNext();
			service.recoverInterrupted();
		}

		expect(service.requestCancel(jobId)).toBe('cancelled');
		expect(service.getJob(jobId)?.status).toBe('cancelled');
		expect(service.list({ statuses: ['needs_attention'] })).toEqual([]);
	});

	it('never starts a cancelled job', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.requestCancel(jobId);

		expect(service.claimNext()).toBeNull();
	});
});

describe('retry', () => {
	it('queues a search that gave up again with fresh attempts', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		for (let i = 0; i < 5; i++) {
			service.claimNext();
			service.markFailedAttempt(jobId, 'outage', 'down');
			const next = service.getJob(jobId)!.nextAttemptAt;
			if (next) clock = new Date(next);
		}
		expect(service.getJob(jobId)?.status).toBe('needs_attention');

		const result = service.retry(jobId);

		expect(result).toMatchObject({ status: 'queued', job: { attempt: 0, nextAttemptAt: null } });
		expect(service.claimNext()).toMatchObject({ id: jobId, attempt: 1 });
	});

	it('points at the waiting job instead of queueing a second one', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.requestCancel(jobId);
		const waiting = service.enqueue({ movieId: 'm1', source: 'library_add' });

		expect(service.retry(jobId)).toMatchObject({
			status: 'already_queued',
			job: { id: waiting.jobId }
		});
	});

	it('refuses a job that is still queued or running', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });

		expect(service.retry(jobId)).toEqual({ status: 'not_retryable' });
		expect(service.retry('missing')).toEqual({ status: 'not_found' });
	});
});

describe('releaseClaim', () => {
	it('hands a claimed job back without counting the attempt', () => {
		const { jobId } = service.enqueue({ movieId: 'm1', source: 'library_add' });
		service.claimNext();

		service.releaseClaim(jobId, 5000);

		expect(service.getJob(jobId)).toMatchObject({ status: 'queued', attempt: 0 });
		expect(service.claimNext()).toBeNull();
		advance(5000);
		expect(service.claimNext()).toMatchObject({ id: jobId, attempt: 1 });
	});
});
