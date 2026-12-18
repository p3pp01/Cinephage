import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb, destroyTestDb, type TestDatabase } from '../../../test/db-helper.js';
import { createMovie } from '../../../test/fixtures/media.js';
import { movies, searchJobs } from '#lib/server/db/schema.js';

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
vi.mock('#lib/server/notifications/core/app-events.js', () => ({
	publishSearchRetriesExhausted: vi.fn()
}));
vi.mock('./run-search-job.js', () => ({ runSearchJob: vi.fn() }));

const { SearchJobService } = await import('./SearchJobService.js');
const { SearchJobWorker } = await import('./SearchJobWorker.js');
const { ConcurrencyLimitError } = await import('#lib/server/workers/WorkerManager.js');
const { currentSearchJobSignal, throwIfSearchJobCancelled, SearchCancelledError } =
	await import('./context.js');
import type { SearchJob } from './SearchJobService.js';
import type { SearchJobRunResult } from './run-search-job.js';
import type { SearchWorker } from '#lib/server/workers/SearchWorker.js';

const service = new SearchJobService();
let nextTmdbId = 1;

function enqueueMovie(
	id: string,
	source: 'library_add' | 'request' | 'smart_list' = 'library_add'
) {
	testDb.db
		.insert(movies)
		.values(
			createMovie({ id, tmdbId: nextTmdbId++, title: `Movie ${id}` }) as typeof movies.$inferInsert
		)
		.run();
	return service.enqueue({ movieId: id, source }).jobId;
}

const done = (overrides: Partial<SearchJobRunResult> = {}): SearchJobRunResult => ({
	outcome: 'no_results',
	counts: { searched: 1, found: 0, grabbed: 0 },
	...overrides
});

/** A search that runs until the test settles it. */
function deferredRun() {
	const pending = new Map<string, (result: SearchJobRunResult) => void>();
	const signals = new Map<string, AbortSignal>();
	const run = vi.fn(
		(job: SearchJob, signal: AbortSignal) =>
			new Promise<SearchJobRunResult>((resolve) => {
				pending.set(job.id, resolve);
				signals.set(job.id, signal);
			})
	);
	return { run, pending, signals };
}

const spawnAndRun = (worker: SearchWorker) => worker.run();

let worker: InstanceType<typeof SearchJobWorker> | null = null;

function makeWorker(deps: ConstructorParameters<typeof SearchJobWorker>[0]) {
	worker = new SearchJobWorker({
		service,
		spawnAndRun,
		slots: () => 3,
		pollMs: 20,
		onRetriesExhausted: vi.fn(),
		...deps
	});
	return worker;
}

