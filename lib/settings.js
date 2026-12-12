/**
 * The plugin's own settings.
 *
 * Stored in a small JSON file owned by the plugin under the DSH home — never in
 * the 智谱清言 client's profile, which the client itself writes.
 *
 * @module dsh-connect-chatglm/settings
 */

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { stateDir } from "./paths.js";

/** The values a fresh installation starts with. */
export const DEFAULT_SETTINGS = {
	/** Whether the plugin exposes whatever it can to DSH at all. */
	enabled: true,
	/** Whether the points balance is shown next to the composer. */
	showCreditsInMainUi: true,
	/** Where the balance is shown. Only `composer` is implemented today. */
	creditPosition: "composer",
	/** How often the status document is refreshed, in seconds. */
	refreshIntervalSeconds: 60,
	/**
	 * Whether the experimental chat route is published to the model picker.
	 *
	 * Off by default: the private chat stream has no tool calling, so a route
	 * opened by accident would look broken in an agent turn rather than useful.
	 */
	chatProviderEnabled: false,
	/**
	 * Models hidden from the picker, stored as a blacklist like the first-party
	 * connectors (`dsh-connect-trae`, `dsh-connect-workbuddy`, `dsh-connect-
	 * quwork`) do, so a model the catalogue later adds shows up by default.
	 */
	hiddenModelIds: []
};

export class SettingsStore {
	#file;
	#values = { ...DEFAULT_SETTINGS };
	#loaded = false;

	constructor(file = join(stateDir(), "settings.json")) {
		this.#file = file;
	}

	all() {
		return { ...this.#values };
	}

	get(key) {
		return this.#values[key];
	}

	/**
	 * Change some values and persist them. Unknown keys are dropped so a typo
	 * cannot become a setting nobody can remove.
	 *
	 * @param {Record<string, unknown>} patch
	 */
	async update(patch) {
		const next = { ...this.#values };
		for (const [key, value] of Object.entries(patch ?? {})) {
			if (!(key in DEFAULT_SETTINGS)) continue;
			next[key] = value;
		}
		this.#values = next;
		await this.#persist();
		return this.all();
	}

	async load() {
		if (this.#loaded) return this.all();
		this.#loaded = true;
		try {
			const parsed = JSON.parse(await readFile(this.#file, "utf8"));
			if (parsed && typeof parsed === "object") {
				for (const key of Object.keys(DEFAULT_SETTINGS)) {
					if (key in parsed) this.#values[key] = parsed[key];
				}
			}
		} catch {
			// No file yet: the defaults are the configuration.
		}
		return this.all();
	}

	async #persist() {
		await mkdir(dirname(this.#file), { recursive: true });
		const temporary = `${this.#file}.tmp`;
		await writeFile(temporary, `${JSON.stringify(this.#values, null, 2)}\n`, "utf8");
		await rename(temporary, this.#file);
	}
}
