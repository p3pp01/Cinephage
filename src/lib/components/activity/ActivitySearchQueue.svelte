<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		Clapperboard,
		Tv,
		Loader2,
		Clock,
		AlertTriangle,
		X,
		RotateCcw,
		ListOrdered
	} from '@lucide/svelte';
	import * as m from '#lib/paraglide/messages.js';
	import { listSearchJobs, cancelSearchJob, retrySearchJob } from '#lib/api/search-jobs.js';
	import { toasts } from '#lib/stores/toast.svelte.js';
	import { getMediaLink } from '#lib/utils/media-link.js';
	import { formatUpcomingTime } from '#lib/utils/format.js';
	import type { SearchJobSource, SearchJobView } from '#lib/types/search-jobs.js';

	/** How often the list refreshes while the tab is open and visible. */
	const POLL_MS = 15_000;
	/** Rows shown per section before "show all". */
	const COLLAPSED_ROWS = 8;

	let jobs = $state<SearchJobView[]>([]);
	let loaded = $state(false);
	let showAllQueued = $state(false);
	let busy = new SvelteSet<string>();

	const queued = $derived(jobs.filter((j) => j.status === 'queued' || j.status === 'running'));
	const attention = $derived(jobs.filter((j) => j.status === 'needs_attention'));
	const visibleQueued = $derived(showAllQueued ? queued : queued.slice(0, COLLAPSED_ROWS));

	const SOURCE_LABELS: Record<SearchJobSource, () => string> = {
		request: m.activity_searchQueue_source_request,
		library_add: m.activity_searchQueue_source_library_add,
		bulk_add: m.activity_searchQueue_source_bulk_add,
		redownload: m.activity_searchQueue_source_redownload,
		smart_list: m.activity_searchQueue_source_smart_list
	};

	async function load(): Promise<void> {
		try {
			const res = await listSearchJobs();
			jobs = res.jobs ?? [];
		} catch {
			// The history below stays usable; the next poll tries again.
		} finally {
			loaded = true;
		}
	}

	async function act(job: SearchJobView, action: 'cancel' | 'retry'): Promise<void> {
		busy.add(job.id);
		try {
			if (action === 'retry') {
				await retrySearchJob(job.id);
				toasts.success(m.activity_searchQueue_retried());
			} else {
				const res = await cancelSearchJob(job.id);
				toasts.success(
					res.result === 'cancel_requested'
						? m.activity_searchQueue_cancelRequested()
						: m.activity_searchQueue_cancelled()
				);
			}
		} catch {
			toasts.error(m.activity_searchQueue_actionFailed());
		} finally {
			busy.delete(job.id);
			await load();
		}
	}

	function isWaitingForRetry(job: SearchJobView): boolean {
		return (
			job.status === 'queued' &&
			!!job.nextAttemptAt &&
			new Date(job.nextAttemptAt).getTime() > Date.now()
		);
	}

	onMount(() => {
		void load();
		const timer = setInterval(() => {
			if (!document.hidden) void load();
		}, POLL_MS);
		return () => clearInterval(timer);
	});
</script>

