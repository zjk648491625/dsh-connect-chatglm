/**
 * Fixed facts about the 智谱清言 (Zhipu Qingyan) desktop client.
 *
 * The chat product is served from agentmore.chatglm.cn, but every account
 * endpoint lives on the main chatglm.cn host behind a signed-header scheme.
 * These values were observed on client version 2.0.9.
 */

export const PLUGIN_NAME = "dsh-connect-chatglm";
export const PROVIDER_ID = "chatglm";
export const PROVIDER_DISPLAY_NAME = "智谱清言";

/** Where the desktop client keeps its Chromium profile. */
export const CLIENT_DIR_NAME = "chatglm";

export const API_ORIGIN = "https://chatglm.cn";
export const WEB_ORIGIN = "https://agentmore.chatglm.cn";

/** Signing secret shipped inside the 2.0.9 main bundle. */
export const SIGN_SECRET = "8a1317a7468aa3ad86e997d08f3f31cb";

/**
 * The client appends these to every account request. `X-Sign` is
 * md5(`${timestamp}-${nonce}-${SIGN_SECRET}`) and `X-Timestamp` is the current
 * millisecond clock with its second-to-last digit replaced by
 * `(digit sum - that digit) % 10`, so the server can reject replayed clocks.
 */
export const APP_PLATFORM = "win";
export const DEFAULT_APP_VERSION = "2.0.9";

export const STATUS_PATH = `/plugins/${PLUGIN_NAME}/status`;
export const ACTION_PATH = `/plugins/${PLUGIN_NAME}/action`;

/**
 * The client's chat stream (see docs/CHAT-PROTOCOL.md): a private SSE endpoint
 * that takes `messages` plus the id of the built-in main conversation agent.
 */
export const CHAT_PATH = "/chatglm/agent-api/chat/stream";
export const CHAT_ASSISTANT_ID = "65940acff94777010aa6b796";

/**
 * The model catalog the client's own picker reads.
 *
 * `tag=available_models_v2` answers with four scenes (`main_chat`, `agentmore`,
 * `agent_model`, `coding_plan`); the plain chat stream we drive belongs to
 * `main_chat`. Each model lists `selected_model` (the wire id the stream
 * expects) and its `reasoning_efforts` (wire spellings for the effort levels).
 */
export const MODELS_PATH = "/chatglm/agent-api/operation/detail";
export const MODELS_TAG = "available_models_v2";

/** The scene whose model list applies to the chat stream route. */
export const MODELS_SCENE = "main_chat";

/** How long a fetched catalog is reused before the picker refetches. */
export const MODELS_TTL_MS = 10 * 60_000;

/** Account facts change slowly; the balance is the only moving part. */
export const PROFILE_TTL_MS = 60_000;
export const RECORDS_TTL_MS = 120_000;

/** Refresh an access token this long before it actually expires. */
export const REFRESH_WINDOW_MS = 10 * 60_000;

/** Give up on a silent stream after this long. */
export const STREAM_IDLE_TIMEOUT_MS = 120_000;

export const ACTIONS = Object.freeze({
	refreshProfile: "refresh-profile",
	refreshCredits: "refresh-credits",
	refreshLogin: "refresh-login",
	claimCheckin: "claim-checkin",
	refreshAll: "refresh-all",
	updateSettings: "update-settings",
	openClient: "open-client"
});
