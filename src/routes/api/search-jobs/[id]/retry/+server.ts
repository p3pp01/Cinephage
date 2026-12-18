/** POST /api/search-jobs/:id/retry - queue a search that gave up (or was cancelled) again. */
import type { RequestHandler } from './$types.js';
import { requireAdmin } from '#lib/server/auth/authorization.js';
import { searchJobService } from '#lib/server/search-jobs/SearchJobService.js';

export const POST: RequestHandler = async (event) => {
	const authError = requireAdmin(event);
	if (authError) return authError;

	const result = searchJobService.retry(event.params.id);
	switch (result.status) {
		case 'not_found':
			return Response.json({ success: false, error: 'Search job not found' }, { status: 404 });
		case 'not_retryable':
			return Response.json(
				{ success: false, error: 'Only a search that gave up or was cancelled can be retried' },
				{ status: 409 }
			);
		default:
			return Response.json({ success: true, result: result.status, job: result.job });
	}
};
