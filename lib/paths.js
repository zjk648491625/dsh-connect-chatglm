/**
 * Filesystem locations the plugin reads.
 *
 * Resolved lazily so the plugin still mounts on a machine where the 智谱清言
 * client is absent — the failure then becomes a status message rather than a
 * crash at load time.
 *
 * @module dsh-connect-chatglm/paths
 */

import { homedir } from "node:os";
import { join } from "node:path";

import { CLIENT_DIR_NAME } from "./constants.js";

/** Root of the 智谱清言 client's roaming profile. */
export function chatglmHome() {
	const appData = process.env.APPDATA;
	if (appData) return join(appData, CLIENT_DIR_NAME);
	return join(homedir(), ".config", CLIENT_DIR_NAME);
}

/**
 * Chromium's cookie store.
 *
 * `chatglm_token` (access, ~30 days) and `chatglm_refresh_token` (~180 days)
 * live here as **plain text** in the `value` column: unlike most Electron apps
 * this one does not encrypt them with DPAPI, so no keychain access is needed.
 */
export function cookiesPath() {
	return join(chatglmHome(), "Network", "Cookies");
}

/** Root of the DSH home directory. */
export function dshHome() {
	return process.env.DSH_HOME ?? join(homedir(), ".dsh");
}

/** Directory this plugin owns for its own state files. */
export function stateDir() {
	return join(dshHome(), "state", "dsh-connect-chatglm");
}

/** Where a refreshed access token is cached between DSH restarts. */
export function tokenCachePath() {
	return join(stateDir(), "token.json");
}
