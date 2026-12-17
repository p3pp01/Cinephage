// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';
import AddToLibraryModal from './AddToLibraryModal.svelte';

const { getLanguageProfiles } = vi.hoisted(() => ({
	// The real endpoint returns the bare profile array, not a `{ profiles }` envelope.
	getLanguageProfiles: vi.fn().mockResolvedValue([
		{ id: 'lp-anime', name: 'Italian Anime' },
		{ id: 'lp-default', name: 'Italian Default' }
	])
}));

vi.mock('#lib/api/settings.js', () => ({
	getRootFolders: vi.fn().mockResolvedValue({
		folders: [
			{
				id: 'root-a',
				name: 'Movies',
				path: '/media/movies',
				mediaType: 'movie',
				isDefault: true,
				readOnly: false,
				accessible: true
			}
		]
	}),
	getLibraries: vi.fn().mockResolvedValue({ libraries: [] }),
	getScoringProfiles: vi.fn().mockResolvedValue({ profiles: [] }),
	getLibraryClassificationSettings: vi.fn().mockResolvedValue({ enforceAnimeSubtype: false })
}));

vi.mock('#lib/api/subtitles.js', () => ({
	getEffectiveSubtitleProfile: vi.fn().mockResolvedValue(null),
	getLanguageProfiles
}));

vi.mock('#lib/api/library.js', () => ({
	getLibraryStatus: vi.fn().mockResolvedValue({ success: true, status: {} }),
	createMovie: vi.fn(),
	createSeries: vi.fn(),
	bulkAddMovies: vi.fn()
}));

vi.mock('#lib/api/discover.js', () => ({
	getTmdb: vi.fn().mockResolvedValue({ id: 1, title: 'Some Movie', original_language: 'en' })
}));

vi.mock('#lib/stores/toast.svelte.js', () => ({
	toasts: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}));

afterEach(() => cleanup());

describe('AddToLibraryModal language profile picker', () => {
	it('lists the language profiles returned as a bare array', async () => {
		render(AddToLibraryModal, {
			props: {
				open: true,
				mediaType: 'movie',
				tmdbId: 1,
				title: 'Some Movie',
				onClose: vi.fn()
			}
		});

		await waitFor(() => {
			const select = document.getElementById('add-language-profile') as HTMLSelectElement | null;
			expect(select).not.toBeNull();
			const labels = Array.from(select!.options).map((option) => option.textContent?.trim());
			expect(labels).toContain('Italian Anime');
			expect(labels).toContain('Italian Default');
		});
		expect(getLanguageProfiles).toHaveBeenCalled();
	});
});