{#snippet row(job: SearchJobView)}
	<li class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm hover:bg-base-200/50">
		<div class="flex min-w-0 flex-1 items-center gap-2">
			{#if job.mediaType === 'movie'}
				<Clapperboard class="h-4 w-4 shrink-0 text-base-content/40" />
			{:else}
				<Tv class="h-4 w-4 shrink-0 text-base-content/40" />
			{/if}
			{#if job.title}
				<a
					href={getMediaLink({ mediaType: job.mediaType, mediaId: (job.movieId ?? job.seriesId)! })}
					class="truncate font-medium hover:text-primary"
					title={job.title}
				>
					{job.title}
				</a>
			{:else}
				<span class="truncate text-base-content/50">{m.activity_searchQueue_unknownTitle()}</span>
			{/if}
			{#if job.episodeIds && job.episodeIds.length > 0}
				<span class="shrink-0 text-xs text-base-content/50">
					{m.activity_searchQueue_episodes({ count: job.episodeIds.length })}
				</span>
			{/if}
		</div>

		<span class="badge badge-ghost badge-sm">{SOURCE_LABELS[job.source]?.() ?? job.source}</span>

		<span class="flex shrink-0 items-center gap-1 text-xs text-base-content/60">
			{#if job.status === 'running'}
				<Loader2 class="h-3 w-3 animate-spin text-info" />
				{job.cancelRequested ? m.activity_searchQueue_stopping() : m.activity_searchQueue_running()}
			{:else if job.status === 'needs_attention'}
				<AlertTriangle class="h-3 w-3 text-warning" />
				{m.activity_searchQueue_attempt({ attempt: job.attempt, max: job.maxAttempts })}
			{:else if isWaitingForRetry(job)}
				<Clock class="h-3 w-3" />
				{m.activity_searchQueue_retryAt({ time: formatUpcomingTime(job.nextAttemptAt) })}
			{:else}
				<Clock class="h-3 w-3" />
				{m.activity_searchQueue_waiting()}
			{/if}
		</span>

		{#if job.status !== 'needs_attention' && job.attempt > 0}
			<span class="shrink-0 text-xs text-base-content/40">
				{m.activity_searchQueue_attempt({ attempt: job.attempt, max: job.maxAttempts })}
			</span>
		{/if}

		<div class="flex shrink-0 items-center gap-1">
			{#if job.status === 'needs_attention'}
				<button
					type="button"
					class="btn gap-1 btn-outline btn-xs"
					disabled={busy.has(job.id)}
					onclick={() => act(job, 'retry')}
				>
					<RotateCcw class="h-3 w-3" />
					{m.activity_searchQueue_retry()}
				</button>
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					disabled={busy.has(job.id)}
					onclick={() => act(job, 'cancel')}
				>
					{m.activity_searchQueue_dismiss()}
				</button>
			{:else}
				<button
					type="button"
					class="btn gap-1 btn-ghost btn-xs"
					disabled={busy.has(job.id) || job.cancelRequested}
					title={m.activity_searchQueue_cancel()}
					aria-label={m.activity_searchQueue_cancel()}
					onclick={() => act(job, 'cancel')}
				>
					<X class="h-3.5 w-3.5" />
				</button>
			{/if}
		</div>

		{#if job.lastError && (job.status === 'needs_attention' || isWaitingForRetry(job))}
			<p class="w-full truncate pl-6 text-xs text-base-content/45" title={job.lastError}>
				{job.lastError}
			</p>
		{/if}
	</li>
{/snippet}

{#if loaded && (queued.length > 0 || attention.length > 0)}
	<div class="space-y-4">
		{#if attention.length > 0}
			<section class="rounded-lg border border-warning/30 bg-base-100 shadow-sm">
				<header class="flex items-start gap-2 border-b border-base-content/10 px-4 py-3">
					<AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-warning" />
					<div>
						<h3 class="text-sm font-semibold">
							{m.activity_searchQueue_attentionTitle()}
							<span class="ml-1 text-base-content/50">({attention.length})</span>
						</h3>
						<p class="text-xs text-base-content/60">{m.activity_searchQueue_attentionHint()}</p>
					</div>
				</header>
				<ul class="divide-y divide-base-content/8">
					{#each attention as job (job.id)}
						{@render row(job)}
					{/each}
				</ul>
			</section>
		{/if}

		{#if queued.length > 0}
			<section class="rounded-lg border border-base-content/12 bg-base-100 shadow-sm">
				<header class="flex items-start gap-2 border-b border-base-content/10 px-4 py-3">
					<ListOrdered class="mt-0.5 h-4 w-4 shrink-0 text-base-content/50" />
					<div>
						<h3 class="text-sm font-semibold">
							{m.activity_searchQueue_title()}
							<span class="ml-1 text-base-content/50">({queued.length})</span>
						</h3>
						<p class="text-xs text-base-content/60">{m.activity_searchQueue_hint()}</p>
					</div>
				</header>
				<ul class="divide-y divide-base-content/8">
					{#each visibleQueued as job (job.id)}
						{@render row(job)}
					{/each}
				</ul>
				{#if queued.length > COLLAPSED_ROWS}
					<div class="border-t border-base-content/10 px-4 py-2 text-center">
						<button
							type="button"
							class="btn btn-ghost btn-xs"
							onclick={() => (showAllQueued = !showAllQueued)}
						>
							{showAllQueued ? m.common_showLess() : m.common_showMore()}
						</button>
					</div>
				{/if}
			</section>
		{/if}
	</div>
{/if}
