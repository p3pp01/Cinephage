/**
 * A task run interrupted by a crash or restart must not stay "running" in
 * task history forever, and the boot-time cleanup must never fail a run this
 * process has already started.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb, type TestDatabase } from '../../../test/db-helper';
import { taskHistory } from '#lib/server/db/schema.js';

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

const { getTaskHistoryService } = await import('./TaskHistoryService');

function row(id: string) {
	return testDb.db.select().from(taskHistory).where(eq(taskHistory.id, id)).get();
}

describe('TaskHistoryService.cleanupStaleRunning', () => {
	beforeEach(() => {
		testDb.db.delete(taskHistory).run();
	});

	it('fails runs left over from before this process started', async () => {
		const service = getTaskHistoryService();
		testDb.db
			.insert(taskHistory)
			.values({
				id: 'stale',
				taskId: 'missing',
				status: 'running',
				startedAt: '2020-01-01T00:00:00.000Z'
			})
			.run();

		await service.cleanupStaleRunning();

		const stale = row('stale');
		expect(stale?.status).toBe('failed');
		expect(stale?.errors).toEqual(['Server restarted while task was running']);
		expect(stale?.completedAt).toBeTruthy();
	});

	it('leaves runs started by this process, finished runs and their abort handles alone', async () => {
		const service = getTaskHistoryService();
		const ctx = await service.createExecutionContext('upgrade');
		testDb.db
			.insert(taskHistory)
			.values({
				id: 'done',
				taskId: 'missing',
				status: 'completed',
				startedAt: '2020-01-01T00:00:00.000Z'
			})
			.run();

		await service.cleanupStaleRunning();

		expect(row(ctx.historyId)?.status).toBe('running');
		expect(row('done')?.status).toBe('completed');
		expect(service.isTaskRunning('upgrade')).toBe(true);
		expect(await service.cancelTask('upgrade')).toBe(true);
	});
});
