// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/svelte';
import SatisfiedByAudioEditor from './SatisfiedByAudioEditor.svelte';

describe('SatisfiedByAudioEditor', () => {
	afterEach(() => cleanup());

	it('adds a language from the picker', async () => {
		const onChange = vi.fn();
		render(SatisfiedByAudioEditor, { props: { value: ['it'], onChange } });

		const picker = screen.getByRole('combobox', { name: 'Add audio language' });
		await fireEvent.change(picker, { target: { value: 'en' } });

		expect(onChange).toHaveBeenCalledWith(['it', 'en']);
	});

	it('removes a language and hides already chosen ones from the picker', async () => {
		const onChange = vi.fn();
		render(SatisfiedByAudioEditor, { props: { value: ['it'], onChange } });

		const options = Array.from(
			screen.getByRole('combobox', { name: 'Add audio language' }).querySelectorAll('option')
		).map((option) => option.value);
		expect(options).not.toContain('it');

		await fireEvent.click(screen.getByRole('button', { name: 'Remove Italian' }));
		expect(onChange).toHaveBeenCalledWith([]);
	});

	it('renders a summary when read-only and nothing when the list is empty', () => {
		const { container, unmount } = render(SatisfiedByAudioEditor, {
			props: { value: ['it'], editable: false }
		});
		expect(container.textContent).toContain('not needed with Italian audio');
		unmount();

		const empty = render(SatisfiedByAudioEditor, { props: { value: [], editable: false } });
		expect(empty.container.textContent?.trim()).toBe('');
	});
});
