/**
 * Reading the signed-in 智谱清言 account out of the desktop client.
 *
 * Zero configuration is the point: the client stores its session in Chromium's
 * cookie jar, and this plugin reads the same two cookies the client itself
 * reads. Two practical details matter:
 *
 * - `select *` blows up, because `expires_utc` is a Windows FILETIME that spans
 *   more than a JavaScript safe integer. Only the needed columns are selected.
 * - The client keeps the database open, so a read can hit `SQLITE_BUSY`. The
 *   plugin then copies the file and opens the copy, which succeeds because the
 *   lock is exclusive to the *handle*, not the file contents.
 *
 * @module dsh-connect-chatglm/credentials
 */

import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API_ORIGIN, REFRESH_WINDOW_MS } from "./constants.js";
import { decodeJwt, jwtExpiresAt, signedHeaders } from "./auth.js";
import { cookiesPath, stateDir, tokenCachePath } from "./paths.js";

export class ChatglmCredentialError extends Error {
	constructor(message) {
		super(message);
		this.name = "ChatglmCredentialError";
	}
}

/** Column names the client writes into its cookie jar. */
const ACCESS_COOKIE = "chatglm_token";
const REFRESH_COOKIE = "chatglm_refresh_token";

/**
 * `node:sqlite` is loaded lazily: an old runtime should produce a readable
 * status message, not a load-time crash that hides the whole plugin.
 */
function loadSqlite() {
	try {
		const require = createRequire(import.meta.url);
		return require("node:sqlite");
	} catch {
		throw new ChatglmCredentialError("当前 Node 运行时缺少 node:sqlite，无法读取清言登录态");
	}
}

/**
 * Read both tokens out of the Chromium cookie store.
 *
 * @returns {{ access: string, refresh: string | undefined }}
 */
export function readCookieTokens() {
	const { DatabaseSync } = loadSqlite();

	const live = cookiesPath();
	const open = (path) => {
		const db = new DatabaseSync(path);
		try {
			const rows = db
				.prepare("select name, value from cookies where name in (?, ?)")
				.all(ACCESS_COOKIE, REFRESH_COOKIE);
			return rows;
		} finally {
			db.close();
		}
	};

	let rows;
	try {
		rows = open(live);
	} catch (error) {
		// The client holds an exclusive handle while it runs; work on a copy.
		const copy = join(tmpdir(), `dsh-chatglm-cookies-${process.pid}.db`);
		try {
			copyFileSync(live, copy);
			rows = open(copy);
		} catch (copyError) {
			throw new ChatglmCredentialError(
				`读取清言 Cookies 失败：${error instanceof Error ? error.message : String(error)}` +
				`${copyError instanceof Error ? `；复制后仍失败：${copyError.message}` : ""}`
			);
		}
	}

	const access = rows.find((row) => row.name === ACCESS_COOKIE)?.value;
	const refresh = rows.find((row) => row.name === REFRESH_COOKIE)?.value;
	if (typeof access !== "string" || access.length === 0) {
		throw new ChatglmCredentialError(
			`未在 ${live} 找到 ${ACCESS_COOKIE}。请先在智谱清言客户端登录，再回到 DSH 刷新。`
		);
	}
	return { access, refresh: typeof refresh === "string" && refresh.length > 0 ? refresh : undefined };
}

/** Read the cached refreshed token, if any. */
function readTokenCache() {
	try {
		const parsed = JSON.parse(readFileSync(tokenCachePath(), "utf8"));
		if (typeof parsed?.access === "string" && parsed.access.length > 0) return parsed;
	} catch {
		// No cache yet, or a corrupt one: both mean "start from the cookie".
	}
	return undefined;
}

/** Persist a refreshed token so a restart does not force another refresh. */
function writeTokenCache(state) {
	try {
		mkdirSync(stateDir(), { recursive: true });
		const target = tokenCachePath();
		const temporary = `${target}.tmp`;
		writeFileSync(temporary, JSON.stringify(state, undefined, "\t"), "utf8");
		renameSync(temporary, target);
	} catch {
		// A read-only home directory must not break the plugin; the next call
		// simply refreshes again.
	}
}

