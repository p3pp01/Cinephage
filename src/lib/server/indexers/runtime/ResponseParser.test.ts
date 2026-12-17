import { describe, it, expect } from 'vitest';
import { ResponseParser, matchesAllKeywords } from './ResponseParser';
import { createTemplateEngine } from '../engine/TemplateEngine';
import { createFilterEngine } from '../engine/FilterEngine';
import { createSelectorEngine } from '../engine/SelectorEngine';
import type { YamlDefinition } from '../schema/yamlDefinition';

function createParser(): ResponseParser {
	const definition = {
		id: 'test-json-indexer',
		name: 'Test JSON Indexer',
		type: 'private',
		protocol: 'torrent',
		links: ['https://example.test'],
		caps: {},
		search: {
			paths: [{ path: '/api', method: 'get', inputs: {} }],
			response: { type: 'json' },
			rows: { selector: '$' },
			fields: { title: { selector: 'title' } }
		}
	} as unknown as YamlDefinition;

	const templateEngine = createTemplateEngine();
	const filterEngine = createFilterEngine(templateEngine);
	const selectorEngine = createSelectorEngine(templateEngine, filterEngine);

	return new ResponseParser(definition, templateEngine, filterEngine, selectorEngine);
}

const context = {
	indexerId: 'test-json-indexer',
	indexerName: 'Test JSON Indexer',
	protocol: 'torrent' as const,
	baseUrl: 'https://example.test'
};

describe('ResponseParser - empty JSON body', () => {
	it('reports a clear "empty response body" error instead of the raw JSON.parse message', () => {
		const parser = createParser();

		const result = parser.parse('', undefined, context);

		expect(result.releases).toHaveLength(0);
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toContain('Indexer returned an empty response body');
		expect(result.errors[0]).not.toContain('Unexpected end of JSON input');
	});

	it('also treats a whitespace-only body as empty', () => {
		const parser = createParser();

		const result = parser.parse('   \n  ', undefined, context);

		expect(result.errors[0]).toContain('Indexer returned an empty response body');
	});

	it('still parses a genuinely empty JSON array as zero results with no error', () => {
		const parser = createParser();

		const result = parser.parse('[]', undefined, context);

		expect(result.releases).toHaveLength(0);
		expect(result.errors).toHaveLength(0);
	});
});

function createCommentsParser(): ResponseParser {
	const definition = {
		id: 'test-json-indexer',
		name: 'Test JSON Indexer',
		type: 'private',
		protocol: 'torrent',
		links: ['https://example.test'],
		caps: {},
		search: {
			paths: [{ path: '/api', method: 'get', inputs: {} }],
			response: { type: 'json' },
			rows: { selector: '$' },
			fields: {
				title: { selector: 'title' },
				details: { selector: 'comments' },
				download: { selector: 'download' }
			}
		}
	} as unknown as YamlDefinition;

	const templateEngine = createTemplateEngine();
	const filterEngine = createFilterEngine(templateEngine);
	const selectorEngine = createSelectorEngine(templateEngine, filterEngine);

	return new ResponseParser(definition, templateEngine, filterEngine, selectorEngine);
}

describe('ResponseParser - scraped URL scheme safety', () => {
	it('resolves relative comments URLs against the indexer base', () => {
		const parser = createCommentsParser();

		const result = parser.parse(
			'[{"title":"Release","comments":"/torrents/123","download":"https://example.test/torrent/1.torrent"}]',
			undefined,
			context
		);

		expect(result.releases[0].commentsUrl).toBe('https://example.test/torrents/123');
	});

	it('drops javascript: URLs instead of passing them through to the UI', () => {
		const parser = createCommentsParser();

		const result = parser.parse(
			'[{"title":"Release","comments":"javascript:fetch(document.cookie)","download":"https://example.test/torrent/2.torrent"}]',
			undefined,
			context
		);

		// The search UI renders commentsUrl as a clickable href - a scraped
		// javascript: value must never survive parsing.
		expect(result.releases[0].commentsUrl ?? '').not.toMatch(/^javascript:/i);
	});

	it('drops data: URLs', () => {
		const parser = createCommentsParser();

		const result = parser.parse(
			'[{"title":"Release","comments":"data:text/html,hello","download":"https://example.test/torrent/3.torrent"}]',
			undefined,
			context
		);

		expect(result.releases[0].commentsUrl ?? '').not.toMatch(/^data:/i);
	});
});

