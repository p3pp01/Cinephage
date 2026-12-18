/**
 * Client-safe shapes of the persistent search queue (UP-01), shared by the
 * search-jobs API, the requests API and the pages that show them.
 */

export type SearchJobSource = 'request' | 'library_add' | 'bulk_add' | 'redownload' | 'smart_list';

export type SearchJobStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'needs_attention';

/** One row of GET /api/search-jobs. */
export interface SearchJobView {
	id: string;
	movieId: string | null;
	seriesId: string | null;
	mediaType: 'movie' | 'series';
	title: string | null;
	source: SearchJobSource;
	status: SearchJobStatus;
	attempt: number;
	maxAttempts: number;
	nextAttemptAt: string | null;
	cancelRequested: boolean;
	lastError: string | null;
	episodeIds: string[] | null;
	createdAt: string;
	startedAt: string | null;
}

/**
 * Where the automatic search of a request stands, shown on its card while
 * the request waits for a download. "retrying" is a waiting search whose
 * next try is scheduled; "queued" waits only for a free slot.
 */
export interface RequestSearchStatus {
	state: 'queued' | 'retrying' | 'running' | 'needs_attention';
	attempt: number;
	maxAttempts: number;
	nextAttemptAt: string | null;
}
