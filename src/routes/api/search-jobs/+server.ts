/**
 * GET /api/search-jobs?status=queued,running,needs_attention&limit=100
 *
 * The persistent search-on-add queue: what waits, what runs, what gave up.
 */
import { inArray } from 'drizzle-orm';
import type { RequestHandler } from './$types.js';
import { requireAdmin } from '#lib/server/auth/authorization.js';
import { db } from '#lib/server/db/index.js';
import { movies, series } from '#lib/server/db/schema.js';
import {
	searchJobService,
	type SearchJobStatus
} from '#lib/server/search-jobs/SearchJobService.js';

const STATUSES: readonly SearchJobStatus[] = [
	'queued',
	'running',
	'completed',
	'cancelled',
	'needs_attention'
];

export const GET: RequestHandler = async (event) => {
	const authError = requireAdmin(event);
	if (authError) return authError;

	const requested = (event.url.searchParams.get('status') ?? 'queued,running,needs_attention')
		.split(',')
		.map((s) => s.trim())
		.filter((s): s is SearchJobStatus => (STATUSES as readonly string[]).includes(s));
	const limit = Number.parseInt(event.url.searchParams.get('limit') ?? '100', 10);

	const jobs = searchJobService.list({
		statuses: requested,
		limit: Number.isFinite(limit) ? limit : 100
	});

	const movieIds = jobs.map((j) => j.movieId).filter((id): id is string => !!id);
	const seriesIds = jobs.map((j) => j.seriesId).filter((id): id is string => !!id);
	const titles = new Map<string, string>();
	if (movieIds.length > 0) {
		for (const row of db
			.select({ id: movies.id, title: movies.title })
			.from(movies)
			.where(inArray(movies.id, movieIds))
			.all()) {
			titles.set(row.id, row.title);
		}
	}
	if (seriesIds.length > 0) {
		for (const row of db
			.select({ id: series.id, title: series.title })
			.from(series)
			.where(inArray(series.id, seriesIds))
			.all()) {
			titles.set(row.id, row.title);
		}
	}

	return Response.json({
		success: true,
		jobs: jobs.map((job) => ({
			...job,
			mediaType: job.movieId ? 'movie' : 'series',
			title: titles.get((job.movieId ?? job.seriesId) as string) ?? null
		}))
	});
};
