/**
 * A loopback OpenAI-compatible bridge in front of the client's chat stream.
 *
 * The 智谱清言 desktop client does not speak the OpenAI wire format: it posts
 * `{ assistant_id, conversation_id, chat_type, meta_data, messages }` to
 * `/chatglm/agent-api/chat/stream` and reads a `text/event-stream` whose frames
 * carry cumulative or incremental text depending on `meta_data.full`. DSH — and
 * pi-ai underneath it — speak `/v1/chat/completions`.
 *
 * This module closes the gap: a tiny HTTP server bound to 127.0.0.1 translates
 * OpenAI requests into the private protocol and the private stream back into
 * OpenAI chunks, so the rest of the plugin can reuse the ordinary
 * `openai-completions` API instead of reimplementing a transport in pi-ai.
 *
 * Nothing is exposed off the machine.
 *
 * Tool calling (best-effort): the upstream chat endpoint is a server-side
 * agent that executes its OWN tools and normally ignores an OpenAI `tools`
 * array. It will, however, emit a parseable `{"name","arguments"}` object when
 * tools are presented to it as a plain list of available functions with a
 * neutral "output a JSON call if you need one" instruction — verified against
 * the live service. So when the harness supplies `tools`, the bridge injects
 * that neutral catalog, detects such an object in the reply, and returns it as
 * a standard OpenAI `tool_calls` response (`finish_reason: "tool_calls"`),
 * letting the harness execute the tool and feed the result back. When the
 * harness sends `role: "tool"` messages, they are folded into the next prompt
 * as labelled results so the model can produce a final answer.
 *
 * This is deliberately best-effort: the upstream may decline to emit a call
 * and answer directly instead (its own system layer wins). In that case the
 * bridge returns plain text and the turn completes normally — the harness
 * never sees a broken protocol, only a model that chose not to call a tool.
 *
 * Protocol notes: docs/CHAT-PROTOCOL.md.
 *
 * @module dsh-connect-chatglm/chat
 */

import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

import { API_ORIGIN, CHAT_ASSISTANT_ID, CHAT_PATH } from "./constants.js";
import { signedHeaders } from "./auth.js";

/**
 * The models the bridge advertises.
 *
 * The upstream catalog is dynamic (`available_models_v2`), so this is only the
 * fallback used before the first fetch lands or when it fails. `wire` is the
 * `selected_model` value the chat stream expects; `efforts` maps the harness'
 * reasoning levels onto the wire spelling this scene accepts — `main_chat`
 * speaks `low`/`high`/`max`, not the `thinking`/`deep_thinking` spelling other
 * scenes use (sending those answers `error_code 10030 model request fail`).
 */
export const FALLBACK_MODELS = [
	{
		wire: "glm-5.4",
		displayName: "GLM-5.4",
		contextWindow: 131072,
		maxTokens: 8192,
		efforts: { low: "low", high: "high", max: "max" }
	},
	{
		wire: "glm-5.3",
		displayName: "GLM-5.3",
		contextWindow: 131072,
		maxTokens: 8192,
		efforts: { low: "low", high: "high", max: "max" }
	},
	{
		wire: "glm-5.3-flash",
		displayName: "GLM-5.3-Flash",
		contextWindow: 131072,
		maxTokens: 8192,
		efforts: { low: "low", high: "high", max: "max" }
	}
];

/**
 * The model id the bridge reports when nothing else is known.
 *
 * Kept for the status document and as the default route id; the picker itself
 * is driven by the catalog above.
 */
export const BRIDGE_MODEL = {
	id: FALLBACK_MODELS[0].wire,
	name: FALLBACK_MODELS[0].displayName,
	/**
	 * The client does not publish the window, so this stays conservative — but it
	 * cannot be smaller than the host's compaction arithmetic needs. Compaction
	 * (dsh-compaction-basic) defaults to `headroomTokens: 65536` and reserves the
	 * routed `maxTokens` on top of it; a window at or below `maxTokens + headroom`
	 * leaves no pressure budget and the route becomes unusable with
	 * "reserves 0 completion tokens and 65536 headroom tokens …". 128K is the
	 * smallest round size that clears both, and GLM serves at least this much.
	 */
	contextWindow: 131072,
	maxTokens: 8192
};

/**
 * Turn the upstream catalog into bridge models.
 *
 * @param {Array<{ wire: string, displayName: string, description?: string, efforts?: Array<{ wire: string }> }>} catalog
 * @returns {Array<{ wire: string, displayName: string, contextWindow: number, maxTokens: number, efforts: Record<string, string> }>}
 */
