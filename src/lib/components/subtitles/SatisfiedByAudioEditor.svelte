<script lang="ts">
	/**
	 * Edits a subtitle requirement's `satisfiedByAudio` list: the audio
	 * languages that make the requirement unnecessary (judged on the file's
	 * probed audio). Read-only mode renders the list as plain text, or nothing
	 * when it is empty.
	 */
	import { X } from '@lucide/svelte';
	import * as m from '#lib/paraglide/messages.js';
	import { ALL_LANGUAGE_OPTIONS, getLanguageName } from '#lib/shared/languages.js';

	interface Props {
		value: string[] | undefined;
		onChange?: (next: string[]) => void;
		editable?: boolean;
	}

	let { value, onChange, editable = true }: Props = $props();

	const selected = $derived(value ?? []);

	function add(code: string) {
		if (!code || selected.includes(code)) return;
		onChange?.([...selected, code]);
	}

	function remove(code: string) {
		onChange?.(selected.filter((tag) => tag !== code));
	}
</script>

{#if editable}
	<div class="flex basis-full flex-wrap items-center gap-1.5 pl-5.5 text-xs text-base-content/60">
		<span>{m.settings_languages_profiles_satisfiedByAudioLabel()}</span>
		{#each selected as code (code)}
			<span class="badge gap-1 badge-ghost badge-sm">
				{getLanguageName(code)}
				<button
					type="button"
					class="cursor-pointer"
					onclick={() => remove(code)}
					aria-label={m.settings_languages_profiles_satisfiedByAudioRemove({
						language: getLanguageName(code)
					})}
				>
					<X class="h-3 w-3" />
				</button>
			</span>
		{/each}
		<select
			class="select-bordered select w-40 select-xs"
			value=""
			onchange={(e) => {
				add(e.currentTarget.value);
				e.currentTarget.value = '';
			}}
			aria-label={m.settings_languages_profiles_satisfiedByAudioAdd()}
		>
			<option value="">{m.settings_languages_profiles_satisfiedByAudioAdd()}</option>
			{#each ALL_LANGUAGE_OPTIONS as lang (lang.code)}
				{#if !selected.includes(lang.code)}
					<option value={lang.code}>{lang.name}</option>
				{/if}
			{/each}
		</select>
	</div>
{:else if selected.length > 0}
	<span class="text-xs text-base-content/60">
		{m.settings_languages_profiles_satisfiedByAudioSummary({
			languages: selected.map((code) => getLanguageName(code)).join(', ')
		})}
	</span>
{/if}
