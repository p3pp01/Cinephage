import { describe, it, expect } from 'vitest';
import { isIndexerOutageMessage, summarizeIndexerOutcome } from './indexer-outcome.js';

const ok = (name: string) => ({ indexerId: name, indexerName: name, results: [], searchTimeMs: 1 });
const failed = (name: string, error: string) => ({ ...ok(name), error });

describe('summarizeIndexerOutcome', () => {
	it('reports nothing when every indexer answered', () => {
		expect(summarizeIndexerOutcome({ indexerResults: [ok('A'), ok('B')] })).toEqual({});
	});

	it('is an error when every queried indexer failed', () => {
		const outcome = summarizeIndexerOutcome({
			indexerResults: [failed('A', 'HTTP 503'), failed('B', 'Search timeout')]
		});
		expect(outcome.error).toBe('All 2 indexers failed: A: HTTP 503; B: Search timeout');
		expect(outcome.partialFailure).toBeUndefined();
	});

	it('names a single failing indexer as the only one', () => {
		expect(summarizeIndexerOutcome({ indexerResults: [failed('A', 'HTTP 429')] }).error).toBe(
			'The only indexer failed: A: HTTP 429'
		);
	});

	it('notes a partial failure without making it an error', () => {
		const outcome = summarizeIndexerOutcome({
			indexerResults: [ok('A'), failed('B', 'Cloudflare protection detected on b.example')]
		});
		expect(outcome.error).toBeUndefined();
		expect(outcome.partialFailure).toBe(
			'1 of 2 indexers failed: B: Cloudflare protection detected on b.example'
		);
	});

	it('is an error when no indexer could run because they are disabled or backing off', () => {
		const outcome = summarizeIndexerOutcome({
			indexerResults: [],
			rejectedIndexers: [
				{ indexerId: 'a', indexerName: 'A', reason: 'backoff', message: '' },
				{ indexerId: 'b', indexerName: 'B', reason: 'disabled', message: '' },
				{ indexerId: 'c', indexerName: 'C', reason: 'searchType', message: '' }
			]
		});
		expect(outcome.error).toBe('No indexer available: A (temporarily paused); B (disabled)');
	});

	it('is an error when no enabled indexer supports the search', () => {
		expect(
			summarizeIndexerOutcome({
				indexerResults: [],
				rejectedIndexers: [{ indexerId: 'c', indexerName: 'C', reason: 'protocol', message: '' }]
			}).error
		).toBe('No enabled indexer can run this search');
		expect(summarizeIndexerOutcome({ indexerResults: [] }).error).toBe(
			'No enabled indexer can run this search'
		);
	});

	it('keeps long lists and messages short', () => {
		const outcome = summarizeIndexerOutcome({
			indexerResults: ['A', 'B', 'C', 'D', 'E'].map((n) => failed(n, 'x'.repeat(300)))
		});
		expect(outcome.error).toMatch(/^All 5 indexers failed: A: x+…; B: x+…; C: x+…; \+2 more$/);
		expect(outcome.error!.length).toBeLessThan(450);
	});

	it('trusts cached results', () => {
		expect(summarizeIndexerOutcome({ fromCache: true, indexerResults: [] })).toEqual({});
	});
});

describe('isIndexerOutageMessage', () => {
	it('recognises every outage summarizeIndexerOutcome reports', () => {
		const outages = [
			summarizeIndexerOutcome({ indexerResults: [failed('A', 'x')] }).error,
			summarizeIndexerOutcome({ indexerResults: [failed('A', 'x'), failed('B', 'y')] }).error,
			summarizeIndexerOutcome({ indexerResults: [] }).error,
			summarizeIndexerOutcome({
				indexerResults: [],
				rejectedIndexers: [{ indexerId: 'a', indexerName: 'A', reason: 'backoff', message: '' }]
			}).error
		];
		for (const message of outages) expect(isIndexerOutageMessage(message)).toBe(true);
	});

	it('does not mistake other failures for an outage', () => {
		expect(isIndexerOutageMessage(undefined)).toBe(false);
		expect(isIndexerOutageMessage('No suitable releases found')).toBe(false);
		expect(isIndexerOutageMessage('1 of 2 indexers failed: B: HTTP 503')).toBe(false);
		expect(isIndexerOutageMessage('All releases rejected or failed to grab')).toBe(false);
	});
});