/**
 * Exchange a refresh token for a fresh access token.
 *
 * The endpoint lives at `/chatglm/user-api/user/refresh` and expects the
 * *refresh* token as the bearer credential (the web bundle's
 * `tokenRefresh-FK2fq3Qo.js` chunk). The server keeps the refresh token stable,
 * so only the access token changes.
 *
 * @param {string} refreshToken
 * @param {string | undefined} deviceId
 * @returns {Promise<{ access: string, refresh: string, expiresAt: number | undefined }>}
 */
export async function refreshAccessToken(refreshToken, deviceId) {
	const response = await fetch(`${API_ORIGIN}/chatglm/user-api/user/refresh`, {
		method: "POST",
		headers: signedHeaders({
			token: refreshToken,
			deviceId,
			extra: { "Content-Type": "application/json" }
		}),
		body: "{}"
	});
	const text = await response.text();
	let payload;
	try {
		payload = JSON.parse(text);
	} catch {
		throw new ChatglmCredentialError(`刷新登录态失败：HTTP ${response.status} ${text.slice(0, 120)}`);
	}
	const access = payload?.result?.access_token;
	if (payload?.status !== 0 || typeof access !== "string") {
		throw new ChatglmCredentialError(
			`刷新登录态失败：${payload?.message ?? `HTTP ${response.status}`}` +
				(payload?.status === 401 ? "（refresh token 已失效，请在客户端重新登录）" : "")
		);
	}
	return {
		access,
		refresh: typeof payload.result.refresh_token === "string" ? payload.result.refresh_token : refreshToken,
		expiresAt: jwtExpiresAt(access)
	};
}

/**
 * Resolve the token the plugin should send right now.
 *
 * Precedence: a cookie the client just rotated wins; otherwise a previously
 * refreshed token is reused until it nears expiry; near expiry the token is
 * refreshed. Nothing is written back into the client's cookie jar — rotating a
 * Chromium database behind the running app is how sessions get corrupted.
 *
 * @returns {Promise<{ token: string, refreshToken: string | undefined, deviceId: string | undefined, uid: string | undefined, expiresAt: number | undefined, refreshed: boolean }>}
 */
export async function loadCredentials() {
	const cookie = readCookieTokens();
	const cached = readTokenCache();
	const now = Date.now();

	let token = cookie.access;
	let refreshToken = cookie.refresh ?? cached?.refresh;
	let expiresAt = jwtExpiresAt(token);
	let refreshed = false;

	// The client rotated the cookie: its value is newer than our cache.
	const cacheIsCurrent = cached !== undefined && cached.sourceCookie === cookie.access;
	if (cacheIsCurrent) {
		token = cached.access;
		expiresAt = typeof cached.expiresAt === "number" ? cached.expiresAt : jwtExpiresAt(token);
	}

	const needsRefresh = typeof expiresAt !== "number" || expiresAt - now < REFRESH_WINDOW_MS;
	if (needsRefresh && typeof refreshToken === "string") {
		const payload = decodeJwt(token);
		try {
			const next = await refreshAccessToken(refreshToken, payload?.device_id);
			token = next.access;
			refreshToken = next.refresh;
			expiresAt = next.expiresAt;
			refreshed = true;
		} catch (error) {
			// A token that is still valid is better than no token at all.
			if (typeof expiresAt !== "number" || expiresAt <= now) throw error;
		}
	}

	if (refreshed || (cacheIsCurrent === false && cached !== undefined)) {
		writeTokenCache({ access: token, refresh: refreshToken, expiresAt, sourceCookie: cookie.access, savedAt: now });
	} else if (cached === undefined) {
		writeTokenCache({ access: token, refresh: refreshToken, expiresAt, sourceCookie: cookie.access, savedAt: now });
	}

	const payload = decodeJwt(token);
	return {
		token,
		refreshToken,
		deviceId: payload?.device_id,
		uid: payload?.uid,
		expiresAt,
		refreshed
	};
}
