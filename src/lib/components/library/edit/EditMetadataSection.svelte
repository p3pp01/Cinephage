<script lang="ts">
	/**
	 * The metadata block both edit dialogs render: how this item resolves its
	 * language, which locale to force, and whether to prefer the original title.
	 *
	 * It was copied verbatim into the movie and series dialogs, locale table
	 * included; the table and the markup live here now. `idPrefix` keeps the two
	 * forms' element ids distinct when both are mounted.
	 */
	import * as m from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { formatLanguage } from '#lib/utils/format.js';

	interface Props {
		/** Element id prefix - `movie` or `series`. */
		idPrefix: string;
		mode?: 'inherit' | 'original' | 'explicit';
		value?: string | null;
		preferOriginalTitle?: boolean | null;
	}

	let {
		idPrefix,
		mode = $bindable('inherit'),
		value = $bindable<string | null>('en-US'),
		preferOriginalTitle = $bindable<boolean | null>(null)
	}: Props = $props();

	/** Metadata locales offered for the explicit mode; names follow the UI language. */
	const LOCALE_CODES = [
		'ar-SA',
		'zh-CN',
		'zh-TW',
		'da-DK',
		'nl-NL',
		'en-US',
		'fi-FI',
		'fr-FR',
		'de-DE',
		'he-IL',
		'hi-IN',
		'it-IT',
		'ja-JP',
		'ko-KR',
		'no-NO',
		'pl-PL',
		'pt-BR',
		'ru-RU',
		'es-ES',
		'sv-SE',
		'th-TH',
		'tr-TR'
	] as const;

	function localeLabel(code: string, uiLocale: string): string {
		const name = formatLanguage(code.split('-')[0], uiLocale);
		// Both Chinese variants share a language name: keep the code to tell them apart.
		return code.startsWith('zh-') ? `${name} (${code})` : name;
	}

	const LOCALE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = (() => {
		const uiLocale = getLocale();
		return LOCALE_CODES.map((code) => ({ value: code, label: localeLabel(code, uiLocale) })).sort(
			(a, b) => a.label.localeCompare(b.label, uiLocale)
		);
	})();
</script>

<section>
	<h4
		class="mb-3 border-b border-base-300 pb-1.5 text-xs font-semibold tracking-wider text-base-content/50 uppercase"
	>
		{m.library_metadata_section()}
	</h4>
	<div class="grid grid-cols-2 gap-3">
		<div class="form-control w-full">
			<label class="label py-0.5" for="{idPrefix}-metadata-language-mode">
				<span class="label-text text-xs text-base-content/80"
					>{m.library_metadata_languageLabel()}</span
				>
			</label>
			<select
				id="{idPrefix}-metadata-language-mode"
				bind:value={mode}
				class="select-bordered select w-full select-sm"
			>
				<option value="inherit">{m.library_metadata_inheritGlobal()}</option>
				<option value="original">{m.library_metadata_originalLanguage()}</option>
				<option value="explicit">{m.library_metadata_explicitLocale()}</option>
			</select>
		</div>
		<div class="form-control w-full">
			<label class="label py-0.5" for="{idPrefix}-metadata-language-value">
				<span class="label-text text-xs text-base-content/80">{m.library_metadata_locale()}</span>
			</label>
			<select
				id="{idPrefix}-metadata-language-value"
				bind:value
				disabled={mode !== 'explicit'}
				class="select-bordered select w-full select-sm"
			>
				{#each LOCALE_OPTIONS as option (option.value)}
					<option value={option.value}>{option.label}</option>
				{/each}
			</select>
		</div>
		<div class="col-span-2 flex items-center justify-between gap-2">
			<label class="label cursor-pointer">
				<span class="label-text text-xs text-base-content/80"
					>{m.library_metadata_preferOriginalTitle()}</span
				>
				<input
					type="checkbox"
					class="toggle toggle-primary toggle-sm"
					checked={preferOriginalTitle === true}
					onchange={(event) => (preferOriginalTitle = event.currentTarget.checked)}
				/>
			</label>
			{#if preferOriginalTitle !== null}
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					onclick={() => (preferOriginalTitle = null)}
				>
					{m.library_subtitleRequirements_reset()}
				</button>
			{/if}
		</div>
	</div>
</section>
