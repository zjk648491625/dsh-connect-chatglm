/**
 * The DSH adapter for the experimental 清言 chat route.
 *
 * The transport work happens in `chat.js`: a loopback OpenAI-compatible bridge
 * built on the private stream described in docs/CHAT-PROTOCOL.md. This module
 * only describes the route to pi-ai — an `openai-completions` provider pointed
 * at that bridge, with the model list rebuilt per call so switching the
 * experiment on or off needs no restart.
 *
 * @module dsh-connect-chatglm/adapter
 */

import { createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { LlmAdapter, resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";

import { BRIDGE_MODEL, toBridgeModels } from "./chat.js";
import { PROVIDER_DISPLAY_NAME, PROVIDER_ID, STREAM_IDLE_TIMEOUT_MS } from "./constants.js";

/** Points are billed, not tokens, so the host must not price this route. */
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/**
 * The bridge runs on loopback and checks nothing, but the OpenAI SDK refuses to
 * send a request without a credential, so this placeholder is the value the
 * route reports. It is a plain string because the host passes it straight into
 * `options.apiKey`.
 */
const BRIDGE_API_KEY = "chatglm-bridge";

/**
 * An inert credential plane: the bridge reads the signed-in account itself, so
 * pi-ai must never manufacture (and later prefer) a credential of its own.
 */
const INERT_AUTH = {
	credentials: {
		async read() {},
		async list() {
			return [];
		},
		async modify() {
			throw new Error("dsh-connect-chatglm: this route has no pi-ai credential lifecycle");
		},
		async delete() {}
	},
	authContext: {
		async env() {},
		async fileExists() {
			return false;
		}
	}
};

/**
 * Describe one bridge model to pi-ai.
 *
 * The `id` is the model's wire id (`glm-5.4`), not a fixed alias: the harness
 * routes by this id and the bridge forwards it as `selected_model`, so what the
 * picker shows is what upstream answers with.
 *
 * @param {string} baseUrl the running bridge's base URL.
 * @param {{ wire: string, displayName: string, contextWindow: number, maxTokens: number, efforts?: Record<string, string> }} entry
 */
export function toPiModel(baseUrl, entry) {
	/**
	 * Declared effort levels become pi-ai's `thinkingLevelMap`, so a reasoning
	 * level picked in the harness turns into the exact wire spelling this scene
	 * accepts (`low`/`high`/`max`). Undeclared levels are omitted, which pi-ai
	 * reads as unsupported.
	 */
	const thinkingLevelMap = entry.efforts && Object.keys(entry.efforts).length > 0 ? { ...entry.efforts } : undefined;
	return {
		id: entry.wire,
		name: entry.displayName,
		api: "openai-completions",
		provider: PROVIDER_ID,
		baseUrl,
		reasoning: thinkingLevelMap !== undefined,
		...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
		input: ["text"],
		cost: { ...NO_COST },
		contextWindow: entry.contextWindow ?? BRIDGE_MODEL.contextWindow,
		maxTokens: entry.maxTokens ?? BRIDGE_MODEL.maxTokens,
		/**
		 * The bridge is our own OpenAI-shaped server, so the DeepSeek-style
		 * switches would only add noise. It folds system/developer turns into the
		 * user turn the private protocol understands, and reports no stream usage.
		 * `supportsReasoningEffort` stays on so pi-ai puts `reasoning_effort` on
		 * the body the bridge reads back.
		 */
		compat: {
			supportsReasoningEffort: thinkingLevelMap !== undefined,
			supportsUsageInStreaming: false
		}
	};
}

/** Pass-through adapter: the inner pi-ai adapter does the work. */
class PassthroughAdapter extends LlmAdapter {
	#inner;

	constructor(inner) {
		super();
		this.#inner = inner;
	}

	providerInfo(provider) {
		return this.#inner.providerInfo(provider);
	}

	providerRetryPolicy(provider) {
		return this.#inner.providerRetryPolicy(provider);
	}

	listModels(provider) {
		return this.#inner.listModels(provider);
	}

	resolveModel(provider, model, signal) {
		return this.#inner.resolveModel(provider, model, signal);
	}

	prepareCall(provider, model, signal) {
		return this.#inner.prepareCall(provider, model, signal);
	}

	stream(options) {
		return this.#inner.stream(options);
	}
}

/**
 * @param {object} options
 * @param {() => string | undefined} options.baseUrl the running bridge's base URL.
 * @param {() => boolean} options.enabled whether the experiment is switched on.
 * @param {() => Array<object>} [options.catalog] the models to publish right now.
 * @param {() => Array<string>} [options.hidden] the model ids to keep out of the picker.
 * @returns {{ adapter: LlmAdapter, piProvider: object, invalidate: () => void }}
 */
export function createChatglmAdapter({ baseUrl, enabled, catalog, hidden }) {
	const buildModels = () => {
		const current = baseUrl();
		if (current === undefined || !enabled()) return [];
		const entries = typeof catalog === "function" ? toBridgeModels(catalog()) : toBridgeModels(undefined);
		/**
		 * The catalogue keeps every model the account may use; the blacklist is a
		 * view on top of it, so unhiding one needs no refresh.
		 */
		const skip = new Set(typeof hidden === "function" ? (hidden() ?? []) : []);
		return entries.filter((entry) => !skip.has(entry.wire)).map((entry) => toPiModel(current, entry));
	};

	const provider = {
		...createProvider({
			id: PROVIDER_ID,
			name: PROVIDER_DISPLAY_NAME,
			baseUrl: baseUrl() ?? "http://127.0.0.1/v1",
			auth: {
				apiKey: {
					name: "智谱清言 bridge",
					resolve: async () => ({ auth: { apiKey: "chatglm-bridge" }, source: "dsh-connect-chatglm" })
				}
			},
			models: buildModels(),
			api: openAICompletionsApi()
		}),
		getModels: () => buildModels()
	};

	const buildProfiles = () => {
		/**
		 * The host reads a model's output reservation from this map, not from the
		 * pi-ai descriptor: `configuredMaxTokens` becomes `defaultMaxTokens`, and
		 * compaction subtracts it from the window. Leaving it empty reported
		 * "reserves 0 completion tokens" and killed the route before any request.
		 * Every published model needs its own entry.
		 */
		const configuredMaxTokens = new Map(
			buildModels().map((model) => [model.id, model.maxTokens ?? BRIDGE_MODEL.maxTokens])
		);
		const route = {
			provider: PROVIDER_ID,
			displayName: PROVIDER_DISPLAY_NAME,
			streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
			retryPolicy: resolveRetryPolicy(undefined, "dsh-connect-chatglm retryPolicy"),
			configuredMaxTokens,
			modelErrors: new Map(),
			piProvider: provider
		};
		return new Map([[PROVIDER_ID, route]]);
	};

	let profiles = buildProfiles();
	const inner = new PiAiAdapter({
		profiles: () => profiles,
		/**
		 * This is the value the host puts into `options.apiKey` and hands to the
		 * OpenAI SDK, so it must be the bare key string. Returning the pi-ai
		 * `{ auth: { apiKey } }` envelope here makes the SDK see no credential and
		 * fail every request with "Could not resolve authentication method".
		 * The bridge ignores the value; it only has to be present.
		 */
		resolveApiKey: async () => BRIDGE_API_KEY,
		auth: INERT_AUTH
	});

	return {
		adapter: new PassthroughAdapter(inner),
		// Exposed for the provider test: dsh-llm reaches the route through
		// `profiles`, so this is the same object the host streams through.
		piProvider: provider,
		invalidate: () => {
			profiles = buildProfiles();
		}
	};
}