export function toBridgeModels(catalog) {
	const source = Array.isArray(catalog) && catalog.length > 0 ? catalog : FALLBACK_MODELS;
	const seen = new Set();
	const models = [];
	for (const entry of source) {
		const wire = typeof entry?.wire === "string" ? entry.wire.trim() : "";
		if (wire.length === 0 || seen.has(wire)) continue;
		seen.add(wire);
		// The chat stream endpoint takes the engine spelling `low`/`high`/`max`,
		// not the display spelling the `main_chat` scene publishes for its web
		// UI (`""`/`thinking`/`deep_thinking`). Verified against the live server:
		// `thinking` and `deep_thinking` come back `10030 model request fail`,
		// while `low`/`high`/`max` all finish. So the three levels are fixed here
		// and the upstream spelling is deliberately ignored.
		const efforts = { low: "low", high: "high", max: "max" };
		models.push({
			wire,
			displayName: typeof entry?.displayName === "string" && entry.displayName.length > 0 ? entry.displayName : wire,
			description: typeof entry?.description === "string" ? entry.description : undefined,
			contextWindow: BRIDGE_MODEL.contextWindow,
			maxTokens: BRIDGE_MODEL.maxTokens,
			efforts
		});
	}
	return models.length > 0 ? models : FALLBACK_MODELS;
}

const BRIDGE_PREFIX = "/v1";

/**
 * Serialize the whole DSH conversation into the one user turn the private
 * protocol actually reads.
 *
 * Why: `/chatglm/agent-api/chat/stream` keeps context server-side, keyed by
 * `conversation_id` — it ignores a multi-role `messages` array beyond the last
 * user turn (verified: sending system+user+assistant+user with an empty
 * conversation_id answers as if it never saw the earlier turns). DSH, on the
 * other hand, is a stateless model client: it sends the full history on every
 * request and expects the model to honour it. Serving as "just a model" means
 * this bridge must carry that history itself.
 *
 * We therefore flatten every turn into a single user message with explicit
 * role labels, which the upstream model honours. `conversation_id` stays empty
 * on purpose so the harness — not the client's server-side thread — owns the
 * context; otherwise the same prefix would be applied twice and the thread
 * would drift across DSH sessions.
 */
function foldSystem(messages, tools) {
	const parts = [];
	for (const message of messages) {
		const role = message?.role;
		const text = contentText(message?.content).trim();
		if (text.length === 0) continue;
		if (role === "tool") {
			// A harness tool result. Label it clearly so the model treats it as
			// function output rather than a new user request.
			const label = typeof message?.name === "string" && message.name.length > 0 ? message.name : "tool";
			parts.push(`[函数 ${label} 的返回结果]\n${text}`);
		} else if (role === "system" || role === "developer") parts.push(`[系统指令]\n${text}`);
		else if (role === "assistant") parts.push(`[助手]\n${text}`);
		else parts.push(`[用户]\n${text}`);
	}
	// Even a plain single-turn prompt is a normal user message; wrapping it in
	// a label is harmless but unnecessary, so keep the common case pristine —
	// unless tools are present, in which case the catalog must be prepended.
	const catalog = toolCatalog(tools);
	let combined;
	if (catalog.length > 0) {
		const isPlainUserTurn =
			messages.length === 1 &&
			(messages[0]?.role === "user" || messages[0]?.role === undefined);
		const body = isPlainUserTurn ? contentText(messages[0]?.content) : parts.join("\n\n");
		combined = `${catalog}\n\n${body}`;
	} else {
		const isPlainUserTurn =
			messages.length === 1 &&
			(messages[0]?.role === "user" || messages[0]?.role === undefined);
		combined = isPlainUserTurn ? contentText(messages[0]?.content) : parts.join("\n\n");
	}
	return [{ role: "user", content: [{ type: "text", text: combined }] }];
}

/**
 * Render the harness' OpenAI tools as a neutral "available functions" catalog.
 *
 * The wording matters: the upstream refuses "pretend to call this tool"
 * prompts, but does emit a JSON call object when tools are presented as a plain
 * function list with a neutral instruction. `name`/`description`/JSON-Schema
 * `parameters` are all taken from the real harness tool definitions, so the
 * model sees exactly the same tool contract it would on a native endpoint.
 */
