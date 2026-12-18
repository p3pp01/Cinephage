// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/svelte';
import RequestSearchStatusLine from './RequestSearchStatusLine.svelte';
import type { RequestSearchStatus } from '#lib/types/search-jobs.js';

function status(overrides: Partial<RequestSearchStatus>): RequestSearchStatus {
	return { state: 'queued', attempt: 0, maxAttempts: 5, nextAttemptAt: null, ...overrides };
}

describe('RequestSearchStatusLine', () => {
	afterEach(() => cleanup());

	it('says the search waits in the queue', () => {
		render(RequestSearchStatusLine, { props: { status: status({}) } });
		expect(screen.getByText('Search queued')).toBeTruthy();
	});

	it('says when the search tries again', () => {
		const nextAttemptAt = new Date(Date.now() + 60 * 60_000).toISOString();
		render(RequestSearchStatusLine, {
			props: { status: status({ state: 'retrying', attempt: 1, nextAttemptAt }) }
		});
		expect(screen.getByText(/^Search will try again /)).toBeTruthy();
	});

	it('says the search gave up', () => {
		render(RequestSearchStatusLine, {
			props: { status: status({ state: 'needs_attention', attempt: 5 }) }
		});
		expect(screen.getByText('Automatic search stopped after 5 attempts')).toBeTruthy();
	});
});
