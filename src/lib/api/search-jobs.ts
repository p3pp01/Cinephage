import type { SearchJobStatus, SearchJobView } from '#lib/types/search-jobs.js';
import { apiGet, apiPost } from './client.js';

/** Response of GET /api/search-jobs. */
export interface SearchJobListResponse {
	jobs: SearchJobView[];
}

export async function listSearchJobs(
	statuses: SearchJobStatus[] = ['queued', 'running', 'needs_attention']
) {
	return apiGet<SearchJobListResponse>('/api/search-jobs', {
		status: statuses.join(','),
		limit: '200'
	});
}

/** Drop a waiting search, stop a running one, or dismiss one that gave up. */
export async function cancelSearchJob(id: string) {
	return apiPost<{ result: 'cancelled' | 'cancel_requested' }>(
		`/api/search-jobs/${encodeURIComponent(id)}/cancel`
	);
}

export async function retrySearchJob(id: string) {
	return apiPost<{ result: 'queued' | 'already_queued' }>(
		`/api/search-jobs/${encodeURIComponent(id)}/retry`
	);
}
