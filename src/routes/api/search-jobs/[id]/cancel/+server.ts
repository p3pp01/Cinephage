/** POST /api/search-jobs/:id/cancel - drop a waiting search or stop a running one. */
import type { RequestHandler } from './$types.js';
import { requireAdmin } from '#lib/server/auth/authorization.js';
import { getSearchJobWorker } from '#lib/server/search-jobs/SearchJobWorker.js';

export const POST: RequestHandler = async (event) => {
	const authError = requireAdmin(event);
	if (authError) return authError;

	const result = getSearchJobWorker().cancel(event.params.id);
	if (result === 'not_found') {
		return Response.json({ success: false, error: 'Search job not found' }, { status: 404 });
	}
	if (result === 'not_cancellable') {
		return Response.json({ success: false, error: 'Search job already finished' }, { status: 409 });
	}
	return Response.json({ success: true, result });
};
