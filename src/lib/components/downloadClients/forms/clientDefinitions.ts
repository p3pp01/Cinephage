import type { DownloadClientDefinition } from '#lib/types/downloadClient.js';
import * as m from '#lib/paraglide/messages.js';

/**
 * Available download client definitions.
 */
export const clientDefinitions: DownloadClientDefinition[] = [
	// Torrent clients
	{
		id: 'qbittorrent',
		name: 'qBittorrent',
		get description() {
			return m.downloadClient_desc_qbittorrent();
		},
		defaultPort: 8080,
		protocol: 'torrent',
		supportsCategories: true,
		supportsPriority: true,
		supportsSeedingLimits: true
	},
	{
		id: 'transmission',
		name: 'Transmission',
		get description() {
			return m.downloadClient_desc_transmission();
		},
		defaultPort: 9091,
		protocol: 'torrent',
		supportsCategories: true,
		supportsPriority: true,
		supportsSeedingLimits: true
	},
	{
		id: 'deluge',
		name: 'Deluge',
		get description() {
			return m.downloadClient_desc_deluge();
		},
		defaultPort: 8112,
		protocol: 'torrent',
		supportsCategories: true,
		supportsPriority: true,
		supportsSeedingLimits: true
	},
	{
		id: 'rtorrent',
		name: 'rTorrent',
		get description() {
			return m.downloadClient_desc_rtorrent();
		},
		defaultPort: 8080,
		protocol: 'torrent',
		supportsCategories: true,
		supportsPriority: false,
		supportsSeedingLimits: true
	},
	{
		id: 'aria2',
		name: 'aria2',
		get description() {
			return m.downloadClient_desc_aria2();
		},
		defaultPort: 6800,
		protocol: 'torrent',
		supportsCategories: false,
		supportsPriority: false,
		// aria2 honors seed-time goals at add time (seed-time option).
		supportsSeedingLimits: true
	},
	// Usenet clients
	{
		id: 'sabnzbd',
		name: 'SABnzbd',
		get description() {
			return m.downloadClient_desc_sabnzbd();
		},
		defaultPort: 8080,
		protocol: 'usenet',
		supportsCategories: true,
		supportsPriority: true,
		supportsSeedingLimits: false
	},
	{
		id: 'nzbget',
		name: 'NZBGet',
		get description() {
			return m.downloadClient_desc_nzbget();
		},
		defaultPort: 6789,
		protocol: 'usenet',
		supportsCategories: true,
		supportsPriority: true,
		supportsSeedingLimits: false
	},
	// Soulseek
	{
		id: 'slskd',
		name: 'slskd',
		get description() {
			return m.downloadClient_desc_slskd();
		},
		defaultPort: 5030,
		protocol: 'soulseek',
		supportsCategories: false,
		supportsPriority: false,
		supportsSeedingLimits: false
	},
	// Direct NNTP
	{
		id: 'nntp',
		get name() {
			return m.downloadClient_nntpName();
		},
		get description() {
			return m.downloadClient_desc_nntp();
		},
		defaultPort: 563,
		protocol: 'nntp',
		supportsCategories: false,
		supportsPriority: false,
		supportsSeedingLimits: false
	},
	// Debrid providers
	{
		id: 'realdebrid',
		name: 'Real-Debrid',
		get description() {
			return m.downloadClient_desc_realdebrid();
		},
		defaultPort: 443,
		protocol: 'debrid',
		supportsCategories: false,
		supportsPriority: false,
		supportsSeedingLimits: false,
		isDebrid: true
	},
	{
		id: 'torbox',
		name: 'TorBox',
		get description() {
			return m.downloadClient_desc_torbox();
		},
		defaultPort: 443,
		protocol: 'debrid',
		supportsCategories: false,
		supportsPriority: false,
		supportsSeedingLimits: false,
		isDebrid: true
	},
	{
		id: 'debridlink',
		name: 'Debrid-Link',
		get description() {
			return m.downloadClient_desc_debridlink();
		},
		defaultPort: 443,
		protocol: 'debrid',
		supportsCategories: false,
		supportsPriority: false,
		supportsSeedingLimits: false,
		isDebrid: true
	},
	{
		id: 'alldebrid',
		name: 'AllDebrid',
		get description() {
			return m.downloadClient_desc_alldebrid();
		},
		defaultPort: 443,
		protocol: 'debrid',
		supportsCategories: false,
		supportsPriority: false,
		supportsSeedingLimits: false,
		isDebrid: true
	},
	{
		id: 'premiumize',
		name: 'Premiumize',
		get description() {
			return m.downloadClient_desc_premiumize();
		},
		defaultPort: 443,
		protocol: 'debrid',
		supportsCategories: false,
		supportsPriority: false,
		supportsSeedingLimits: false,
		isDebrid: true
	}
];
