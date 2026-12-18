import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/server/downloadClients/import/ImportService.js', () => ({
	getImportService: vi.fn()
}));
vi.mock('#lib/server/services/service-manager.js', () => ({ getServiceManager: vi.fn() }));
vi.mock('#lib/server/db/index.js', () => ({ sqlite: {} }));

const { shutdownTimeoutMs } = await import('./shutdown.js');

describe('shutdownTimeoutMs', () => {
	it('reads SHUTDOWN_TIMEOUT in seconds', () => {
		expect(shutdownTimeoutMs('40')).toBe(40_000);
		expect(shutdownTimeoutMs('7.5')).toBe(7_500);
	});

	it('defaults to 30 s for missing or invalid values', () => {
		for (const raw of [undefined, '', 'abc', '0', '-5']) {
			expect(shutdownTimeoutMs(raw)).toBe(30_000);
		}
	});

	it('keeps the value between 5 s and 10 min', () => {
		expect(shutdownTimeoutMs('1')).toBe(5_000);
		expect(shutdownTimeoutMs('100000')).toBe(600_000);
	});
});
