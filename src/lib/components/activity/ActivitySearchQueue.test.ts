// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import type { SearchJobView } from '#lib/types/search-jobs.js';

const api = vi.hoisted(() => ({
	listSearchJobs: vi.fn(),
	cancelSearchJob: vi.fn(),
	retrySearchJob: vi.fn()
}));
vi.mock('#lib/api/search-jobs.js', () => api);
vi.mock('#lib/stores/toast.svelte.js', () => ({
	toasts: { success: vi.fn(), error: vi.fn() }
}));

const { default: ActivitySearchQueue } = await import('./ActivitySearchQueue.svelte');

function job(overrides: Partial<SearchJobView>): SearchJobView {
	return {
		id: 'job',
		movieId: 'movie-1',
		seriesId: null,
		mediaType: 'movie',
		title: 'Dune',
		source: 'library_add',
		status: 'queued',
		attempt: 0,
		maxAttempts: 5,
		nextAttemptAt: null,
		cancelRequested: false,
		lastError: null,
		episodeIds: null,
		createdAt: '2026-12-18T10:00:00.000Z',
		startedAt: null,
		...overrides
	};
}

describe('ActivitySearchQueue', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		api.cancelSearchJob.mockResolvedValue({ success: true, result: 'cancelled' });
		api.retrySearchJob.mockResolvedValue({ success: true, result: 'queued' });
	});
	afterEach(() => cleanup());

	it('shows nothing while the queue is empty', async () => {
		api.listSearchJobs.mockResolvedValue({ success: true, jobs: [] });
		const { container } = render(ActivitySearchQueue);
		await waitFor(() => expect(api.listSearchJobs).toHaveBeenCalled());
		expect(container.textContent?.trim()).toBe('');
	});

	it('splits waiting searches from the ones that gave up', async () => {
		api.listSearchJobs.mockResolvedValue({
			success: true,
			jobs: [
				job({ id: 'a', title: 'Dune', status: 'running' }),
				job({
					id: 'b',
					title: 'Severance',
					mediaType: 'series',
					movieId: null,
					seriesId: 'series-1',
					source: 'redownload',
					episodeIds: ['e1', 'e2']
				}),
				job({
					id: 'c',
					title: 'Arrival',
					status: 'needs_attention',
					attempt: 5,
					lastError: 'All indexers unreachable'
				})
			]
		});
		render(ActivitySearchQueue);

		expect(await screen.findByText(/Search queue/)).toBeTruthy();
		expect(screen.getByText(/Needs attention/)).toBeTruthy();
		expect(screen.getByText('Searching')).toBeTruthy();
		expect(screen.getByText('2 episode(s)')).toBeTruthy();
		expect(screen.getByText('After failed download')).toBeTruthy();
		expect(screen.getByText('Attempt 5 of 5')).toBeTruthy();
		expect(screen.getByText('All indexers unreachable')).toBeTruthy();
	});

	it('retries and dismisses a search that gave up', async () => {
		api.listSearchJobs.mockResolvedValue({
			success: true,
			jobs: [job({ id: 'c', status: 'needs_attention', attempt: 5 })]
		});
		render(ActivitySearchQueue);

		await fireEvent.click(await screen.findByText('Retry'));
		expect(api.retrySearchJob).toHaveBeenCalledWith('c');

		await fireEvent.click(await screen.findByText('Dismiss'));
		expect(api.cancelSearchJob).toHaveBeenCalledWith('c');
	});

	it('cancels a waiting search', async () => {
		api.listSearchJobs.mockResolvedValue({ success: true, jobs: [job({ id: 'a' })] });
		render(ActivitySearchQueue);

		await fireEvent.click(await screen.findByLabelText('Cancel'));
		await waitFor(() => expect(api.cancelSearchJob).toHaveBeenCalledWith('a'));
	});
});
