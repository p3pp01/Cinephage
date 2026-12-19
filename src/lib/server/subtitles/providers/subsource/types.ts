/**
 * SubSource API types and language mapping.
 *
 * Shapes as served by https://api.subsource.net/api/v1 (checked 2026-12-18).
 */

/** `GET /movies/search` item. Series have one item per season. */
export interface SubSourceTitle {
	movieId: number;
	title: string;
	alternateTitle?: string | null;
	type: 'movie' | 'tvseries' | string;
	releaseYear?: number | null;
	imdbId?: string | null;
	tmdbId?: number | null;
	season?: number | null;
	subtitleCount?: number;
}

/** `GET /subtitles` item. */
export interface SubSourceSubtitle {
	subtitleId: number;
	movieId: number;
	/** English language name, lower case: `italian`, `brazilian_portuguese`. */
	language: string;
	releaseInfo: string[];
	commentary?: string | null;
	hearingImpaired?: boolean | null;
	foreignParts?: boolean | null;
	downloads?: number;
	rating?: { good: number; bad: number; total: number } | null;
	uploaderId?: number;
	contributors?: Array<{ id: number; displayname: string }>;
	/** Site path of the subtitle page, e.g. `/subtitle/inception-2010/italian/386616`. */
	link?: string;
	createdAt?: string;
}

/** Envelope of every JSON answer. */
export interface SubSourceResponse<T> {
	success: boolean;
	data: T;
	pagination?: { page: number; limit: number; total: number; pages: number };
	message?: string;
	error?: string;
}

/**
 * Canonical language tag → SubSource language name, as the `language` query
 * parameter takes it. Names from SubSource's language list (via Bazarr's
 * converter), lower-cased like the API answers them; misspellings
 * (`espranto`, `northen sami`) are the site's own.
 */
export const SUBSOURCE_LANGUAGES: Record<string, string> = {
	af: 'afrikaans',
	am: 'amharic',
	ar: 'arabic',
	as: 'assamese',
	az: 'azerbaijani',
	be: 'belarusian',
	bg: 'bulgarian',
	bn: 'bengali',
	br: 'breton',
	bs: 'bosnian',
	ca: 'catalan',
	cs: 'czech',
	cy: 'welsh',
	da: 'danish',
	de: 'german',
	el: 'greek',
	en: 'english',
	eo: 'espranto',
	es: 'spanish',
	et: 'estonian',
	eu: 'basque',
	fa: 'farsi_persian',
	fi: 'finnish',
	fr: 'french',
	ga: 'irish',
	gd: 'gaelic',
	he: 'hebrew',
	hi: 'hindi',
	hr: 'croatian',
	hu: 'hungarian',
	hy: 'armenian',
	id: 'indonesian',
	ig: 'igbo',
	is: 'icelandic',
	it: 'italian',
	ja: 'japanese',
	ka: 'georgian',
	kk: 'kazakh',
	km: 'khmer',
	kn: 'kannada',
	ko: 'korean',
	ku: 'kurdish',
	lb: 'luxembourgish',
	lt: 'lithuanian',
	lv: 'latvian',
	mk: 'macedonian',
	ml: 'malayalam',
	mn: 'mongolian',
	mr: 'marathi',
	ms: 'malay',
	my: 'burmese',
	ne: 'nepali',
	nl: 'dutch',
	no: 'norwegian',
	pl: 'polish',
	ps: 'pushto',
	pt: 'portuguese',
	'pt-BR': 'brazilian_portuguese',
	ro: 'romanian',
	ru: 'russian',
	sd: 'sindhi',
	se: 'northen sami',
	si: 'sinhala',
	sk: 'slovak',
	sl: 'slovenian',
	so: 'somali',
	sq: 'albanian',
	sr: 'serbian',
	sv: 'swedish',
	sw: 'swahili',
	ta: 'tamil',
	te: 'telugu',
	th: 'thai',
	tl: 'tagalog',
	tr: 'turkish',
	tt: 'tatar',
	uk: 'ukrainian',
	ur: 'urdu',
	uz: 'uzbek',
	vi: 'vietnamese',
	zh: 'chinese_bg_code'
};

/** SubSource language name → canonical tag. */
export const SUBSOURCE_LANGUAGE_REVERSE: Record<string, string> = Object.fromEntries(
	Object.entries(SUBSOURCE_LANGUAGES).map(([tag, name]) => [name, tag])
);
