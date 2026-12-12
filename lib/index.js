/**
 * dsh-connect-chatglm
 *
 * Reads the signed-in 智谱清言 account out of the local desktop client and puts
 * it on the DSH surface: nickname, phone, the live points balance, the points
 * ledger and the daily check-in — all without asking the user for a token.
 *
 * Chat itself is *not* wired to the model picker: the client's conversation
 * transport is a private stream protocol rather than the OpenAI-compatible
 * surface the harness speaks. This module therefore reports the account state
 * and says plainly what is and is not available, instead of pretending to be a
 * provider that cannot answer.
 *
 * @module dsh-connect-chatglm
 */

import { ChatglmApiError, createChatglmApi } from "./api.js";
import {
	ACTION_PATH,
	API_ORIGIN,
	PLUGIN_NAME,
	PROFILE_TTL_MS,
	PROVIDER_DISPLAY_NAME,
	PROVIDER_ID,
	RECORDS_TTL_MS,
	STATUS_PATH
} from "./constants.js";
import { createChatglmAdapter } from "./adapter.js";
import { BRIDGE_MODEL, FALLBACK_MODELS, startChatBridge, toBridgeModels } from "./chat.js";
import { ChatglmCredentialError, loadCredentials } from "./credentials.js";
import { MODELS_TTL_MS } from "./constants.js";
import { chatglmHome } from "./paths.js";
import { SettingsStore } from "./settings.js";

export const name = PLUGIN_NAME;

/** The adapter lives on the llm service, so ask for it explicitly. */
export const inject = ["llm"];

/** Answer a request with a JSON document. */
function json(res, status, body) {
	res.statusCode = status;
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.setHeader("cache-control", "no-store");
	res.end(JSON.stringify(body));
}

/** Whether a hostname names this machine. */
function isLocalHostname(hostname) {
	const value = hostname.toLowerCase();
	return value === "localhost" || value === "127.0.0.1" || value === "::1" || value === "[::1]";
}

/**
 * The routes are loopback-only: they hand out the account identity and the
 * balance, so a page served from another origin must not drive them.
 */
function hostIsLocal(req) {
	const host = req.headers.host;
	if (typeof host !== "string" || host.trim().length === 0) return false;
	const hostname = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.split(":")[0];
	if (isLocalHostname(hostname)) return true;
	const localAddress = req.socket?.localAddress;
	if (typeof localAddress !== "string") return false;
	return localAddress.replace(/^\[|\]$/g, "") === hostname.replace(/^\[|\]$/g, "");
}

/** An absent Origin passes: that is the shape of a non-browser client. */
function originIsLocal(req) {
	const origin = req.headers.origin;
	if (typeof origin !== "string" || origin.trim().length === 0) return true;
	try {
		return isLocalHostname(new URL(origin).hostname);
	} catch {
		return false;
	}
}

function requireLocal(req, res) {
	if (!hostIsLocal(req)) {
		json(res, 403, { error: "host-not-trusted" });
		return false;
	}
	if (!originIsLocal(req)) {
		json(res, 403, { error: "origin-not-trusted" });
		return false;
	}
	return true;
}

function queryOf(url) {
	try {
		return new URL(url ?? "", "http://127.0.0.1").searchParams;
	} catch {
		return new URLSearchParams();
	}
}

function actionOf(url) {
	return queryOf(url).get("action") ?? "";
}