describe('ResponseParser - tracker-declared seeding requirement', () => {
	function parser(): ResponseParser {
		const definition = {
			id: 'test-seeding-indexer',
			name: 'Test Seeding Indexer',
			type: 'private',
			protocol: 'torrent',
			links: ['https://example.test'],
			caps: {},
			search: {
				paths: [{ path: '/api', method: 'get', inputs: {} }],
				response: { type: 'json' },
				rows: { selector: '$' },
				fields: {
					title: { selector: 'title' },
					download: { selector: 'download' },
					// Cardigann declares these statically for most private trackers.
					minimumratio: { text: '1.0' },
					minimumseedtime: { text: '172800' }
				}
			}
		} as unknown as YamlDefinition;

		const templateEngine = createTemplateEngine();
		const filterEngine = createFilterEngine(templateEngine);
		const selectorEngine = createSelectorEngine(templateEngine, filterEngine);
		return new ResponseParser(definition, templateEngine, filterEngine, selectorEngine);
	}

	it('keeps the declared ratio and converts seed time to minutes', () => {
		const result = parser().parse(
			'[{"title":"Release","download":"https://example.test/torrent/1.torrent"}]',
			undefined,
			context
		);

		expect(result.releases[0].torrent?.minimumRatio).toBe(1);
		// 172800 s = 2880 min = 2 days
		expect(result.releases[0].torrent?.minimumSeedTime).toBe(2880);
	});
});

function createSequentialResultParser(): ResponseParser {
	const definition = {
		id: 'test-sequential-json-indexer',
		name: 'Test Sequential JSON Indexer',
		type: 'private',
		protocol: 'torrent',
		links: ['https://example.test'],
		caps: {},
		search: {
			paths: [{ path: '/api', method: 'get', inputs: {} }],
			response: { type: 'json' },
			rows: { selector: 'torrentList' },
			fields: {
				title_test: {
					selector: 'name',
					optional: true,
					filters: [{ name: 're_replace', args: ['(?i)^\\[REQ(UEST(ED)?)?\\]\\s*', ''] }]
				},
				title: {
					text: '{{ if .Result.title_test }}{{ .Result.title_test }}{{ else }}Indexer did not provide a title{{ end }}'
				},
				_id: { selector: 'fid' },
				_filename: { selector: 'filename' },
				details: { text: '/torrent/{{ .Result._id }}' },
				download: { text: '/download/{{ .Result._id }}/{{ .Result._filename }}' }
			}
		}
	} as unknown as YamlDefinition;

	const templateEngine = createTemplateEngine();
	const filterEngine = createFilterEngine(templateEngine);
	const selectorEngine = createSelectorEngine(templateEngine, filterEngine);

	return new ResponseParser(definition, templateEngine, filterEngine, selectorEngine);
}

describe('ResponseParser - sequential .Result field expansion', () => {
	it('lets a later JSON field reference an earlier extracted field', () => {
		const parser = createSequentialResultParser();

		const result = parser.parse(
			JSON.stringify({
				torrentList: [
					{
						fid: 777777,
						name: '[REQ] Some.Show.S01E01.720p.HDTV.x264-GROUP',
						filename: 'torrent-file-name'
					}
				]
			}),
			undefined,
			context
		);

		expect(result.releases).toHaveLength(1);
		const release = result.releases[0];
		expect(release.title).toBe('Some.Show.S01E01.720p.HDTV.x264-GROUP');
		expect(release.commentsUrl).toBe('https://example.test/torrent/777777');
		expect(release.downloadUrl).toBe('https://example.test/download/777777/torrent-file-name');
	});

	it('keeps the fallback title intact when the optional field is missing', () => {
		const parser = createSequentialResultParser();

		const result = parser.parse(
			JSON.stringify({ torrentList: [{ fid: 1, filename: 'f', name: '' }] }),
			undefined,
			context
		);

		expect(result.releases[0].title).toBe('Indexer did not provide a title');
		expect(result.releases[0].commentsUrl).toBe('https://example.test/torrent/1');
	});
});

function createSequentialResultHtmlParser(): ResponseParser {
	const definition = {
		id: 'test-sequential-html-indexer',
		name: 'Test Sequential HTML Indexer',
		type: 'private',
		protocol: 'torrent',
		links: ['https://example.test'],
		caps: {},
		search: {
			paths: [{ path: '/list', method: 'get', inputs: {} }],
			response: { type: 'html' },
			rows: { selector: 'item' },
			fields: {
				title: { selector: 'h1' },
				download: { text: 'https://example.test/dl/{{ .Result.title }}.torrent' }
			}
		}
	} as unknown as YamlDefinition;

	const templateEngine = createTemplateEngine();
	const filterEngine = createFilterEngine(templateEngine);
	const selectorEngine = createSelectorEngine(templateEngine, filterEngine);

	return new ResponseParser(definition, templateEngine, filterEngine, selectorEngine);
}

