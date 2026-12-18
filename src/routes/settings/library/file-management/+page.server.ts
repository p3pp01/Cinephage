import type { PageServerLoad } from './$types';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { downloadClients, rootFolders } from '#lib/server/db/schema.js';
import { getFileManagementSettings } from '#lib/server/settings/file-management.js';
import { getSidecarSettings } from '#lib/server/library/sidecar/sidecarSettings.js';
import {
	probeHardlinkPairs,
	type HardlinkPathPair
} from '#lib/server/filesystem/hardlink-probe.js';

/**
 * Pairs of (download client folder, library folder) where a hardlink is
 * refused. Imports between them silently fall back to full copies, which is
 * easy to miss: the folders can even sit on the same disk or share.
 */
async function findHardlinkBlockedPairs() {
	const clients = db
		.select({
			name: downloadClients.name,
			local: downloadClients.downloadPathLocal,
			remote: downloadClients.downloadPathRemote
		})
		.from(downloadClients)
		.where(eq(downloadClients.enabled, true))
		.all();
	const roots = db
		.select({ name: rootFolders.name, path: rootFolders.path, readOnly: rootFolders.readOnly })
		.from(rootFolders)
		.all()
		.filter((root) => !root.readOnly);

	const pairs: HardlinkPathPair[] = [];
	for (const client of clients) {
		const downloadPath = client.local || client.remote;
		if (!downloadPath) continue;
		for (const root of roots) {
			pairs.push({
				downloadClient: client.name,
				downloadPath,
				rootFolder: root.name,
				rootFolderPath: root.path
			});
		}
	}

	const results = await probeHardlinkPairs(pairs);
	return results
		.filter((pair) => pair.result === 'cross-device')
		.map(({ downloadClient, downloadPath, rootFolder, rootFolderPath }) => ({
			downloadClient,
			downloadPath,
			rootFolder,
			rootFolderPath
		}));
}

export const load: PageServerLoad = async () => {
	const settings = await getFileManagementSettings();
	return {
		settings,
		sidecarSettings: getSidecarSettings(),
		hardlinkBlocked: await findHardlinkBlockedPairs()
	};
};