function toolCatalog(tools) {
	if (!Array.isArray(tools) || tools.length === 0) return "";
	const lines = [];
	for (const tool of tools) {
		const fn = tool?.function ?? tool;
		const name = typeof fn?.name === "string" ? fn.name.trim() : "";
		if (name.length === 0) continue;
		const description = typeof fn?.description === "string" ? fn.description.trim() : "";
		let params = "";
		if (fn?.parameters && typeof fn.parameters === "object") {
			try { params = JSON.stringify(fn.parameters); } catch { /* ignore */ }
		}
		lines.push(`- ${name}(${params || "无参数"})${description ? ` — ${description}` : ""}`);
	}
	if (lines.length === 0) return "";
	return [
		"下面有可用函数，供你在需要时使用：",
		...lines,
		"",
		"如果需要调用函数，请只输出一个 JSON 对象，格式为 {\"name\":\"函数名\",\"arguments\":{参数名:值}}；如果不需要，直接回答。"
	].join("\n");
}

/**
 * Parse an emitted tool call from the model's text reply.
 *
 * Accepts a bare JSON object or a ```json fenced block. Only recognises calls
 * whose `name` matches one of the offered tools, so a random JSON answer is
 * never mistaken for a tool call. Returns null when the reply is a normal
 * answer (the model declined to call) or the JSON cannot be parsed.
 */
function parseToolCall(text, tools) {
	if (typeof text !== "string") return null;
	const offered = new Set(
		(Array.isArray(tools) ? tools : [])
			.map((t) => (t?.function ?? t)?.name)
			.filter((n) => typeof n === "string" && n.length > 0)
	);
	if (offered.size === 0) return null;
	let trimmed = text.trim();
	const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
	if (fenced) trimmed = fenced[1].trim();
	// Sometimes a short prose prefix/suffix surrounds the object; pull the
	// first balanced {...} block.
	if (!(trimmed.startsWith("{") && trimmed.endsWith("}"))) {
		const start = trimmed.indexOf("{");
		const end = trimmed.lastIndexOf("}");
		if (start < 0 || end <= start) return null;
		trimmed = trimmed.slice(start, end + 1);
	}
	let parsed;
	try { parsed = JSON.parse(trimmed); } catch { return null; }
	const name = typeof parsed?.name === "string" ? parsed.name.trim() : "";
	if (!offered.has(name)) return null;
	const args = parsed?.arguments && typeof parsed.arguments === "object" && !Array.isArray(parsed.arguments)
		? parsed.arguments
		: {};
	return { name, arguments: args };
}

/** Flatten an OpenAI message `content` (string or part array) into text. */
function contentText(content) {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : ""))
		.filter(Boolean)
		.join("\n");
}

/**
 * Read the private SSE stream and yield text deltas.
 *
 * Frames with `meta_data.full === true` carry the whole answer so far, so the
 * delta is whatever grew; frames without it are already incremental.
 */
export async function* streamChat({ messages, credentials, model, reasoningEffort, tools, signal, fetchImpl = globalThis.fetch }) {
	const headers = signedHeaders({
		token: credentials.token,
		deviceId: credentials.deviceId,
		extra: {
			Accept: "text/event-stream",
			"Content-Type": "application/json",
			"App-Name": "chatglm",
			"X-Request-Id": randomUUID().replace(/-/g, "")
		}
	});
	// `selected_model` is the wire id the upstream router reads; an empty value
	// means "the scene default", which is what the old single-model bridge sent.
	const selectedModel = typeof model === "string" ? model.trim() : "";
	const body = {
		assistant_id: CHAT_ASSISTANT_ID,
		conversation_id: "",
		chat_type: "user_chat",
		meta_data: {
			cogview: { rm_label_watermark: false },
			is_test: false,
			input_question_type: "xxxx",
			channel: "",
			chat_mode: "chat",
			reasoning_effort: typeof reasoningEffort === "string" ? reasoningEffort : "high",
			selected_model: selectedModel,
			is_networking: false,
			platform: "pc"
		},
		messages: foldSystem(messages, tools)
	};

	const response = await fetchImpl(`${API_ORIGIN}${CHAT_PATH}`, {
		method: "POST",
		headers,
		body: JSON.stringify(body),
		signal
	});
	if (!response.ok || response.body === null) {
		const text = await response.text().catch(() => "");
		throw new Error(`清言对话接口返回 HTTP ${response.status}${text ? `：${text.slice(0, 200)}` : ""}`);
	}

	const decoder = new TextDecoder();
	let buffer = "";
	let accumulated = "";

	for await (const chunk of response.body) {
		buffer += decoder.decode(chunk, { stream: true });
		let boundary = buffer.indexOf("\n\n");
		while (boundary >= 0) {
			const frame = buffer.slice(0, boundary);
			buffer = buffer.slice(boundary + 2);
			boundary = buffer.indexOf("\n\n");
			const dataLines = frame
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5).trim());
			if (dataLines.length === 0) continue;
			const raw = dataLines.join("\n");
			if (raw === "[DONE]") return;
			let payload;
			try {
				payload = JSON.parse(raw);
			} catch {
				continue;
			}
			if (payload?.status === "error" || payload?.event === "FatalError") {
				const detail = payload?.last_error?.message ?? payload?.last_error?.detail ?? raw.slice(0, 200);
				throw new Error(`清言对话出错：${detail}`);
			}
			const text = payload?.parts?.[0]?.content?.[0]?.text;
			if (typeof text === "string" && text.length > 0) {
				const full = payload?.meta_data?.full === true;
				let delta;
				if (full) {
					// A snapshot: emit only what the client has not seen yet.
					delta = text.startsWith(accumulated) ? text.slice(accumulated.length) : text;
					accumulated = text;
				} else {
					delta = text;
					accumulated += text;
				}
				if (delta.length > 0) yield delta;
			}
			if (payload?.status === "finish") return;
		}
	}
}

