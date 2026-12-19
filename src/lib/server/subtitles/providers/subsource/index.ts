/**
 * SubSource Provider Module
 *
 * Successor of Subscene with an official API (free API key).
 */

import { SubSourceProvider } from './SubSourceProvider';
import { SUBSOURCE_LANGUAGES } from './types';
import type { ProviderInfo } from '../registry';

export { SubSourceProvider } from './SubSourceProvider';
export * from './types';

/**
 * Provider information for auto-registration
 */
export const PROVIDER_INFO: ProviderInfo = {
	implementation: 'subsource',
	providerClass: SubSourceProvider,
	definition: {
		implementation: 'subsource',
		name: 'SubSource',
		description:
			"Subscene's successor: a large community catalog for movies and TV shows, searched by IMDb id.",
		website: 'https://subsource.net',
		requiresApiKey: true,
		requiresCredentials: false,
		accessType: 'api-key',
		supportedLanguages: Object.keys(SUBSOURCE_LANGUAGES),
		supportsHashSearch: false,
		features: ['Movies and TV shows', 'IMDb search', 'Free API key', 'ZIP and RAR archives'],
		settings: [
			{
				key: 'apiKey',
				label: 'API Key',
				type: 'string',
				required: true,
				description: 'Create a free API key in your account on subsource.net'
			}
		],
		// The key allows 60 requests a minute; stay below it.
		defaultRequestsPerMinute: 50,
		// Right after OpenSubtitles (25): queried when that tier finds nothing usable.
		defaultPriority: 26
	}
};
