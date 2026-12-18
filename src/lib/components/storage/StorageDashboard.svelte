<script lang="ts">
	import { resolvePath } from '#lib/utils/routing.js';
	import {
		ShieldCheck,
		AlertTriangle,
		Library as LibraryIcon,
		BarChart3,
		CheckCircle,
		ChevronRight,
		ChevronDown,
		Film,
		Tv,
		EighthNotes
	} from '@lucide/svelte';
	import type {
		StorageSummary,
		ScanSuccess,
		ServerStatus,
		LibraryBreakdownItem,
		RootFolderBreakdownItem
	} from './utils.js';
	import {
		formatBytes,
		formatTimestamp,
		getRootFolderTotalBytes,
		getScanTone,
		getServerTypeBadgeClass,
		getSyncStatusColor
	} from './utils.js';
	import StorageTile from './StorageTile.svelte';
	import RankedList, { type RankedListItem } from './RankedList.svelte';
	import { BreakdownBar } from '#lib/components/ui/index.js';
	import * as m from '#lib/paraglide/messages.js';

	type BreakdownItem = { label: string; count: number };

	type PlayedItem = RankedListItem & {
		playCount?: number;
		resolution: string | null;
	};

	type Insight = {
		id: string;
		insightType: string;
		severity: 'info' | 'warning' | 'critical';
		title: string;
		summary: string | null;
		reclaimableBytes: number | null;
		detailsJson: string | null;
		itemCount: number;
	};

	interface Props {
		storage: StorageSummary;
		libraryBreakdown: LibraryBreakdownItem[];
		rootFolderBreakdown: RootFolderBreakdownItem[];
		insights: Insight[];
		mediaServerStats: {
			uniqueItems: number;
			totalPlays: number;
			resolutionBreakdown: BreakdownItem[];
			codecBreakdown: BreakdownItem[];
			hdrBreakdown: BreakdownItem[];
			audioCodecBreakdown: BreakdownItem[];
			music: {
				plays: number;
				tracks: number;
				topArtists: Array<{ name: string; plays: number }>;
				topAlbums: Array<{ artist: string | null; album: string; plays: number; tracks: number }>;
				formatBreakdown: BreakdownItem[];
			};
		};
		topMovies: PlayedItem[];
		topShows: PlayedItem[];
		scanError: string | null;
		scanSuccess: ScanSuccess | null;
		serverStatuses: ServerStatus[];
		onOpenInsight?: (insight: Insight) => void;
	}

	let {
		storage,
		libraryBreakdown,
		rootFolderBreakdown,
		insights,
		mediaServerStats,
		topMovies,
		topShows,
		scanError,
		scanSuccess,
		serverStatuses,
		onOpenInsight
	}: Props = $props();

	const baseUrl = resolvePath('/settings/monitoring/status');

	/** Media Explorer filtered by one technical value (or other filter). */
	function mediaHref(params: Record<string, string>): string {
		return `${baseUrl}/media?${new URLSearchParams(params).toString()}`;
	}

	// --- Capacity ---
	// Each filesystem is counted once (folders sharing a volume share it), and
	// tracked media is told apart from everything else stored on those disks.
	const totalCapacity = $derived(storage.capacity.totalBytes);
	const filesystemUsedBytes = $derived(storage.capacity.usedBytes);
	const otherUsedBytes = $derived(Math.max(0, filesystemUsedBytes - storage.totalUsedBytes));
	const capacityPercent = $derived(
		totalCapacity > 0 ? Math.round((filesystemUsedBytes / totalCapacity) * 100) : 0
	);
	const folderCount = $derived(rootFolderBreakdown.length);
	const filesystemCount = $derived(storage.capacity.filesystemCount);
	let foldersExpanded = $state(false);

	// --- Insights ---
	const criticalCount = $derived(insights.filter((i) => i.severity === 'critical').length);
	const warningCount = $derived(insights.filter((i) => i.severity === 'warning').length);
	const infoCount = $derived(insights.filter((i) => i.severity === 'info').length);
	const healthStatus = $derived(
		criticalCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'success'
	);
	const healthLabel = $derived(
		criticalCount > 0
			? m.storage_dashboard_criticalCount({ count: criticalCount })
			: warningCount > 0
				? warningCount === 1
					? m.storage_dashboard_warningsOne()
					: m.storage_dashboard_warningsMany({ count: warningCount })
				: m.status_healthy()
	);
	const priorityInsights = $derived(insights.slice(0, 3));
	function priorityLabel(index: number): string {
		return index === 0 ? m.storage_dashboard_highestPriority() : m.storage_dashboard_nextPriority();
	}

	function severityDot(sev: string): string {
		return sev === 'critical' ? 'bg-error' : sev === 'warning' ? 'bg-warning' : 'bg-info';
	}

	// --- Compact cards ---
	const libraryCount = $derived(libraryBreakdown.length);
	const totalItems = $derived(libraryBreakdown.reduce((sum, l) => sum + l.itemCount, 0));
	const belowCutoffCount = $derived(
		insights.find((i) => i.insightType === 'quality-below-cutoff')?.itemCount ?? 0
	);

	// --- Charts ---
	type ChartSegment = { label: string; value: number; colorClass?: string; href?: string | null };

	const storageTypeSegments = $derived(
		(
			[
				{
					label: m.common_movies(),
					value: storage.moviesUsedBytes,
					colorClass: 'bg-primary',
					href: mediaHref({ type: 'movie' })
				},
				{
					label: m.settings_general_tv(),
					value: storage.tvUsedBytes,
					colorClass: 'bg-secondary',
					href: mediaHref({ type: 'tv' })
				},
				{
					label: m.settings_general_subtitlesLabel(),
					value: storage.subtitlesUsedBytes,
					colorClass: 'bg-accent',
					href: null
				}
			] satisfies ChartSegment[]
		).filter((s) => s.value > 0)
	);

	const libraryStorageSegments = $derived(
		libraryBreakdown
			.filter((l) => l.usedBytes > 0)
			.map((l): ChartSegment => ({
				label: l.name,
				value: l.usedBytes,
				href: l.mediaType === 'movie' || l.mediaType === 'tv' ? mediaHref({ library: l.id }) : null
			}))
	);

	function technicalSegments(items: BreakdownItem[], param: string): ChartSegment[] {
		return items.map((item) => ({
			label: item.label,
			value: item.count,
			href: mediaHref({ [param]: item.label })
		}));
	}

	const resolutionSegments = $derived(
		technicalSegments(mediaServerStats.resolutionBreakdown, 'resolution')
	);
	const resolutionFileCount = $derived(resolutionSegments.reduce((sum, s) => sum + s.value, 0));
	const codecSegments = $derived(technicalSegments(mediaServerStats.codecBreakdown, 'videoCodec'));
	const hdrSegments = $derived(technicalSegments(mediaServerStats.hdrBreakdown, 'hdrFormat'));
	const audioSegments = $derived(
		technicalSegments(mediaServerStats.audioCodecBreakdown, 'audioCodec')
	);

	const chartSections = $derived(
		[
			{
				title: m.storage_dashboard_storageByType(),
				segments: storageTypeSegments,
				totalLabel: formatBytes(storage.totalUsedBytes),
				formatValues: true
			},
			{
				title: m.storage_dashboard_storageByLibrary(),
				segments: libraryStorageSegments,
				totalLabel:
					libraryCount === 1
						? m.storage_dashboard_librariesTotalOne({ size: formatBytes(storage.totalUsedBytes) })
						: m.storage_dashboard_librariesTotalMany({
								size: formatBytes(storage.totalUsedBytes),
								count: libraryCount
							}),
				formatValues: true
			},
			{
				title: m.search_labelResolution(),
				segments: resolutionSegments,
				// Segments count movie and episode files, so the total does too.
				totalLabel:
					resolutionFileCount === 1
						? m.storage_dashboard_filesOne()
						: m.storage_dashboard_filesMany({ count: resolutionFileCount }),
				formatValues: false
			},
			{
				title: m.search_labelCodec(),
				segments: codecSegments,
				totalLabel: m.storage_dashboard_codecs({ count: codecSegments.length }),
				formatValues: false
			},
			{
				title: 'HDR / SDR',
				segments: hdrSegments,
				totalLabel: m.storage_dashboard_formats({ count: hdrSegments.length }),
				formatValues: false
			},
			{
				title: m.search_labelAudioCodec(),
				segments: audioSegments,
				totalLabel: m.storage_dashboard_codecs({ count: audioSegments.length }),
				formatValues: false
			}
		].filter((c) => c.segments.length > 0)
	);

	const segmentHrefs = $derived(
		new Map(
			chartSections.map((section) => [
				section.title,
				new Map(section.segments.map((s) => [s.label, s.href ?? null]))
			])
		)
	);

	function playsLabel(count: number | undefined): string {
		const n = count ?? 0;
		return n === 1 ? m.storage_dashboard_playsOne() : m.storage_dashboard_playsMany({ count: n });
	}

	/** Scan / sync run status as shown in the status strip; unknown values pass through. */
	function statusLabel(status: string): string {
		switch (status) {
			case 'running':
				return m.storage_dashboard_statusRunning();
			case 'completed':
				return m.storage_dashboard_statusCompleted();
			case 'failed':
				return m.storage_dashboard_statusFailed();
			case 'pending':
				return m.storage_dashboard_statusPending();
			default:
				return status;
		}
	}

	const lastScan = $derived(storage.health.lastScan);
	const lastScanResult = $derived.by(() => {
		if (!lastScan) return null;
		if (lastScan.status === 'failed') return lastScan.errorMessage ?? statusLabel('failed');
		if (lastScan.status !== 'completed') return statusLabel(lastScan.status);
		const parts = [m.storage_dashboard_filesScanned({ count: lastScan.filesScanned })];
		if (lastScan.filesAdded > 0)
			parts.push(m.storage_dashboard_filesAdded({ count: lastScan.filesAdded }));
		if (lastScan.filesRemoved > 0)
			parts.push(m.storage_dashboard_filesRemoved({ count: lastScan.filesRemoved }));
		if (lastScan.unmatchedFiles > 0)
			parts.push(m.storage_common_unmatched({ count: lastScan.unmatchedFiles }));
		return parts.join(' · ');
	});