async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	if (chunks.length === 0) return {};
	try {
		const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

/** Local calendar day of an epoch millisecond value, as `YYYY-MM-DD`. */
function localDay(value) {
	if (typeof value !== "number") return undefined;
	const date = new Date(value);
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${month}-${day}`;
}

/** A cached read with an explicit lifetime. */
function cache(ttlMs) {
	let value;
	let readAt = 0;
	return {
		async read(load, { force = false } = {}) {
			if (force || value === undefined || Date.now() - readAt > ttlMs) {
				value = await load();
				readAt = Date.now();
			}
			return value;
		},
		invalidate() {
			value = undefined;
			readAt = 0;
		}
	};
}

/** Explain, in one line, why the picker has no 清言 models while switched off. */
const CHAT_UNAVAILABLE =
	"实验性对话未开启：清言客户端的对话是自有流协议，插件用本地桥接到 OpenAI 格式；该路由不支持工具调用。";

export function apply(ctx) {
	const settings = new SettingsStore();
	const api = createChatglmApi({
		loadCredentials: () => loadCredentials()
	});

	/**
	 * The live model catalog.
	 *
	 * The client's picker reads `available_models_v2`; this plugin does the same
	 * so the harness offers the models the account actually has instead of a
	 * hardcoded list. A failed fetch keeps the previous catalog (or the built-in
	 * fallback) — a transient network error must not empty the picker.
	 */
	let catalog = FALLBACK_MODELS;
	let catalogReadAt = 0;
	let catalogLoading;

	const loadCatalog = async ({ force = false } = {}) => {
		if (!force && Date.now() - catalogReadAt < MODELS_TTL_MS) return catalog;
		if (catalogLoading !== undefined) return catalogLoading;
		catalogLoading = (async () => {
			try {
				const { mainChat } = await api.models();
				const next = toBridgeModels(mainChat);
				if (next.length > 0) {
					catalog = next;
					catalogReadAt = Date.now();
				}
			} catch (error) {
				ctx.logger?.warn?.(
					`dsh-connect-chatglm: 读取模型目录失败，继续使用上一份：${error instanceof Error ? error.message : String(error)}`
				);
			} finally {
				catalogLoading = undefined;
			}
			return catalog;
		})();
		return catalogLoading;
	};

	/** The catalog the bridge and adapter publish right now. */
	const currentCatalog = () => catalog;

	let chatBridge;
	let chatBaseUrl;
	const bridgeStarted = startChatBridge({
		loadCredentials: () => loadCredentials(),
		models: () => currentCatalog(),
		logger: ctx.logger
	})
		.then((bridge) => {
			chatBridge = bridge;
			chatBaseUrl = bridge.baseUrl;
			return bridge;
		})
		.catch((error) => {
			ctx.logger?.warn?.(
				`dsh-connect-chatglm: 对话桥接启动失败：${error instanceof Error ? error.message : String(error)}`
			);
			return undefined;
		});

	const chatEnabled = () => settings.get("chatProviderEnabled") === true;

	const { adapter: chatAdapter, invalidate: invalidateChatAdapter } = createChatglmAdapter({
		baseUrl: () => chatBaseUrl,
		enabled: chatEnabled,
		catalog: () => currentCatalog(),
		hidden: () => settings.get("hiddenModelIds")
	});
	const releaseChatAdapter = ctx.llm.registerAdapter([PROVIDER_ID], chatAdapter);

	/**
	 * Republish the route so the picker notices.
	 *
	 * The client caches the model catalog per connection and reloads it on
	 * `llm/adapters-updated`, which the host emits whenever a route set is
	 * committed; replacing the set with itself is the documented no-op way to
	 * emit it again.
	 */
	const announceModels = () => {
		invalidateChatAdapter();
		try {
			releaseChatAdapter.replace([PROVIDER_ID]);
		} catch (error) {
			ctx.logger?.warn?.(
				`dsh-connect-chatglm: 模型变更已生效，但通知宿主失败：${error instanceof Error ? error.message : String(error)}`
			);
		}
	};

	ctx.effect(() => () => {
		void chatBridge?.close?.();
	});

	// Settings and the bridge are both asynchronous at mount; publish once they
	// are in place so an already-enabled route needs no manual refresh. The
	// catalog is fetched first so the picker never briefly shows the fallback
	// list on a host that can reach the server.
	void Promise.all([settings.load(), bridgeStarted])
		.then(() => loadCatalog())
		.then(() => announceModels())
		.catch(() => {});

	const profileCache = cache(PROFILE_TTL_MS);
	const recordsCache = cache(RECORDS_TTL_MS);

	/** The freshest account read we have, tolerating a stale token failure. */
	const readProfile = async ({ force = false } = {}) => profileCache.read(() => api.profile(), { force });
	/* Read deeper than the panel shows: today's check-in grant is a single 200
	 * point row that a busy day of small charges pushes off the first page, and
	 * the inference below has to be able to see it. */
	const readRecords = async ({ force = false } = {}) => recordsCache.read(() => api.scoreRecords({ pageSize: 30 }), { force });
	const VISIBLE_RECORDS = 10;

	/** Today's check-in state, inferred from the ledger. */
	const signinOf = (records, profile) => {
		const today = localDay(Date.now());
		const reward = records.find(
			(record) =>
				localDay(record.createdAt) === today &&
				typeof record.title === "string" &&
				record.title.includes("登录") &&
				typeof record.score === "number" &&
				record.score > 0
		);
		return {
			claimedToday: reward !== undefined,
			reward: reward?.score,
			rule: profile?.member?.rule
		};
	};

	const status = async ({ force = false } = {}) => {
		const startedAt = Date.now();
		const base = {
			ok: true,
			plugin: PLUGIN_NAME,
			provider: PROVIDER_ID,
			displayName: PROVIDER_DISPLAY_NAME,
			settings: settings.all(),
			apiOrigin: API_ORIGIN,
			clientPath: chatglmHome(),
			capabilities: {
				account: true,
				credits: true,
				checkin: true,
				chat: chatEnabled(),
				chatModel: chatEnabled() ? (currentCatalog()[0]?.wire ?? BRIDGE_MODEL.id) : undefined,
				chatModels: chatEnabled() ? currentCatalog().map((entry) => entry.wire) : undefined,
				/**
				 * The same list with what the settings page renders per row: the
				 * picker blacklist is a view over the catalogue, so the page needs
				 * the full entries rather than bare ids.
				 */
				chatCatalog: chatEnabled()
					? currentCatalog().map((entry) => ({
							id: entry.wire,
							name: entry.displayName,
							description: entry.description,
							contextWindow: entry.contextWindow,
							maxTokens: entry.maxTokens,
							efforts: Object.keys(entry.efforts ?? {})
						}))
					: undefined,
				chatHidden: chatEnabled() ? (settings.get("hiddenModelIds") ?? []) : undefined,
				chatReady: chatBaseUrl !== undefined,
				chatReason: chatEnabled() ? undefined : CHAT_UNAVAILABLE
			}
		};

		try {
			const credentials = await loadCredentials();
			const [profile, records] = await Promise.all([
				readProfile({ force }),
				readRecords({ force })
			]);
			return {
				...base,
				loggedIn: true,
				account: {
					nickname: profile.nickname,
					phone: profile.phone,
					uid: profile.uid,
					avatar: profile.avatar,
					isGuest: profile.isGuest
				},
				credits: {
					points: profile.member.points,
					rule: profile.member.rule,
					memberStatus: profile.member.status,
					level: profile.member.level,
					tokenLeftPercent: profile.member.tokenLeftPercent
				},
				signin: signinOf(records, profile),
				records: records.slice(0, VISIBLE_RECORDS),
				tokenExpiresAt: credentials.expiresAt,
				tokenExpires: credentials.expiresAt === undefined ? undefined : new Date(credentials.expiresAt).toISOString(),
				refreshed: credentials.refreshed,
				elapsedMs: Date.now() - startedAt
			};
		} catch (error) {
			const known = error instanceof ChatglmCredentialError || error instanceof ChatglmApiError;
			// Keep whatever the caches already hold: a transient failure should
			// not blank out a panel that was correct a minute ago.
			const profile = await profileCache.read(async () => undefined).catch(() => undefined);
			const records = await recordsCache.read(async () => []).catch(() => []);
			return {
				...base,
				ok: false,
				loggedIn: false,
				account: profile === undefined
					? undefined
					: { nickname: profile.nickname, phone: profile.phone, uid: profile.uid, avatar: profile.avatar },
				credits: profile === undefined ? undefined : { points: profile.member?.points, rule: profile.member?.rule },
				signin: signinOf(records, profile),
				records,
				error: error instanceof Error ? error.message : String(error),
				errorKind: known ? "account" : "unexpected",
				elapsedMs: Date.now() - startedAt
			};
		}
	};

	const claim = async () => {
		const before = await status();
		if (before.signin?.claimedToday === true) {
			return { ...before, alreadyClaimed: true, message: "今日已签到，无需重复领取" };
		}
		const result = await api.claimDaily();
		recordsCache.invalidate();
		profileCache.invalidate();
		const after = await status({ force: true });
		return {
			...after,
			alreadyClaimed: result.alreadyClaimed,
			reward: result.reward,
			message: result.alreadyClaimed ? "今日已签到，无需重复领取" : `签到完成，获得 ${result.reward ?? 0} 积分`
		};
	};

	/** Drop cached reads so the next status reflects a fresh login. */
	const invalidate = () => {
		profileCache.invalidate();
		recordsCache.invalidate();
	};

	ctx.inject(["webServer"], (webCtx) => {
		webCtx.effect(() => {
			const disposeStatus = webCtx.webServer.register({
				kind: "exact",
				path: STATUS_PATH,
				handler: async (req, res) => {
					if (req.method !== "GET") {
						json(res, 405, { error: "method not allowed" });
						return;
					}
					if (!requireLocal(req, res)) return;
					try {
						json(res, 200, await status({ force: queryOf(req.url).get("force") === "1" }));
					} catch (error) {
						json(res, 500, { error: error instanceof Error ? error.message : String(error) });
					}
				}
			});

			const disposeAction = webCtx.webServer.register({
				kind: "exact",
				path: ACTION_PATH,
				handler: async (req, res) => {
					if (req.method !== "POST") {
						json(res, 405, { error: "method not allowed" });
						return;
					}
					if (!requireLocal(req, res)) return;
					const action = actionOf(req.url);
					const body = await readBody(req);
					const startedAt = Date.now();

					try {
						switch (action) {
							case "refresh-profile": {
								invalidate();
								const next = await status({ force: true });
								json(res, 200, {
									...next,
									action,
									message: next.ok ? "账号信息已刷新" : next.error,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "refresh-credits": {
								profileCache.invalidate();
								recordsCache.invalidate();
								const next = await status({ force: true });
								json(res, 200, {
									...next,
									action,
									message: next.credits?.points === undefined
										? "积分读取失败"
										: `积分余额 ${next.credits.points.toFixed(2)}`,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "refresh-login": {
								invalidate();
								const next = await status({ force: true });
								json(res, 200, {
									...next,
									action,
									message: next.loggedIn ? "登录态已刷新" : next.error,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "refresh-all": {
								invalidate();
								const next = await status({ force: true });
								json(res, 200, {
									...next,
									action,
									message: next.ok ? "已全部刷新" : next.error,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "claim-checkin": {
								const result = await claim();
								json(res, 200, {
									...result,
									action,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "update-settings": {
								const before = settings.all();
								const next = await settings.update(body);
								// Turning the chat experiment on or off changes the model
								// list, so the picker has to hear about it. Hiding or
								// unhiding a model changes the same list from the other
								// side, without needing a catalogue refresh.
								const toggled = before.chatProviderEnabled !== next.chatProviderEnabled;
								const hiddenChanged =
									JSON.stringify(before.hiddenModelIds ?? []) !== JSON.stringify(next.hiddenModelIds ?? []);
								if (toggled) {
									void loadCatalog({ force: true }).then(() => announceModels()).catch(() => {});
								} else if (hiddenChanged) {
									announceModels();
								}
								json(res, 200, {
									ok: true,
									action,
									message: "设置已保存",
									settings: next,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "refresh-models": {
								await loadCatalog({ force: true });
								announceModels();
								json(res, 200, {
									ok: true,
									action,
									message: `模型目录已刷新，共 ${currentCatalog().length} 个模型`,
									models: currentCatalog().map((entry) => ({
										id: entry.wire,
										name: entry.displayName,
										efforts: Object.keys(entry.efforts ?? {})
									})),
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "open-client": {
								// The directory is reported, never launched: a plugin must not
								// start processes on the user's desktop.
								json(res, 200, {
									ok: true,
									action,
									message: "智谱清言客户端数据目录",
									path: chatglmHome(),
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "route-check": {
								// Ask the host itself what the picker will see: this is the
								// same call the client's model catalog makes.
								const routes = await ctx.llm.listModels(PROVIDER_ID).catch((error) => ({
									error: error instanceof Error ? error.message : String(error)
								}));
								json(res, 200, {
									ok: true,
									action,
									enabled: chatEnabled(),
									bridgeReady: chatBaseUrl !== undefined,
									baseUrl: chatBaseUrl,
									routes,
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							case "self-test": {
								// Stream through ctx.llm exactly like a conversation does, so
								// this also exercises the host's credential hop. Calling the
								// pi provider directly would skip `resolveApiKey()` and hide
								// the "Could not resolve authentication method" failure.
								if (chatEnabled() !== true) {
									json(res, 400, {
										ok: false,
										action,
										error: "实验性对话未开启，请到设置里打开开关后再试。"
									});
									return;
								}
								const query = queryOf(req.url);
								const probeModel = query.get("model") ?? currentCatalog()[0]?.wire ?? BRIDGE_MODEL.id;
								let reply = "";
								let failure;
								const kinds = [];
								try {
									for await (const chunk of ctx.llm.stream({
										provider: PROVIDER_ID,
										model: probeModel,
										systemPrompt: "你是一个简洁的助手。",
										messages: [
											{
												role: "user",
												content: [{ type: "text", text: "只回复两个字：通了" }],
												source: { kind: "user" }
											}
										],
										maxTokens: 512
									})) {
										kinds.push(chunk.type);
										if (chunk.type === "text-delta" && typeof chunk.delta === "string") reply += chunk.delta;
										if (chunk.type === "text-delta" && typeof chunk.text === "string") reply += chunk.text;
										if (chunk.type === "finish" && chunk.reason?.kind === "error") {
											failure = chunk.reason.failure?.message ?? "stream finished with an error";
										}
									}
								} catch (error) {
									failure = error instanceof Error ? error.message : String(error);
								}
								const ok = failure === undefined && reply.length > 0;
								json(res, 200, {
									ok,
									action,
									model: probeModel,
									reply: reply.length > 0 ? reply : undefined,
									chunks: kinds.join(","),
									error: ok ? undefined : failure ?? "没有收到文本回复",
									elapsedMs: Date.now() - startedAt
								});
								return;
							}
							default:
								json(res, 400, { ok: false, action, error: `未知操作：${action}` });
						}
					} catch (error) {
						json(res, 500, {
							ok: false,
							action,
							error: error instanceof Error ? error.message : String(error),
							elapsedMs: Date.now() - startedAt
						});
					}
				}
			});

			return () => {
				disposeStatus();
				disposeAction();
			};
		});
	});

	ctx.logger?.info?.(`${PLUGIN_NAME}: 已挂载账号、积分与签到路由`);
}

export { CHAT_UNAVAILABLE };
