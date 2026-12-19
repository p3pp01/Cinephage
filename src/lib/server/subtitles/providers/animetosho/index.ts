/**
 * AnimeTosho Provider Module
 *
 * Anime only: the subtitle tracks AnimeTosho extracts from anime releases.
 */

import { AnimeToshoProvider, ANIMETOSHO_LANGUAGES } from './AnimeToshoProvider';
import type { ProviderInfo } from '../registry';

export { AnimeToshoProvider } from './AnimeToshoProvider';
export * from './types';

/**
 * Provider information for auto-registration
 */
export const PROVIDER_INFO: ProviderInfo = {
	implementation: 'animetosho',
	providerClass: AnimeToshoProvider,
	definition: {
		implementation: 'animetosho',
		name: 'AnimeTosho',
		description:
			'Anime only: the subtitle tracks of anime releases, found by the torrent the file came from or by title and episode.',
		website: 'https://animetosho.net',
		requiresApiKey: false,
		requiresCredentials: false,
		accessType: 'free',
		supportedLanguages: ANIMETOSHO_LANGUAGES,
		supportsHashSearch: false,
		features: ['Anime only', 'Release subtitle tracks', 'Multi-language releases', 'No account'],
		settings: [],
		// A free service run by one person: stay gentle.
		defaultRequestsPerMinute: 30,
		// First for anime: it is skipped for everything else.
		defaultPriority: 10
	}
};