/** Let the worker's promise chains settle. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	testDb.db.delete(searchJobs).run();
	testDb.db.delete(movies).run();
});

afterEach(async () => {
	await worker?.stop();
	worker = null;
	vi.useRealTimers();
});

afterAll(() => destroyTestDb(testDb));

describe('slots', () => {
	it('never runs more searches than the limit, and starts the next as one finishes', async () => {
		const { run, pending } = deferredRun();
		const w = makeWorker({ run });
		const ids = Array.from({ length: 10 }, (_, i) => enqueueMovie(`m${i}`));
		w.start();
		await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(3));
		await flush();
		expect(run).toHaveBeenCalledTimes(3);
		expect(service.list({ statuses: ['running'] })).toHaveLength(3);

		pending.get(ids[0])!(done());
		await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(4));
		expect(service.getJob(ids[0])).toMatchObject({
			status: 'completed',
			lastOutcome: 'no_results'
		});
		expect(service.list({ statuses: ['running'] })).toHaveLength(3);
	});

	it('runs a request ahead of a smart list backlog', async () => {
		const { run } = deferredRun();
		const w = makeWorker({ run, slots: () => 1 });
		for (let i = 0; i < 5; i++) enqueueMovie(`list-${i}`, 'smart_list');
		const request = enqueueMovie('wanted', 'request');

		w.fillSlots();

		expect(run).toHaveBeenCalledTimes(1);
		expect(run.mock.calls[0][0].id).toBe(request);
	});
});

describe('outcomes', () => {
	it('completes a search that grabbed, found nothing or was refused', async () => {
		const run = vi
			.fn()
			.mockResolvedValueOnce(
				done({ outcome: 'grabbed', counts: { searched: 1, found: 1, grabbed: 1 } })
			)
			.mockResolvedValueOnce(done({ outcome: 'no_results', error: 'No releases found' }))
			.mockResolvedValueOnce(done({ outcome: 'error', error: 'Rejected by quality profile' }));
		const w = makeWorker({ run });
		const ids = ['a', 'b', 'c'].map((id) => enqueueMovie(id));

		w.fillSlots();
		await vi.waitFor(() => expect(service.list({ statuses: ['completed'] })).toHaveLength(3));

		expect(service.getJob(ids[0])).toMatchObject({
			lastOutcome: 'grabbed',
			result: { grabbed: 1 }
		});
		expect(service.getJob(ids[2])).toMatchObject({
			lastOutcome: 'error',
			lastError: 'Rejected by quality profile'
		});
	});

	it('retries a search that reached no indexer', async () => {
		const run = vi
			.fn()
			.mockResolvedValue(done({ outcome: 'outage', error: 'All 2 indexers failed: A: x; B: y' }));
		const w = makeWorker({ run });
		const id = enqueueMovie('m1');

		w.fillSlots();
		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('queued'));

		expect(service.getJob(id)).toMatchObject({
			attempt: 1,
			lastOutcome: 'outage',
			lastError: 'All 2 indexers failed: A: x; B: y'
		});
		expect(service.getJob(id)?.nextAttemptAt).not.toBeNull();
	});

	it('retries a search that threw', async () => {
		const run = vi.fn().mockRejectedValue(new Error('database is locked'));
		const w = makeWorker({ run });
		const id = enqueueMovie('m1');

		w.fillSlots();
		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('queued'));

		expect(service.getJob(id)).toMatchObject({
			lastOutcome: 'error',
			lastError: 'database is locked'
		});
	});

	it('tells the user once when the last attempt fails', async () => {
		const run = vi.fn().mockResolvedValue(done({ outcome: 'outage', error: 'down' }));
		const onRetriesExhausted = vi.fn();
		const w = makeWorker({ run, onRetriesExhausted });
		const id = enqueueMovie('m1');
		testDb.db.update(searchJobs).set({ attempt: 4 }).where(eq(searchJobs.id, id)).run();

		w.fillSlots();
		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('needs_attention'));

		expect(onRetriesExhausted).toHaveBeenCalledTimes(1);
		expect(onRetriesExhausted).toHaveBeenCalledWith(
			expect.objectContaining({ id, attempt: 5 }),
			'down'
		);
	});
});

describe('cancelling', () => {
	it('stops a running search before its next grab and records it as cancelled', async () => {
		let grabError: unknown = null;
		const run = vi.fn(async (_job: SearchJob, signal: AbortSignal) => {
			// The search is busy (an indexer request) when the cancel arrives...
			await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
			// ...and its next step is a grab, which checks first (GrabService.grab).
			try {
				throwIfSearchJobCancelled();
			} catch (err) {
				grabError = err;
			}
			return done({ outcome: 'cancelled' });
		});
		const w = makeWorker({ run });
		const id = enqueueMovie('m1');
		w.fillSlots();
		await vi.waitFor(() => expect(run).toHaveBeenCalled());

		expect(w.cancel(id)).toBe('cancel_requested');
		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('cancelled'));

		expect(grabError).toBeInstanceOf(SearchCancelledError);
		expect(w.activeJobIds).toEqual([]);
	});

	it('records a search cancelled from the workers list as cancelled', async () => {
		const { run, pending, signals } = deferredRun();
		let spawned: SearchWorker | null = null;
		const w = makeWorker({
			run,
			spawnAndRun: (sw) => {
				spawned = sw;
				return sw.run();
			}
		});
		const id = enqueueMovie('m1');
		w.fillSlots();
		await vi.waitFor(() => expect(run).toHaveBeenCalled());

		spawned!.cancel();
		expect(signals.get(id)?.aborted).toBe(true);
		pending.get(id)!(done({ outcome: 'cancelled' }));

		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('cancelled'));
	});

	it('drops a waiting search without running it', () => {
		const run = vi.fn();
		const w = makeWorker({ run });
		const id = enqueueMovie('m1');

		expect(w.cancel(id)).toBe('cancelled');
		w.fillSlots();

		expect(run).not.toHaveBeenCalled();
	});
});

describe('timeouts', () => {
	it('stops a search that runs too long and retries it', async () => {
		const run = vi.fn(
			(_job: SearchJob, signal: AbortSignal) =>
				new Promise<SearchJobRunResult>((resolve) => {
					signal.addEventListener('abort', () => resolve(done({ outcome: 'cancelled' })));
				})
		);
		const w = makeWorker({ run, jobTimeoutMs: 30 });
		const id = enqueueMovie('m1');

		w.fillSlots();
		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('queued'));

		expect(service.getJob(id)?.lastError).toMatch(/^Search timed out/);
	});

	it('frees the slot of a search that ignores its timeout', async () => {
		const run = vi.fn(() => new Promise<SearchJobRunResult>(() => {}));
		const w = makeWorker({ run, jobTimeoutMs: 20, unwindGraceMs: 20, slots: () => 1 });
		const stuck = enqueueMovie('stuck');
		const next = enqueueMovie('next');

		w.fillSlots();
		await vi.waitFor(() => expect(service.getJob(stuck)?.status).toBe('queued'));
		expect(w.activeJobIds).toEqual([]);

		w.fillSlots();
		expect(w.activeJobIds).toEqual([next]);
	});
});

describe('the worker registry refusing a search', () => {
	it('hands the job back without counting the attempt', async () => {
		const run = vi.fn();
		const w = makeWorker({
			run,
			spawnAndRun: () => Promise.reject(new ConcurrencyLimitError('search', 3, 3))
		});
		const id = enqueueMovie('m1');

		w.fillSlots();
		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('queued'));

		expect(service.getJob(id)).toMatchObject({ attempt: 0 });
		expect(run).not.toHaveBeenCalled();
	});
});

describe('start', () => {
	it('puts searches interrupted by a restart back in the queue and runs them', async () => {
		const id = enqueueMovie('m1');
		service.claimNext();
		const run = vi.fn().mockResolvedValue(done());
		const w = makeWorker({ run });

		w.start();
		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('completed'));

		expect(service.getJob(id)?.attempt).toBe(2);
	});

	it('picks a new job up as soon as it is queued', async () => {
		const run = vi.fn().mockResolvedValue(done());
		const w = makeWorker({ run, pollMs: 60_000 });
		w.start();
		await flush();

		const id = enqueueMovie('m1');

		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('completed'));
	});
});

describe('search context', () => {
	it('gives the search its signal, and goes inert once the search ended', async () => {
		let seen: AbortSignal | undefined;
		let later: () => AbortSignal | undefined = () => undefined;
		const run = vi.fn(async () => {
			seen = currentSearchJobSignal();
			later = () => currentSearchJobSignal();
			return done();
		});
		const w = makeWorker({ run });
		const id = enqueueMovie('m1');

		w.fillSlots();
		await vi.waitFor(() => expect(service.getJob(id)?.status).toBe('completed'));

		expect(seen).toBeInstanceOf(AbortSignal);
		expect(later()).toBeUndefined();
	});
});