describe('ResponseParser - sequential .Result on HTML rows', () => {
	it('exposes the extracted HTML title to the fields after it', () => {
		const parser = createSequentialResultHtmlParser();

		const result = parser.parse(
			'<rss><item><h1>Some.Release.1080p</h1></item></rss>',
			undefined,
			context
		);

		expect(result.releases).toHaveLength(1);
		expect(result.releases[0].title).toBe('Some.Release.1080p');
		expect(result.releases[0].downloadUrl).toBe(
			'https://example.test/dl/Some.Release.1080p.torrent'
		);
	});
});

describe('matchesAllKeywords (Cardigann andmatch)', () => {
	it('needs every keyword in the title, ignoring case', () => {
		expect(matchesAllKeywords('Dune Part Two 2024 1080p', 'dune two')).toBe(true);
		expect(matchesAllKeywords('Dune 2021 720p', 'dune two')).toBe(false);
	});

	it('skips one-character parts and the words and/the/an', () => {
		// Il Corsaro Blu's keywordsfilters turn "S01E05" into "1 5"
		expect(matchesAllKeywords('Show S01E05 ITA', 'Show 1 5')).toBe(true);
		expect(matchesAllKeywords('Lord of Rings', 'The Lord and an Rings')).toBe(true);
	});

	it('matches everything when there are no usable keywords', () => {
		expect(matchesAllKeywords('Anything', '')).toBe(true);
		expect(matchesAllKeywords('Anything', 'a the')).toBe(true);
	});

	it('cuts the keywords to the character limit first', () => {
		expect(matchesAllKeywords('Dune 2021', 'Dune Messiah', 4)).toBe(true);
		expect(matchesAllKeywords('Dune 2021', 'Dune Messiah')).toBe(false);
	});

	it('splits on non-letters across scripts', () => {
		expect(matchesAllKeywords('日常 第1話', '日常')).toBe(true);
		expect(matchesAllKeywords('Amélie 2001', 'amélie')).toBe(true);
	});
});

describe('ResponseParser - Cardigann andmatch row filter', () => {
	const html = `<table class="list"><tbody>
		<tr><td><a class="t">Dune Part Two 2024 1080p</a></td></tr>
		<tr><td><a class="t">Dune 2021 720p</a></td></tr>
		<tr><td><a class="t">Oscar Ink 115 graphic novel</a></td></tr>
	</tbody></table>`;

	function createAndmatchParser(filters: unknown[]): ResponseParser {
		const definition = {
			id: 'test-html-indexer',
			name: 'Test HTML Indexer',
			type: 'public',
			protocol: 'torrent',
			links: ['https://example.test'],
			caps: {},
			search: {
				paths: [{ path: '/search', method: 'get', inputs: {} }],
				response: { type: 'html' },
				rows: { selector: 'table.list > tbody > tr', filters },
				fields: {
					title: { selector: 'a.t' },
					download: { text: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567' }
				}
			}
		} as unknown as YamlDefinition;
		const templateEngine = createTemplateEngine();
		const filterEngine = createFilterEngine(templateEngine);
		const selectorEngine = createSelectorEngine(templateEngine, filterEngine);
		return new ResponseParser(definition, templateEngine, filterEngine, selectorEngine);
	}

	const titles = (r: { releases: { title: string }[] }) => r.releases.map((x) => x.title);

	it('keeps only releases whose title has every search keyword (no args, as on Il Corsaro Blu)', () => {
		const parser = createAndmatchParser([{ name: 'andmatch' }]);
		const result = parser.parse(html, undefined, { ...context, keywords: 'dune two' });
		expect(result.errors).toHaveLength(0);
		expect(titles(result)).toEqual(['Dune Part Two 2024 1080p']);
	});

	it('does not filter when the request has no keywords', () => {
		const parser = createAndmatchParser([{ name: 'andmatch' }]);
		const result = parser.parse(html, undefined, context);
		expect(titles(result)).toHaveLength(3);
	});

	it('does not filter ID searches', () => {
		const parser = createAndmatchParser([{ name: 'andmatch' }]);
		const result = parser.parse(html, undefined, {
			...context,
			keywords: 'dune two',
			idSearch: true
		});
		expect(titles(result)).toHaveLength(3);
	});

	it('applies a numeric argument as a character limit', () => {
		const parser = createAndmatchParser([{ name: 'andmatch', args: 4 }]);
		const result = parser.parse(html, undefined, { ...context, keywords: 'dune two' });
		expect(titles(result)).toEqual(['Dune Part Two 2024 1080p', 'Dune 2021 720p']);
	});

	it('keeps the row-text regex behaviour for a non-numeric argument', () => {
		const parser = createAndmatchParser([{ name: 'andmatch', args: 'Oscar' }]);
		const result = parser.parse(html, undefined, { ...context, keywords: 'dune' });
		expect(titles(result)).toEqual(['Oscar Ink 115 graphic novel']);
	});
});
