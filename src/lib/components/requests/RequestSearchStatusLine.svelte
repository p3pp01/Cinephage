<script lang="ts">
	import { Loader2, Clock, AlertTriangle, Search } from '@lucide/svelte';
	import * as m from '#lib/paraglide/messages.js';
	import { formatUpcomingTime } from '#lib/utils/format.js';
	import type { RequestSearchStatus } from '#lib/types/search-jobs.js';

	let { status }: { status: RequestSearchStatus } = $props();
</script>

{#if status.state === 'running'}
	<div class="mt-0.5 flex items-center gap-1 text-xs text-info">
		<Loader2 class="h-3 w-3 animate-spin" />
		<span>{m.requests_searchRunning()}</span>
	</div>
{:else if status.state === 'retrying'}
	<div class="mt-0.5 flex items-center gap-1 text-xs text-base-content/60">
		<Clock class="h-3 w-3" />
		<span>{m.requests_searchRetryAt({ time: formatUpcomingTime(status.nextAttemptAt) })}</span>
	</div>
{:else if status.state === 'needs_attention'}
	<div class="mt-0.5 flex items-center gap-1 text-xs text-warning">
		<AlertTriangle class="h-3 w-3" />
		<span>{m.requests_searchNeedsAttention({ count: status.attempt })}</span>
	</div>
{:else}
	<div class="mt-0.5 flex items-center gap-1 text-xs text-base-content/60">
		<Search class="h-3 w-3" />
		<span>{m.requests_searchQueued()}</span>
	</div>
{/if}