</script>

<!-- Scan alerts (transient one-shot feedback) -->
{#if scanError}
	<div class="mb-4 alert alert-error">
		<AlertTriangle class="h-5 w-5" />
		<span>{scanError}</span>
	</div>
{/if}

{#if scanSuccess}
	<div class="mb-4 alert alert-success">
		<CheckCircle class="h-5 w-5" />
		<span>{scanSuccess.message}</span>
	</div>
{/if}

<!-- STATUS STRIP: library scan and media-server stats sync, each with its own
result and timestamp (one line per media server). -->
<div class="divide-y divide-base-300 rounded-lg border border-base-300 bg-base-100 text-sm">
	<div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
		<span class="inline-block h-2 w-2 shrink-0 rounded-full {getScanTone(lastScan?.status)}"></span>
		<span class="font-medium text-base-content/80">{m.storage_dashboard_libraryScan()}</span>
		{#if lastScan}
			<span class="min-w-0 truncate text-base-content/60">{lastScanResult}</span>
			<span class="ml-auto shrink-0 text-xs text-base-content/50">
				{formatTimestamp(lastScan.completedAt ?? lastScan.startedAt)}
			</span>
		{:else}
			<span class="text-base-content/50">{m.settings_general_noScanHistory()}</span>
		{/if}
	</div>
	{#if serverStatuses.length === 0}
		<div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
			<span class="inline-block h-2 w-2 shrink-0 rounded-full bg-base-content/20"></span>
			<span class="font-medium text-base-content/80">{m.storage_dashboard_mediaServerSync()}</span>
			<span class="text-base-content/50">
				{m.storage_dashboard_noMediaServerPrefix()}
				<a href={resolvePath('/settings/integrations/media-browsers')} class="link">
					{m.storage_dashboard_connectOne()}
				</a>
			</span>
		</div>
	{:else}
		{#each serverStatuses as server (server.serverId)}
			<div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
				<span
					class="inline-block h-2 w-2 shrink-0 rounded-full {server.lastSyncStatus === 'completed'
						? 'bg-success'
						: server.lastSyncStatus === 'failed'
							? 'bg-error'
							: 'bg-warning'}"
				></span>
				<span class="font-medium text-base-content/80">{m.storage_dashboard_mediaServerSync()}</span
				>
				<span class="inline-flex items-center gap-1.5 text-base-content/70">
					<span class="badge badge-xs {getServerTypeBadgeClass(server.serverType)}"></span>
					{server.serverName}
				</span>
				<span class="badge badge-xs {getSyncStatusColor(server.lastSyncStatus, server.lastSyncAt)}">
					{statusLabel(server.lastSyncStatus ?? 'pending')}
				</span>
				<span class="text-xs text-base-content/50"
					>{server.itemCount === 1
						? m.status_media_itemsOne()
						: m.status_media_itemsMany({ count: server.itemCount })}</span
				>
				<span class="ml-auto shrink-0 text-xs text-base-content/50">
					{formatTimestamp(server.lastSyncAt)}
				</span>
			</div>
		{/each}
	{/if}
</div>

<!-- PRIORITY INSIGHTS + HEALTH INSIGHTS -->
<div class="mt-4 grid gap-3 lg:grid-cols-4">
	<div class="min-w-0 lg:col-span-3">
		<h3 class="mb-2 text-sm font-semibold text-base-content/70">
			{m.storage_dashboard_priorityInsights()}
		</h3>
		{#if priorityInsights.length === 0}
			<div
				class="flex items-center gap-2 rounded-lg border border-success/20 bg-success/5 p-3 text-sm text-base-content/60"
			>
				<CheckCircle class="h-4 w-4 shrink-0 text-success" />
				<span>{m.storage_dashboard_allHealthy()}</span>
			</div>
		{:else}
			<!-- auto-fit: one or two insights share the row instead of each
			taking a third of it. -->
			<div class="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
				{#each priorityInsights as insight, i (insight.id)}
					<button
						type="button"
						onclick={() => onOpenInsight?.(insight)}
						class="card min-w-0 bg-base-200 p-3 text-left transition-colors hover:bg-base-300/70"
					>
						<span class="text-[11px] font-semibold tracking-wide text-base-content/40 uppercase">
							{priorityLabel(i)}
						</span>
						<span class="mt-1 flex items-center gap-2">
							<span
								class="inline-block h-2 w-2 shrink-0 rounded-full {severityDot(insight.severity)}"
							></span>
							<span class="min-w-0 flex-1 truncate text-sm font-medium">{insight.title}</span>
							{#if insight.itemCount > 1}
								<span class="shrink-0 text-xs text-base-content/50">{insight.itemCount}</span>
							{/if}
						</span>
						{#if insight.summary}
							<span class="mt-1 line-clamp-2 text-xs text-base-content/50">{insight.summary}</span>
						{/if}
					</button>
				{/each}
			</div>
		{/if}
	</div>
	<div class="min-w-0">
		<h3 class="mb-2 text-sm font-semibold text-base-content/70">
			{m.storage_dashboard_healthInsights()}
		</h3>
		<a
			href={`${baseUrl}/insights`}
			class="card flex h-[calc(100%-1.75rem)] min-h-20 flex-col justify-center gap-1 bg-base-200 p-3 transition-colors hover:bg-base-300/70"
		>
			<span class="flex items-center gap-2">
				<ShieldCheck
					class="h-4 w-4 {healthStatus === 'success'
						? 'text-success'
						: healthStatus === 'warning'
							? 'text-warning'
							: 'text-error'}"
				/>
				<span class="text-lg font-bold">{healthLabel}</span>
			</span>
			<span class="text-xs text-base-content/50">
				{#if insights.length === 0}
					{m.storage_dashboard_noIssues()}
				{:else}
					{m.storage_dashboard_severityCounts({
						critical: criticalCount,
						warning: warningCount,
						info: infoCount
					})}
				{/if}
			</span>
		</a>
	</div>
</div>

<!-- CAPACITY + USAGE -->
<div class="card mt-4 bg-base-200">
	<div class="flex items-center justify-between border-b border-base-300 px-4 py-3">
		<h3 class="text-sm font-semibold text-base-content/70">
			{m.storage_dashboard_capacityUsage()}
		</h3>
		<a href={`${baseUrl}/folders`} class="btn gap-1 btn-ghost btn-xs">
			{m.storage_dashboard_manageFolders()}
			<ChevronRight class="h-3 w-3" />
		</a>
	</div>
	<div class="grid gap-4 p-4 sm:grid-cols-3">
		<div class="min-w-0">
			<div class="text-xs text-base-content/50">{m.storage_dashboard_usedTotal()}</div>
			{#if totalCapacity > 0}
				<div class="mt-0.5 text-lg font-bold">
					{formatBytes(filesystemUsedBytes)}
					<span class="text-sm font-normal text-base-content/50">
						/ {formatBytes(totalCapacity)} ({capacityPercent}%)
					</span>
				</div>
				<div class="mt-1.5 flex h-2 overflow-hidden rounded-full bg-base-300/60">
					<div
						class="h-full bg-primary"
						style="width: {(Math.min(storage.totalUsedBytes, totalCapacity) / totalCapacity) *
							100}%"
						title={m.storage_dashboard_trackedMediaTooltip({
							size: formatBytes(storage.totalUsedBytes)
						})}
					></div>
					<div
						class="h-full bg-warning/60"
						style="width: {(otherUsedBytes / totalCapacity) * 100}%"
						title={m.storage_dashboard_otherFilesTooltip({ size: formatBytes(otherUsedBytes) })}
					></div>
				</div>
				<div class="mt-1 flex flex-wrap gap-x-3 text-xs text-base-content/50">
					<span class="inline-flex items-center gap-1">
						<span class="inline-block h-2 w-2 rounded-full bg-primary"
						></span>{m.storage_dashboard_trackedMedia()}
					</span>
					<span class="inline-flex items-center gap-1">
						<span class="inline-block h-2 w-2 rounded-full bg-warning/60"
						></span>{m.storage_dashboard_otherFiles()}
					</span>
				</div>
			{:else}
				<div class="mt-0.5 text-sm text-base-content/50">{m.storage_dashboard_noDiskData()}</div>
			{/if}
		</div>
		<div class="min-w-0">
			<div class="text-xs text-base-content/50">{m.storage_dashboard_availableSpace()}</div>
			<div class="mt-0.5 text-lg font-bold">
				{totalCapacity > 0 ? formatBytes(storage.capacity.freeBytes) : '-'}
			</div>
			<div class="text-xs text-base-content/50">
				{filesystemCount === 1
					? m.storage_dashboard_disksOne()
					: m.storage_dashboard_disksMany({ count: filesystemCount })} &middot; {folderCount === 1
					? m.storage_dashboard_foldersOne()
					: m.storage_dashboard_foldersMany({ count: folderCount })}
			</div>
		</div>
		<div class="min-w-0">
			<div class="text-xs text-base-content/50">{m.storage_dashboard_trackedMedia()}</div>
			<div class="mt-0.5 text-lg font-bold">{formatBytes(storage.totalUsedBytes)}</div>
			<div class="text-xs text-base-content/50">
				{storage.movieCount === 1
					? m.storage_common_moviesOne()
					: m.storage_common_moviesCount({ count: storage.movieCount })} &middot; {m.storage_common_seriesCount(
					{ count: storage.seriesCount }
				)}
			</div>
		</div>
	</div>
	{#if rootFolderBreakdown.length > 0}
		<div class="border-t border-base-300">
			<button
				type="button"
				class="flex w-full items-center gap-1.5 px-4 py-2.5 text-left text-sm text-base-content/70 hover:bg-base-300/40"
				onclick={() => (foldersExpanded = !foldersExpanded)}
				aria-expanded={foldersExpanded}
			>
				<ChevronDown
					class="h-3.5 w-3.5 transition-transform {foldersExpanded ? '' : '-rotate-90'}"
				/>
				{m.storage_dashboard_folderBreakdown()}
			</button>
			{#if foldersExpanded}
				<div class="grid gap-3 px-4 pb-4 sm:grid-cols-2">
					{#each rootFolderBreakdown as folder (folder.id)}
						<!-- usedBytes is the tracked media attributed to this folder (by
						each item's own root folder). The bar's denominator is the
						filesystem's real size from statfs(), so space taken by other
						files on the volume shows as its own segment. -->
						{@const total = getRootFolderTotalBytes(folder) ?? 0}
						{@const free = Math.min(Number(folder.freeSpaceBytes ?? 0), total)}
						{@const tracked = Math.min(folder.usedBytes, Math.max(0, total - free))}
						{@const other = Math.max(0, total - free - tracked)}
						<div class="min-w-0">
							<div class="mb-1 flex items-center justify-between gap-2 text-xs">
								<span class="min-w-0 flex-1 truncate text-base-content/70">{folder.name}</span>
								<span class="shrink-0 text-base-content/50">
									{total > 0 ? `${Math.round(((total - free) / total) * 100)}%` : '?'}
								</span>
							</div>
							{#if total > 0}
								<div class="flex h-2 overflow-hidden rounded-full bg-base-300/60">
									<div
										class="h-full bg-primary"
										style="width: {(tracked / total) * 100}%"
										title={m.storage_dashboard_trackedMediaTooltip({
											size: formatBytes(folder.usedBytes)
										})}
										role="img"
										aria-label={m.storage_dashboard_folderTrackedAria({
											name: folder.name,
											used: formatBytes(folder.usedBytes),
											total: formatBytes(total)
										})}
									></div>
									<div
										class="h-full bg-warning/60"
										style="width: {(other / total) * 100}%"
										title={m.storage_dashboard_otherFilesTooltip({ size: formatBytes(other) })}
										role="img"
										aria-label={m.storage_dashboard_otherFilesAria({ size: formatBytes(other) })}
									></div>
									<div
										class="h-full bg-success/30"
										style="width: {(free / total) * 100}%"
										title={m.settings_general_freeDiskUsage({ free: formatBytes(free) })}
										role="img"
										aria-label={m.storage_common_sizeFree({ size: formatBytes(free) })}
									></div>
								</div>
								<div class="mt-0.5 flex justify-between text-xs text-base-content/40">
									<span
										>{m.storage_dashboard_sizeTracked({
											size: formatBytes(folder.usedBytes)
										})}</span
									>
									<span
										>{m.storage_dashboard_freeOfTotal({
											free: formatBytes(free),
											total: formatBytes(total)
										})}</span
									>
								</div>
							{:else}
								<div class="flex h-2 items-center rounded-full bg-base-300/40">
									<span class="w-full text-center text-xs text-base-content/30"
										>{m.storage_dashboard_noDiskData()}</span
									>
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		</div>
	{/if}
</div>

<!-- LIBRARIES + PLAYBACK (compact, same size) -->
<div class="mt-4 grid gap-3 sm:grid-cols-2">
	<StorageTile
		icon={LibraryIcon}
		iconClass="bg-secondary/10 text-secondary"
		label={m.nav_libraries()}
		value={String(libraryCount)}
		context={totalItems === 1
			? m.storage_dashboard_itemsTrackedOne()
			: m.storage_dashboard_itemsTrackedMany({ count: totalItems })}
		href={`${baseUrl}/libraries`}
	/>
	<StorageTile
		icon={BarChart3}
		iconClass="bg-accent/10 text-accent"
		label={m.mediaExplorer_headerPlayback()}
		value={mediaServerStats.totalPlays > 0
			? m.storage_dashboard_totalPlays({ count: mediaServerStats.totalPlays })
			: serverStatuses.length === 0
				? m.storage_dashboard_noMediaServer()
				: m.storage_dashboard_noPlayData()}
		context={mediaServerStats.uniqueItems > 0
			? mediaServerStats.uniqueItems === 1
				? m.storage_dashboard_itemsTrackedOne()
				: m.storage_dashboard_itemsTrackedMany({ count: mediaServerStats.uniqueItems })
			: belowCutoffCount > 0
				? m.storage_dashboard_belowCutoff({ count: belowCutoffCount })
				: m.storage_dashboard_noQualityData()}
		href={`${baseUrl}/media`}
	/>
</div>

<!-- CHARTS: segments and legends link to the filtered Media Explorer -->
{#if chartSections.length > 0}
	<div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
		{#each chartSections as section (section.title)}
			{@const hrefs = segmentHrefs.get(section.title)}
			<div class="card min-w-0 bg-base-200 p-3">
				<div class="mb-2 flex items-center justify-between">
					<h3 class="text-xs font-semibold tracking-wide text-base-content/60 uppercase">
						{section.title}
					</h3>
					<span class="text-xs text-base-content/40">{section.totalLabel}</span>
				</div>
				<BreakdownBar
					segments={section.segments}
					variant="thin"
					showLegend={true}
					valueFormatter={section.formatValues ? formatBytes : undefined}
					segmentHref={(segment) => hrefs?.get(segment.label) ?? null}
				/>
			</div>
		{/each}
	</div>
{/if}

<!-- MOST PLAYED: movies, TV shows and music side by side -->
{#snippet noPlays()}
	{#if serverStatuses.length === 0}
		<div class="flex flex-col items-center gap-1 px-4 py-6 text-center">
			<p class="text-sm text-base-content/60">{m.storage_dashboard_noMediaServerConnected()}</p>
			<p class="text-xs text-base-content/40">
				{m.storage_dashboard_playCountsPrefix()}
				<a href={resolvePath('/settings/integrations/media-browsers')} class="link"
					>{m.storage_dashboard_playCountsLink()}</a
				>{m.storage_dashboard_playCountsSuffix()}
			</p>
		</div>
	{:else}
		<div class="flex flex-col items-center gap-1 px-4 py-6 text-center">
			<p class="text-sm text-base-content/60">{m.storage_dashboard_noPlayDataYet()}</p>
			<p class="text-xs text-base-content/40">
				{m.storage_dashboard_playDataHint()}
			</p>
		</div>
	{/if}
{/snippet}

<div class="mt-4 grid gap-3 lg:grid-cols-3">
	<RankedList
		title={m.storage_dashboard_mostPlayedMovies()}
		icon={Film}
		items={topMovies}
		detail={(item) => playsLabel(item.playCount)}
		aside={(item) => item.resolution ?? '?'}
		asideBadge
		empty={noPlays}
	/>
	<RankedList
		title={m.storage_dashboard_mostPlayedShows()}
		icon={Tv}
		iconClass="text-secondary"
		items={topShows}
		detail={(item) => playsLabel(item.playCount)}
		aside={(item) => item.resolution ?? '?'}
		asideBadge
		empty={noPlays}
	/>
	<div class="card min-w-0 bg-base-200">
		<div class="flex items-center gap-2 border-b border-base-300 p-3">
			<EighthNotes class="h-4 w-4 text-accent" />
			<h3 class="text-sm font-semibold text-base-content/70">{m.nav_music()}</h3>
			{#if mediaServerStats.music.tracks > 0}
				<span class="ml-auto text-xs text-base-content/40">
					{m.storage_dashboard_musicPlaysTracks({
						plays: mediaServerStats.music.plays,
						tracks: mediaServerStats.music.tracks
					})}
				</span>
			{/if}
		</div>
		{#if mediaServerStats.music.tracks === 0}
			<div class="px-4 py-6 text-center text-sm text-base-content/50">
				{m.storage_dashboard_noMusicSynced()}
			</div>
		{:else}
			<div class="space-y-3 p-3">
				<div>
					<p class="mb-1.5 text-[11px] font-semibold tracking-wide text-base-content/40 uppercase">
						{m.music_topArtists()}
					</p>
					{#if mediaServerStats.music.topArtists.length === 0}
						<p class="text-xs text-base-content/40">{m.storage_dashboard_noPlaysYet()}</p>
					{:else}
						{#each mediaServerStats.music.topArtists as artist (artist.name)}
							<div class="flex items-center justify-between gap-2 py-0.5 text-sm">
								<span class="truncate">{artist.name}</span>
								<span class="shrink-0 text-xs text-base-content/50">{artist.plays}</span>
							</div>
						{/each}
					{/if}
				</div>
				<div>
					<p class="mb-1.5 text-[11px] font-semibold tracking-wide text-base-content/40 uppercase">
						{m.music_topAlbums()}
					</p>
					{#if mediaServerStats.music.topAlbums.length === 0}
						<p class="text-xs text-base-content/40">{m.storage_dashboard_noPlaysYet()}</p>
					{:else}
						{#each mediaServerStats.music.topAlbums as album (`${album.artist}-${album.album}`)}
							<div class="flex items-center justify-between gap-2 py-0.5 text-sm">
								<div class="min-w-0">
									<div class="truncate">{album.album}</div>
									<div class="truncate text-[11px] text-base-content/40">
										{album.artist ?? m.common_unknown()} · {m.storage_dashboard_tracksCount({
											count: album.tracks
										})}
									</div>
								</div>
								<span class="shrink-0 text-xs text-base-content/50">{album.plays}</span>
							</div>
						{/each}
					{/if}
				</div>
				{#if mediaServerStats.music.formatBreakdown.length > 0}
					<div class="flex flex-wrap items-center gap-1.5 border-t border-base-300 pt-2">
						<span class="text-[11px] text-base-content/40">{m.music_tierFormats()}</span>
						{#each mediaServerStats.music.formatBreakdown as format (format.label)}
							<span class="badge badge-ghost badge-xs">{format.label} · {format.count}</span>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</div>
