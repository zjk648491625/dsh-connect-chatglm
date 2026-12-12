/**
 * The account endpoints this plugin uses.
 *
 * All of them live on chatglm.cn (not the agentmore chat host) and share the
 * `{ status, message, result }` envelope, where `status === 0` means success.
 * Points live under `result.member_info`; the daily check-in returns `10001`
 * when the reward was already collected today, which is a normal outcome and
 * not an error.
 *
 * @module dsh-connect-chatglm/api
 */

import { API_ORIGIN, MODELS_PATH, MODELS_SCENE, MODELS_TAG } from "./constants.js";
import { signedHeaders } from "./auth.js";

export class ChatglmApiError extends Error {
	constructor(message, { status, code } = {}) {
		super(message);
		this.name = "ChatglmApiError";
		this.status = status;
		this.code = code;
	}
}

/** `"3200.00"` → `3200`. */
function toNumber(value) {
	if (typeof value === "number") return value;
	if (typeof value !== "string") return undefined;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

/** Turn `result` of `/user/info` into the shape the UI wants. */
function normalizeProfile(result) {
	const member = result?.member_info ?? {};
	return {
		uid: typeof result?._id === "string" ? result._id : undefined,
		nickname: result?.nickname ?? result?.profile?.nickname?.show_value,
		phone: result?.phone ?? result?.profile?.phone?.show_value,
		avatar: result?.avatar ?? result?.profile?.avatar?.show_value,
		username: result?.username,
		isGuest: result?.is_guest === true,
		createdAt: typeof result?.created_at === "number" ? result.created_at * 1000 : undefined,
		member: {
			status: typeof member.member_status === "number" ? member.member_status : undefined,
			level: member.level || undefined,
			// Points are a decimal string on the wire; the UI formats the number.
			points: toNumber(member.left_score),
			rule: typeof member.score_rule === "string" ? member.score_rule : undefined,
			expiresAt: typeof member.member_expiration_time === "number" && member.member_expiration_time > 0
				? member.member_expiration_time * 1000
				: undefined,
			tokenLeftPercent: member.token_left_percent
		},
		blocked: result?.block_info?.blocked === true
	};
}

/**
 * Normalize one scene's model list into what the picker needs.
 *
 * `selected_model` is the wire id the chat stream expects; `reasoning_efforts`
 * carries the wire spelling of each effort level (`low`/`high`/`max` on this
 * scene — the `thinking`/`deep_thinking` spelling belongs to other scenes).
 */
function normalizeScene(scene) {
	const list = Array.isArray(scene?.models) ? scene.models : [];
	return list
		.map((entry) => {
			const wire = typeof entry?.selected_model === "string" ? entry.selected_model.trim() : "";
			if (wire.length === 0) return undefined;
			const efforts = Array.isArray(entry?.reasoning_efforts) ? entry.reasoning_efforts : [];
			return {
				wire,
				displayName: typeof entry?.display_name === "string" && entry.display_name.length > 0 ? entry.display_name : wire,
				description: typeof entry?.description === "string" && entry.description.length > 0 ? entry.description : undefined,
				displayTag: Array.isArray(entry?.display_tag) ? entry.display_tag.filter((tag) => typeof tag === "string") : [],
				efforts: efforts
					.map((effort) => ({
						wire: typeof effort?.effort === "string" ? effort.effort : "",
						displayName: typeof effort?.display_name === "string" ? effort.display_name : undefined,
						description: typeof effort?.description === "string" && effort.description.length > 0 ? effort.description : undefined
					}))
			};
		})
		.filter((entry) => entry !== undefined);
}

/**
 * @param {object} options
 * @param {() => Promise<{ token: string, deviceId?: string }>} options.loadCredentials
 * @param {typeof fetch} [options.fetch] injectable for tests.
 */
export function createChatglmApi({ loadCredentials, fetch: fetchImpl = globalThis.fetch }) {
	async function request(path, { method = "GET", body } = {}) {
		const credentials = await loadCredentials();
		const headers = signedHeaders({
			token: credentials.token,
			deviceId: credentials.deviceId,
			extra: body === undefined ? undefined : { "Content-Type": "application/json" }
		});
		let response;
		try {
			response = await fetchImpl(`${API_ORIGIN}${path}`, {
				method,
				headers,
				body: body === undefined ? undefined : JSON.stringify(body)
			});
		} catch (error) {
			throw new ChatglmApiError(`请求智谱清言失败：${error instanceof Error ? error.message : String(error)}`);
		}
		const text = await response.text();
		let payload;
		try {
			payload = JSON.parse(text);
		} catch {
			throw new ChatglmApiError(`智谱清言返回了非 JSON 响应（HTTP ${response.status}）：${text.slice(0, 160)}`, {
				status: response.status
			});
		}
		if (response.status === 401 || response.status === 403) {
			throw new ChatglmApiError("清言登录态已失效，请在客户端重新登录", { status: response.status });
		}
		if (!response.ok) {
			throw new ChatglmApiError(payload?.message ?? `HTTP ${response.status}`, { status: response.status });
		}
		return { payload, status: response.status };
	}

	/** Unwrap the `{ status, message, result }` envelope. */
	function unwrap({ payload, status }) {
		if (payload?.status !== 0) {
			throw new ChatglmApiError(payload?.message ?? `接口返回 ${payload?.status}`, {
				status,
				code: payload?.status
			});
		}
		return payload.result;
	}

	return {
		/** Account identity plus the live points balance. */
		async profile() {
			return normalizeProfile(unwrap(await request("/chatglm/user-api/user/info")));
		},

		/**
		 * The model catalog the client's own picker shows.
		 *
		 * Returns every scene the server publishes, with the one that applies to
		 * our chat stream (`main_chat`) normalized and marked, so a caller can
		 * degrade gracefully when the server renames scenes.
		 *
		 * @returns {Promise<{ scenes: Record<string, { models: Array<object> }>, mainChat: Array<object> }>}
		 */
		async models() {
			const result = unwrap(
				await request(`${MODELS_PATH}?tag=${encodeURIComponent(MODELS_TAG)}`)
			);
			const scenes = {};
			for (const [sceneName, scene] of Object.entries(result ?? {})) {
				if (!scene || typeof scene !== "object") continue;
				scenes[sceneName] = {
					models: normalizeScene(scene),
					defaults: scene.default && typeof scene.default === "object" ? scene.default : undefined
				};
			}
			const mainChat = scenes[MODELS_SCENE]?.models ?? [];
			// A renamed scene should not empty the picker: fall back to the first
			// scene that actually carries models.
			const fallback = mainChat.length > 0
				? mainChat
				: Object.values(scenes).find((scene) => scene.models.length > 0)?.models ?? [];
			return { scenes, mainChat: fallback };
		},

		/** The points ledger, newest first. */
		async scoreRecords({ page = 1, pageSize = 8 } = {}) {
			const result = unwrap(
				await request(`/chatglm/member-api/member/score_record?page=${page}&page_size=${pageSize}`)
			);
			const list = Array.isArray(result?.list) ? result.list : [];
			return list.map((entry) => ({
				id: entry?.id,
				title: entry?.title ?? "",
				score: toNumber(entry?.score),
				remark: entry?.remark || undefined,
				createdAt: typeof entry?.created_at === "number" ? entry.created_at * 1000 : undefined,
				expiresAt: typeof entry?.expired_at === "number" && entry.expired_at > 0 ? entry.expired_at * 1000 : undefined
			}));
		},

		/**
		 * Collect today's check-in reward.
		 *
		 * `status 10001` / “今日已领取” is the idempotent case and is reported as
		 * `alreadyClaimed` instead of an exception, so a click on an already
		 * collected day does not look like a failure.
		 */
		async claimDaily() {
			const { payload, status } = await request("/chatglm/member-api/member/daily_login_score", {
				method: "POST",
				body: {}
			});
			const code = payload?.status;
			if (code === 0) {
				return {
					claimed: true,
					alreadyClaimed: false,
					reward: toNumber(payload?.result?.score),
					message: payload?.message ?? "签到成功"
				};
			}
			if (code === 10001) {
				return {
					claimed: true,
					alreadyClaimed: true,
					reward: toNumber(payload?.result?.score),
					message: payload?.message ?? "今日已领取"
				};
			}
			throw new ChatglmApiError(payload?.message ?? `签到失败（${code}）`, { status, code });
		}
	};
}
