/**
 * Per-host memory of which kind of browser attempt clears a Cloudflare
 * challenge.
 *
 * The solver tries passive attempts first and the shadow-unlock addon (which
 * clicks the Turnstile checkbox) last, because the addon's attachShadow patch
 * can spoil a challenge that would clear by itself. Some hosts never clear
 * passively: measured on 1337x and kickasstorrents, every passive attempt lost
 * (about 25s each) and the addon attempt won in 32-45s. A solve there spent two
 * passive draws before the one that works, and with a 60s budget the addon
 * often no longer fit.
 *
 * A host whose challenge the addon cleared after passive attempts is remembered
 * here, and its next solve starts with the addon. The memory corrects itself:
 * a passive win, or a failed addon-first attempt, forgets the host, so its next
 * solve goes back to passive first. Entries last MEMORY_TTL_MS from their last
 * addon win and, once the server enables it, survive restarts.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createChildLogger } from '#lib/logging/index.js';

const logger = createChildLogger({ module: 'ChallengeMemory' });

/** How long a host stays addon-first after its last addon win. */
const MEMORY_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface AddonHost {
	/** When the addon last cleared this host's challenge. */
	lastWonAt: number;
	expiresAt: number;
}

interface PersistedFile {
	version: 1;
	addonHosts: Record<string, AddonHost>;
}

const addonHosts = new Map<string, AddonHost>();
let persistPath: string | null = null;

/** Hostname of a URL, lower-cased and without `www.`; undefined when unparsable. */
export function challengeHostOf(url: string | undefined | null): string | undefined {
	if (!url) return undefined;
	try {
		return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
	} catch {
		return undefined;
	}
}

/** Whether the next solve for this host should start with the addon. */
export function challengeNeedsAddon(host: string, now: number = Date.now()): boolean {
	const entry = addonHosts.get(host);
	if (!entry) return false;
	if (now >= entry.expiresAt) {
		addonHosts.delete(host);
		persist(now);
		return false;
	}
	return true;
}

/** The addon cleared this host's challenge where a passive attempt did not. */
export function rememberChallengeNeedsAddon(host: string, now: number = Date.now()): void {
	const known = addonHosts.has(host);
	addonHosts.set(host, { lastWonAt: now, expiresAt: now + MEMORY_TTL_MS });
	if (!known) {
		logger.info(
			{ host },
			'Cloudflare challenge on this host needs the checkbox click; next solves start with it'
		);
	}
	persist(now);
}

/** A passive attempt cleared this host, or an addon-first attempt lost: back to passive first. */
export function forgetChallengeNeedsAddon(host: string, now: number = Date.now()): void {
	if (!addonHosts.delete(host)) return;
	logger.info(
		{ host },
		'Cloudflare challenge on this host no longer starts with the checkbox click'
	);
	persist(now);
}

/**
 * Keep the memory in `path` across restarts, and load the live entries saved
 * there. Called once at server start; until then (and in tests) it stays in
 * memory.
 */
export function enableChallengeMemoryPersistence(path: string, now: number = Date.now()): void {
	persistPath = path;
	try {
		const file = JSON.parse(readFileSync(path, 'utf8')) as Partial<PersistedFile>;
		for (const [host, entry] of Object.entries(file.addonHosts ?? {})) {
			if (
				typeof entry?.lastWonAt === 'number' &&
				typeof entry.expiresAt === 'number' &&
				now < entry.expiresAt &&
				!addonHosts.has(host)
			) {
				addonHosts.set(host, entry);
			}
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
			logger.warn(
				{ path, error: error instanceof Error ? error.message : String(error) },
				'Could not read the saved Cloudflare challenge memory; starting without it'
			);
		}
	}
}

/** Best effort: losing the file only costs the passive attempts it saved. */
function persist(now: number): void {
	if (!persistPath) return;
	const saved: Record<string, AddonHost> = {};
	for (const [host, entry] of addonHosts) {
		if (now < entry.expiresAt) saved[host] = entry;
	}
	const body: PersistedFile = { version: 1, addonHosts: saved };
	const tmp = `${persistPath}.tmp`;
	try {
		mkdirSync(dirname(persistPath), { recursive: true });
		writeFileSync(tmp, JSON.stringify(body));
		renameSync(tmp, persistPath);
	} catch (error) {
		logger.warn(
			{ path: persistPath, error: error instanceof Error ? error.message : String(error) },
			'Could not save the Cloudflare challenge memory'
		);
	}
}

/** Tests only: forget every host and stop persisting. */
export function clearChallengeMemory(): void {
	addonHosts.clear();
	persistPath = null;
}
