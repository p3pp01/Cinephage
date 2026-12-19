/**
 * Subvault (formerly Gestdown) Provider Module
 *
 * TV show subtitle database using TVDB. The implementation id stays `gestdown`
 * because saved provider rows carry it.
 */

import { GestdownProvider } from './GestdownProvider';
import { GESTDOWN_LANGUAGES } from './types';
import type { ProviderInfo } from '../registry';

export { GestdownProvider } from './GestdownProvider';
export * from './types';

/**
 * Provider information for auto-registration
 */
export const PROVIDER_INFO: ProviderInfo = {
	implementation: 'gestdown',
	providerClass: GestdownProvider,
	definition: {
		implementation: 'gestdown',
		name: 'Subvault (ex Gestdown)',
		description: 'TV show subtitle database (Addic7ed proxy), TV shows only (uses TVDB).',
		website: 'https://www.subvault.tv',
		requiresApiKey: false,
		requiresCredentials: false,
		accessType: 'free',
		supportedLanguages: Object.keys(GESTDOWN_LANGUAGES),
		supportsHashSearch: false,
		features: ['TV shows only', 'JSON API', 'No API key required', 'European languages'],
		settings: []
	}
};
