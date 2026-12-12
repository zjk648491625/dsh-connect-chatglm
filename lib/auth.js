/**
 * Request signing for the 智谱清言 account endpoints.
 *
 * Every call to chatglm.cn carries a short-lived signature. The scheme (taken
 * from the 2.0.9 bundle, `src/main/auth-headers.js`) is:
 *
 * 1. take the current time in milliseconds;
 * 2. replace its second-to-last digit `d` with `(sum of all digits - d) % 10`
 *    — the server recomputes the same value, so a replayed clock is rejected;
 * 3. draw a random nonce;
 * 4. sign `md5(timestamp + "-" + nonce + "-" + secret)`.
 *
 * @module dsh-connect-chatglm/auth
 */

import { createHash, randomUUID } from "node:crypto";

import { APP_PLATFORM, DEFAULT_APP_VERSION, SIGN_SECRET, WEB_ORIGIN } from "./constants.js";

/**
 * The `X-Timestamp` value the server expects.
 *
 * @param {number} [now] epoch milliseconds, injectable for tests.
 * @returns {string}
 */
export function signTimestamp(now = Date.now()) {
	const clock = String(now);
	const digits = clock.split("").map(Number);
	const moving = digits[digits.length - 2];
	const sum = digits.reduce((total, digit) => total + digit, 0) - moving;
	return clock.slice(0, -2) + String(sum % 10) + clock.slice(-1);
}

/**
 * The full header set for one signed request.
 *
 * @param {object} options
 * @param {string} options.token access token, if the endpoint needs one.
 * @param {string | undefined} options.deviceId the client's device id.
 * @param {string} [options.appVersion] client version to announce.
 * @param {Record<string, string>} [options.extra] additional headers.
 */
export function signedHeaders({ token, deviceId, appVersion, extra }) {
	const timestamp = signTimestamp();
	const nonce = randomUUID().replace(/-/g, "");
	const sign = createHash("md5").update(`${timestamp}-${nonce}-${SIGN_SECRET}`).digest("hex");
	const headers = {
		Accept: "application/json",
		"X-Timestamp": timestamp,
		"X-Nonce": nonce,
		"X-Sign": sign,
		"X-App-Platform": APP_PLATFORM,
		"X-App-Version": appVersion ?? DEFAULT_APP_VERSION,
		Origin: WEB_ORIGIN,
		Referer: `${WEB_ORIGIN}/`
	};
	if (deviceId) headers["X-Device-Id"] = deviceId;
	if (token) headers.Authorization = `Bearer ${token}`;
	return { ...headers, ...extra };
}

/** Decode a JWT body without verifying it — the server is the only judge. */
export function decodeJwt(token) {
	try {
		const body = token.split(".")[1];
		if (!body) return undefined;
		return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
	} catch {
		return undefined;
	}
}

/** Milliseconds at which a JWT stops being valid, or undefined. */
export function jwtExpiresAt(token) {
	const payload = decodeJwt(token);
	const seconds = payload?.exp;
	return typeof seconds === "number" ? seconds * 1000 : undefined;
}