/** Write one SSE frame in the OpenAI shape. */
function writeChunk(res, payload) {
	res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

/**
 * Start the bridge.
 *
 * @param {object} options
 * @param {() => Promise<{ token: string, deviceId?: string }>} options.loadCredentials
 * @param {() => Array<object>} [options.models] the catalog to advertise and route.
 * @param {{ info?: Function, warn?: Function } | undefined} [options.logger]
 * @param {typeof fetch} [options.fetch]
 * @returns {Promise<{ baseUrl: string, close: () => Promise<void> }>}
 */
export async function startChatBridge({ loadCredentials, models, logger, fetch: fetchImpl = globalThis.fetch }) {
	/** The catalog to route by; falls back to the built-in list. */
	const catalog = () => {
		try {
			const next = models?.();
			return Array.isArray(next) && next.length > 0 ? next : FALLBACK_MODELS;
		} catch {
			return FALLBACK_MODELS;
		}
	};

	/** Resolve the requested model id, tolerating an unknown one. */
	const routeOf = (requested) => {
		const list = catalog();
		const wanted = typeof requested === "string" ? requested.trim() : "";
		const match = list.find((entry) => entry.wire === wanted);
		if (match !== undefined) return match;
		// An unknown id must not silently answer as a different model, but
		// failing the turn is worse: fall back to the scene default and let the
		// caller see which model actually answered.
		return { wire: "", displayName: wanted || BRIDGE_MODEL.name, efforts: {} };
	};

	/**
	 * Map the harness' reasoning level onto this scene's wire spelling.
	 *
	 * `main_chat` speaks `low`/`high`/`max`. A level the scene does not list is
	 * dropped to "no effort parameter" rather than sent blindly — an unsupported
	 * spelling fails the whole request upstream with `10030`.
	 */
	const effortOf = (model, requested) => {
		const level = typeof requested === "string" ? requested : "";
		if (level.length === 0 || level === "off") return "";
		const declared = model?.efforts ?? {};
		if (typeof declared[level] === "string") return declared[level];
		if (typeof declared.high === "string") return declared.high;
		return "";
	};

	const server = createServer(async (req, res) => {
		try {
			if (req.method === "GET" && req.url?.startsWith(`${BRIDGE_PREFIX}/models`)) {
				res.statusCode = 200;
				res.setHeader("content-type", "application/json; charset=utf-8");
				res.end(
					JSON.stringify({
						object: "list",
						data: catalog().map((entry) => ({ id: entry.wire, object: "model", owned_by: "zhipu" }))
					})
				);
				return;
			}
			if (req.method !== "POST" || !req.url?.startsWith(`${BRIDGE_PREFIX}/chat/completions`)) {
				res.statusCode = 404;
				res.end(JSON.stringify({ error: { message: "not found" } }));
				return;
			}

			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			let body = {};
			try {
				body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
			} catch {
				res.statusCode = 400;
				res.end(JSON.stringify({ error: { message: "invalid json" } }));
				return;
			}

			const messages = Array.isArray(body.messages) ? body.messages : [];
			const tools = Array.isArray(body.tools) ? body.tools : [];
			const created = Math.floor(Date.now() / 1000);
			const id = `chatcmpl-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
			const credentials = await loadCredentials();
			const stream = body.stream !== false;
			const route = routeOf(body.model);
			const wireModel = route.wire;
			// The harness sends `reasoning_effort` on the OpenAI body when the
			// model declares reasoning levels; a bare `thinking` switch is
			// tolerated too so an older host still maps onto `high`.
			const requestedEffort = typeof body.reasoning_effort === "string"
				? body.reasoning_effort
				: body.reasoning === true
					? "high"
					: "";
			const wireEffort = effortOf(route, requestedEffort);
			const reportedModel = wireModel || BRIDGE_MODEL.id;

			if (!stream) {
				let text = "";
				for await (const delta of streamChat({
					messages,
					credentials,
					model: wireModel,
					reasoningEffort: wireEffort,
					tools,
					signal: undefined,
					fetchImpl
				})) {
					text += delta;
				}
				const call = parseToolCall(text, tools);
				const message = call
					? { role: "assistant", content: null, tool_calls: [{
							id: `call_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
							type: "function",
							function: { name: call.name, arguments: JSON.stringify(call.arguments) }
						}] }
					: { role: "assistant", content: text };
				res.statusCode = 200;
				res.setHeader("content-type", "application/json; charset=utf-8");
				res.end(
					JSON.stringify({
						id,
						object: "chat.completion",
						created,
						model: reportedModel,
						choices: [{ index: 0, message, finish_reason: call ? "tool_calls" : "stop" }],
						usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
					})
				);
				return;
			}

			res.statusCode = 200;
			res.setHeader("content-type", "text/event-stream; charset=utf-8");
			res.setHeader("cache-control", "no-cache");
			res.setHeader("connection", "keep-alive");

			writeChunk(res, {
				id,
				object: "chat.completion.chunk",
				created,
				model: reportedModel,
				choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }]
			});

			let emitted = 0;
			const full = [];
			for await (const delta of streamChat({
				messages,
				credentials,
				model: wireModel,
				reasoningEffort: wireEffort,
				tools,
				signal: undefined,
				fetchImpl
			})) {
				emitted += delta.length;
				full.push(delta);
				// Without tools there is nothing to detect — forward deltas
				// immediately to keep first-token latency low.
				if (tools.length === 0) {
					writeChunk(res, {
						id,
						object: "chat.completion.chunk",
						created,
						model: reportedModel,
						choices: [{ index: 0, delta: { content: delta }, finish_reason: null }]
					});
				}
			}

			const call = tools.length > 0 ? parseToolCall(full.join(""), tools) : null;
			if (call) {
				// Emit a standard OpenAI tool-call chunk sequence. The harness'
				// pi-ai layer reassembles these into a toolCall block and runs
				// the tool loop; the labelled tool result comes back as a
				// `role: "tool"` message and is folded into the next prompt.
				const callId = `call_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
				writeChunk(res, {
					id,
					object: "chat.completion.chunk",
					created,
					model: reportedModel,
					choices: [{ index: 0, delta: { tool_calls: [{
						index: 0,
						id: callId,
						type: "function",
						function: { name: call.name, arguments: JSON.stringify(call.arguments) }
					}] }, finish_reason: null }]
				});
				writeChunk(res, {
					id,
					object: "chat.completion.chunk",
					created,
					model: reportedModel,
					choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
					usage: { prompt_tokens: 0, completion_tokens: emitted, total_tokens: emitted }
				});
			} else {
				// The model declined to call (or no tools were offered): if we
				// buffered, flush the accumulated text now as a single delta.
				if (tools.length > 0) {
					writeChunk(res, {
						id,
						object: "chat.completion.chunk",
						created,
						model: reportedModel,
						choices: [{ index: 0, delta: { content: full.join("") }, finish_reason: null }]
					});
				}
				writeChunk(res, {
					id,
					object: "chat.completion.chunk",
					created,
					model: reportedModel,
					choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
					usage: { prompt_tokens: 0, completion_tokens: emitted, total_tokens: emitted }
				});
			}
			res.write("data: [DONE]\n\n");
			res.end();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			logger?.warn?.(`dsh-connect-chatglm: 对话桥接失败：${message}`);
			if (!res.headersSent) {
				res.statusCode = 502;
				res.setHeader("content-type", "application/json; charset=utf-8");
				res.end(JSON.stringify({ error: { message } }));
				return;
			}
			// Mid-stream: emit an error frame the client can surface, then stop.
			writeChunk(res, { error: { message } });
			res.end();
		}
	});

	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	});
	const address = server.address();
	const port = typeof address === "object" && address !== null ? address.port : 0;
	return {
		baseUrl: `http://127.0.0.1:${port}${BRIDGE_PREFIX}`,
		async close() {
			await new Promise((resolve) => server.close(() => resolve()));
		}
	};
}
