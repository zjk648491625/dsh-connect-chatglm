/**
 * dsh-connect-chatglm — browser bundle.
 *
 * Three surfaces share one store and one poll timer:
 *
 * - a settings section ("智谱清言") with an overview of the account, the points
 *   balance, the ledger and the daily check-in;
 * - a compact card on the plugin's own page (balance, check-in, a link to the
 *   settings page);
 * - a points pill beside the composer that opens a small account card.
 *
 * The bundle is a classic script loaded through the host module loader; it only
 * requires services the host injects, so nothing is bundled here.
 *
 * @module dsh-connect-chatglm/client
 */

(function () {
	(function () {
		const loader = globalThis.__ModuleLoader__;
		if (loader === undefined) return;
		loader.load({ id: "@zjk01/dsh-connect-chatglm", factory });
	})()

	function factory(require) {
		const React = require("react");
		const h = React.createElement;
		/** Portals keep the popover out of the composer's clipping container. */
		let ReactDOM;
		try {
			ReactDOM = require("react-dom");
		} catch {
			ReactDOM = undefined;
		}

		const BUNDLE_NAME = "dsh-connect-chatglm";
		/**
		 * npm package name: the Loader entry id for the browser module and the
		 * value the host matches when it tags or evicts this plugin's styles.
		 * Distinct from BUNDLE_NAME, which backs the route and settings namespace.
		 */
		const PACKAGE_NAME = "@zjk01/dsh-connect-chatglm";
		const NAMESPACE = "dsh-connect-chatglm";
		const STATUS_PATH = "/plugins/dsh-connect-chatglm/status";
		const ACTION_PATH = "/plugins/dsh-connect-chatglm/action";
		const SETTINGS_SECTION_ID = "dsh-connect-chatglm";

		/* Must match constants.js: the host reports seating by provider id. */
		const PROVIDER_ID = "chatglm";

		const DEFAULT_POLL_INTERVAL_MS = 60_000;
		const MIN_POLL_INTERVAL_MS = 5_000;
		const MAX_POLL_INTERVAL_MS = 600_000;

		const ACTIONS = {
			refreshProfile: "refresh-profile",
			refreshCredits: "refresh-credits",
			refreshLogin: "refresh-login",
			claimCheckin: "claim-checkin",
			refreshAll: "refresh-all",
			updateSettings: "update-settings",
			refreshModels: "refresh-models",
			openClient: "open-client"
		};

		const STYLE_ID = "dsh-connect-chatglm/client.css";

		/** Design-token driven stylesheet, installed once per page. */
		const CARD_CSS = `
	.lb-root { box-sizing: border-box; }
	.lb-page { display: flex; flex-direction: column; gap: 8px; padding: 2px 0; }
	.lb-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
	.lb-head-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
	.lb-title { font-size: 15px; font-weight: 600; line-height: 1.4; color: var(--dsw-alias-label-primary, CanvasText); }
	.lb-sub { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #888); }
	.lb-head-state { flex: none; }
	.lb-tabs { display: flex; gap: 6px; padding: 3px; border-radius: var(--dsw-radius-lg, 12px); background: var(--dsw-alias-bg-layer-1, rgba(127,127,127,.08)); }
	.lb-tab { flex: 1; padding: 5px 10px; border: 0; border-radius: calc(var(--dsw-radius-lg, 12px) - 3px); background: transparent; color: var(--dsw-alias-label-tertiary, #888); font-size: 13px; font-weight: 500; line-height: 1.3; cursor: pointer; transition: background-color .12s ease, color .12s ease; }
	.lb-tab:hover { color: var(--dsw-alias-label-primary, CanvasText); }
	.lb-tab:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
	.lb-tab[aria-selected="true"] { background: var(--dsw-alias-bg-layer-3, Canvas); color: var(--dsw-alias-label-primary, CanvasText); box-shadow: var(--dsw-elevation-soft, 0 1px 3px rgba(0,0,0,.14)); }
	.lb-panel { display: flex; flex-direction: column; gap: 7px; }
	.lb-card { display: flex; flex-direction: column; gap: 6px; padding: 9px 12px; border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1, rgba(127,127,127,.22))); border-radius: var(--dsw-radius-lg, 12px); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, Canvas)); }
	.lb-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; text-align: left; }
	.lb-card-head:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 2px; border-radius: 6px; }
	.lb-card-title { font-size: 12px; font-weight: 600; line-height: 1.4; color: var(--dsw-alias-label-secondary, #666); }
	.lb-fold-icon { flex: none; display: inline-flex; align-items: center; justify-content: center; color: var(--dsw-alias-label-tertiary, #888); transition: transform .16s ease; }
	.lb-card-body { display: flex; flex-direction: column; gap: 6px; }
	.lb-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 12px; line-height: 1.4; }
	.lb-row-label { flex: none; color: var(--dsw-alias-label-tertiary, #888); }
	.lb-row-value { min-width: 0; color: var(--dsw-alias-label-primary, CanvasText); text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.lb-muted { font-size: 12px; line-height: 1.4; color: var(--dsw-alias-label-tertiary, #888); }
	.lb-num { font-size: 17px; font-weight: 600; line-height: 1.1; color: var(--dsw-alias-label-primary, CanvasText); font-variant-numeric: tabular-nums; }
	.lb-btn-row { display: flex; flex-wrap: wrap; gap: 8px; }
	.lb-btn { padding: 4px 11px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3)); border-radius: 999px; background: transparent; color: var(--dsw-alias-label-primary, CanvasText); font-size: 12px; font-weight: 500; line-height: 1.5; cursor: pointer; transition: background-color .12s ease, border-color .12s ease; }
	.lb-btn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.1)); }
	.lb-btn:active { background: var(--dsw-alias-interactive-bg-active, rgba(127,127,127,.16)); }
	.lb-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
	.lb-btn:disabled { opacity: .55; cursor: default; }
	.lb-btn-primary { border-color: var(--dsw-alias-label-primary, CanvasText); background: var(--dsw-alias-label-primary, CanvasText); color: var(--dsw-alias-bg-layer-3, Canvas); }
	.lb-btn-primary:hover { background: var(--dsw-alias-label-primary-dimmed, CanvasText); border-color: var(--dsw-alias-label-primary-dimmed, CanvasText); }
	.lb-input { box-sizing: border-box; padding: 5px 9px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3)); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1, Canvas); color: var(--dsw-alias-label-primary, CanvasText); font-size: 12px; line-height: 1.5; }
	.lb-input:focus { outline: none; border-color: var(--dsw-alias-brand-primary, #5686fe); box-shadow: 0 0 0 3px rgba(86,134,254,.16); }
	.lb-search { flex: 1 1 160px; min-width: 0; }
	.lb-check { display: flex; align-items: center; gap: 7px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-primary, CanvasText); cursor: pointer; }
	.lb-check input { flex: none; margin: 0; accent-color: var(--dsw-alias-brand-primary, #5686fe); }
	.lb-models { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; max-height: clamp(132px, calc(100vh - 520px), 360px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--dsw-alias-border-l2, rgba(127,127,127,.3)) transparent; }
	.lb-models::-webkit-scrollbar { width: 8px; }
	.lb-models::-webkit-scrollbar-thumb { border-radius: 4px; background: var(--dsw-alias-border-l2, rgba(127,127,127,.3)); }
	.lb-models::-webkit-scrollbar-track { background: transparent; }
	.lb-credits { max-height: clamp(72px, 13vh, 168px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--dsw-alias-border-l2, rgba(127,127,127,.3)) transparent; }
	.lb-credits::-webkit-scrollbar { width: 8px; }
	.lb-credits::-webkit-scrollbar-thumb { border-radius: 4px; background: var(--dsw-alias-border-l2, rgba(127,127,127,.3)); }
	.lb-model { display: flex; align-items: flex-start; gap: 9px; padding: 5px 8px; border-radius: var(--dsw-radius-md, 8px); transition: background-color .12s ease; }
	.lb-model:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.08)); }
	.lb-model[data-off="true"] { opacity: .55; }
	.lb-model-main { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
	.lb-model-name { font-size: 12px; font-weight: 500; line-height: 1.45; color: var(--dsw-alias-label-primary, CanvasText); }
	.lb-model-id { margin-left: 6px; font-size: 11px; font-weight: 400; color: var(--dsw-alias-label-tertiary, #888); }
	.lb-model-meta { font-size: 11px; line-height: 1.45; color: var(--dsw-alias-label-tertiary, #888); }
	.lb-banner { padding: 7px 10px; border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.1)); color: var(--dsw-alias-label-secondary, #666); font-size: 12px; line-height: 1.5; }
	.lb-banner-error { background: rgba(214,64,64,.12); color: var(--dsw-alias-state-error-primary, #d64040); }
	.lb-draft { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 5px 10px; border-radius: var(--dsw-radius-md, 8px); background: rgba(86,134,254,.1); color: var(--dsw-alias-label-primary, CanvasText); font-size: 12px; line-height: 1.5; }
	.lb-error { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; border-radius: var(--dsw-radius-md, 8px); background: rgba(214,64,64,.1); }
	.lb-error-title { font-size: 12px; font-weight: 600; line-height: 1.4; color: var(--dsw-alias-state-error-primary, #d64040); }
	.lb-pill { display: inline-flex; align-items: center; gap: 5px; padding: 1px 8px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.22)); border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary, #666); font-size: 12px; line-height: 1.6; cursor: pointer; transition: background-color .12s ease, border-color .12s ease; }
	.lb-pill:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.1)); }
	.lb-pill:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
	.lb-pill-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-success-primary, #2ea44f); }
	.lb-pop { position: fixed; z-index: 60; display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.28)); border-radius: var(--dsw-radius-lg, 14px); background: var(--dsw-specific-menu, Canvas); box-shadow: var(--dsw-elevation-prominent, 0 8px 32px rgba(0,0,0,.22)); backdrop-filter: var(--dsw-menu-backdrop-filter, none); font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, #444); }
	.lb-pop-head { display: flex; align-items: center; gap: 8px; }
	.lb-pop-title { flex: none; white-space: nowrap; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary, CanvasText); }
	.lb-pop-actions { display: flex; align-items: center; gap: 6px; flex: none; margin-left: auto; }
	.lb-mini { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px 3px 6px; border: 1px solid transparent; border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary, #666); font-size: 11px; font-weight: 500; line-height: 16px; cursor: pointer; transition: background-color .12s ease, border-color .12s ease, color .12s ease; }
	.lb-mini:hover { background: rgba(127,127,127,.10); border-color: var(--dsw-alias-border-l2, rgba(127,127,127,.3)); }
	.lb-mini:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
	.lb-mini:disabled { opacity: .6; cursor: default; }
	.lb-mini-brand { background: rgba(86,134,254,.10); color: var(--dsw-alias-brand-primary, #5686fe); }
	.lb-mini-brand:hover { background: rgba(86,134,254,.18); border-color: rgba(86,134,254,.34); }
	.lb-mini-icon { flex: none; }
	.lb-pop-table { display: flex; flex-direction: column; gap: 2px; }
	.lb-pop-tr { display: flex; align-items: center; gap: 8px; padding: 4px 0; }
	.lb-pop-th { flex: 1 1 0; min-width: 0; font-size: 11px; font-weight: 500; color: var(--dsw-alias-label-tertiary, #888); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.lb-pop-td { flex: none; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary, CanvasText); }
	.lb-pop-foot { font-size: 11px; line-height: 1.4; color: var(--dsw-alias-label-tertiary, #888); }
	.lb-summary { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, #666); }
	.lb-spin { animation: lb-spin .9s linear infinite; }
	@keyframes lb-spin { to { transform: rotate(360deg); } }
	@media (prefers-reduced-motion: reduce) { .lb-spin { animation: none; opacity: .55; } }
	`;

		/** Install the stylesheet, replacing an earlier copy after a hot reload. */
		function installStyles() {
			try {
				const document = globalThis.document;
				if (document === undefined || document.head === undefined) return;
				const existing = document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`);
				if (existing !== null && existing !== undefined) {
					existing.textContent = CARD_CSS;
					return;
				}
				const tag = document.createElement("style");
				tag.dataset.plugin = PACKAGE_NAME;
				tag.dataset.pluginCss = STYLE_ID;
				tag.textContent = CARD_CSS;
				document.head.appendChild(tag);
			} catch {
				// A host without a DOM still renders: the styles are cosmetic.
			}
		}

		installStyles();

		const zh = {
			title: "智谱清言",
			navPanel: "智谱清言",
			pillTitle: "清言积分",
			balance: "{total} 积分",
			hoverHint: "点击查看账号与积分",
			loading: "读取中…",
			notSignedIn: "未登录",
			unavailable: "积分不可用",
			refresh: "刷新",
			refreshing: "刷新中…",
			settings: "设置",
			signedOut: "未在智谱清言客户端检测到登录态",
			signedOutHint: "请在智谱清言客户端登录后点刷新",
			accountColumn: "账号",
			creditsColumn: "积分",
			pointsTitle: "积分",
			accountSectionTitle: "账号与登录",
			creditsSectionTitle: "积分",
			ledgerTitle: "积分明细",
			settingsTitle: "设置",
			overviewTitle: "总览",
			tabsOverview: "总览",
			tabsModels: "模型",
			tabsSettings: "设置",
			accountName: "昵称",
			accountPhone: "手机号",
			accountUid: "用户 ID",
			accountLogin: "登录态",
			tokenExpires: "登录态到期",
			statusOk: "已登录",
			statusFailed: "未登录",
			ruleLabel: "积分规则",
			memberStatus: "会员状态",
			todayCheckin: "今日签到",
			claimedYes: "已领取",
			claimedNo: "未领取",
			claimReward: "签到奖励",
			actionRefreshProfile: "刷新账号",
			actionRefreshCredits: "刷新积分",
			actionRefreshLogin: "刷新登录态",
			actionClaim: "立即签到",
			actionRefreshAll: "一键全部刷新",
			actionOpenClient: "打开数据目录",
			actionOpenSettings: "打开设置页",
			actionOpenSettingsFailed: "打不开设置页，请从 DSH 设置 → 智谱清言 进入",
			actionRunning: "正在执行：{action}…",
			actionSucceeded: "已完成：{action}",
			actionSucceededElapsed: "已完成：{action} · {ms}ms",
			actionFailed: "操作失败：{action}",
			actionNoMessage: "服务端未返回说明",
			showCredits: "在输入框显示积分胶囊",
			showCreditsHint: "关闭后输入框旁不再显示积分。",
			enabled: "启用插件",
			enabledHint: "关闭后停止刷新账号与积分，输入框胶囊也会隐藏。",
			refreshIntervalLabel: "自动刷新间隔（秒）",
			cardHint: "积分为智谱清言账号余额；对话能力暂未接入 DSH。",
			chatProvider: "实验性对话（无工具调用）",
			chatProviderHint:
				"开启后模型选择器会出现清言账号可用的全部模型：插件在本机起一个只监听 127.0.0.1 的 OpenAI 兼容桥，把请求转成清言客户端的流协议。该协议没有 tools，agent 轮次只能对话、不能调用工具。",
			chatEnabledHint: "实验性对话已开启：模型选择器里可选清言账号下的模型；它不能调用工具。",
			chatUnavailable: "清言客户端的对话走自有流协议，暂不能作为模型 provider 接入；当前提供账号、积分与签到。",
			chatModelsLabel: "可用模型",
			chatModelsNone: "暂未取到模型目录（点击刷新，或确认登录态有效）",
			chatModelsRefresh: "刷新模型目录",
			chatModelsRefreshed: "模型目录已刷新",
			chatEffortLabel: "推理强度",
			chatEffortHint: "low / high / max 三档，对应清言引擎的快速 / 深度 / 极致。",
			modelsVisibleCount: "已启用 {enabled} / {total} 个模型",
			catalogLive: "目录来自清言",
			catalogFallback: "内置模型（目录未取到）",
			modelSearchPlaceholder: "搜索模型",
			reloadModels: "重新拉取",
			modelToggleAll: "全选",
			modelToggleNone: "全不选",
			modelOnlyEnabled: "只看已启用",
			modelDraftHint: "改动尚未保存",
			modelSave: "保存",
			modelDiscard: "撤销",
			modelsHint: "取消勾选的模型不会出现在模型选择器里。",
			modelsEmpty: "没有匹配的模型",
			modelContext: "上下文 {tokens}",
			modelMaxTokens: "输出 {tokens}",
			modelReasoning: "支持推理强度",
			modelEfforts: "档位 {levels}",
			lastRefresh: "最近刷新 {time}",
			noRecords: "暂无积分记录",
			clientPathLabel: "数据目录",
			summary: "智谱清言 · {total} 积分",
			foldToggle: "折叠或展开",
			errorTitle: "出错了",
			ledgerEmpty: "暂无记录"
		};

		const en = {
			title: "Zhipu Qingyan",
			navPanel: "Zhipu Qingyan",
			pillTitle: "Qingyan points",
			balance: "{total} points",
			hoverHint: "Open account and points",
			loading: "Loading…",
			notSignedIn: "Not signed in",
			unavailable: "Points unavailable",
			refresh: "Refresh",
			refreshing: "Refreshing…",
			settings: "Settings",
			signedOut: "No signed-in account found in the Zhipu Qingyan client",
			signedOutHint: "Sign in to the desktop client, then refresh",
			accountColumn: "Account",
			creditsColumn: "Points",
			pointsTitle: "Points",
			accountSectionTitle: "Account and sign-in",
			creditsSectionTitle: "Points",
			ledgerTitle: "Points ledger",
			settingsTitle: "Settings",
			overviewTitle: "Overview",
			tabsOverview: "Overview",
			tabsModels: "Models",
			tabsSettings: "Settings",
			accountName: "Nickname",
			accountPhone: "Phone",
			accountUid: "User id",
			accountLogin: "Sign-in",
			tokenExpires: "Sign-in expires",
			statusOk: "Signed in",
			statusFailed: "Signed out",
			ruleLabel: "Points rule",
			memberStatus: "Membership",
			todayCheckin: "Today's check-in",
			claimedYes: "Collected",
			claimedNo: "Not collected",
			claimReward: "Reward",
			actionRefreshProfile: "Refresh account",
			actionRefreshCredits: "Refresh points",
			actionRefreshLogin: "Refresh sign-in",
			actionClaim: "Check in now",
			actionRefreshAll: "Refresh everything",
			actionOpenClient: "Open data folder",
			actionOpenSettings: "Open settings",
			actionOpenSettingsFailed: "Could not open settings; use DSH Settings → Zhipu Qingyan",
			actionRunning: "Running: {action}…",
			actionSucceeded: "Done: {action}",
			actionSucceededElapsed: "Done: {action} · {ms}ms",
			actionFailed: "Failed: {action}",
			actionNoMessage: "The server sent no message",
			showCredits: "Show the points pill beside the composer",
			showCreditsHint: "Turn off to hide the points pill.",
			enabled: "Enable the plugin",
			enabledHint: "Turn off to stop polling and hide the composer pill.",
			refreshIntervalLabel: "Refresh interval (seconds)",
			cardHint: "These points are the Zhipu Qingyan balance; chat is not wired to DSH yet.",
			chatProvider: "Experimental chat (no tool calls)",
			chatProviderHint:
				"When on, the picker lists every model the Qingyan account can use: the plugin starts a loopback-only OpenAI-compatible bridge and translates requests into the client's private stream. That protocol has no tools, so an agent turn can talk but not act.",
			chatEnabledHint: "Experimental chat is on: pick any model the Qingyan account offers in the model picker. It cannot call tools.",
			chatUnavailable: "The Qingyan client speaks a private stream protocol, so it cannot act as a model provider yet. This plugin exposes the account, points and check-in.",
			chatModelsLabel: "Available models",
			chatModelsNone: "No model catalog yet (refresh, or check that the login is still valid)",
			chatModelsRefresh: "Refresh models",
			chatModelsRefreshed: "Model catalog refreshed",
			chatEffortLabel: "Reasoning effort",
			chatEffortHint: "low / high / max map to the Qingyan engine's fast / deep / ultimate.",
			modelsVisibleCount: "{enabled} of {total} models enabled",
			catalogLive: "live catalog",
			catalogFallback: "built-in models (no catalog yet)",
			modelSearchPlaceholder: "Search models",
			reloadModels: "Reload",
			modelToggleAll: "Select all",
			modelToggleNone: "Select none",
			modelOnlyEnabled: "Enabled only",
			modelDraftHint: "Unsaved changes",
			modelSave: "Save",
			modelDiscard: "Discard",
			modelsHint: "Unchecked models are left out of the model picker.",
			modelsEmpty: "No matching models",
			modelContext: "context {tokens}",
			modelMaxTokens: "output {tokens}",
			modelReasoning: "reasoning effort",
			modelEfforts: "levels {levels}",
			lastRefresh: "Last refresh {time}",
			noRecords: "No points records yet",
			clientPathLabel: "Data folder",
			summary: "Zhipu Qingyan · {total} points",
			foldToggle: "Collapse or expand",
			errorTitle: "Something went wrong",
			ledgerEmpty: "No records"
		};

		/** Build a translator over the local dictionaries. */
		function fallbackTranslator(locale) {
			const table = locale === "en" ? en : zh;
			return (key, params) => {
				const template = table[key] ?? key;
				if (params === undefined) return template;
				return template.replace(/\{(\w+)\}/g, (match, name) =>
					params[name] === undefined ? match : String(params[name])
				);
			};
		}

		/** Two decimals, thousands separated. */
		function points(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) return "—";
			return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
		}

		/** `128K` style token counts, as the other connectors print them. */
		function tokens(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) return "—";
			if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
			if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
			return String(value);
		}

		/** `HH:mm` for a timestamp. */
		function clock(value) {
			if (typeof value !== "number") return "—";
			const date = new Date(value);
			return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
		}

		/** `YYYY-MM-DD HH:mm` for a timestamp. */
		function dateTime(value) {
			if (typeof value !== "number") return "—";
			const date = new Date(value);
			const month = String(date.getMonth() + 1).padStart(2, "0");
			const day = String(date.getDate()).padStart(2, "0");
			const hour = String(date.getHours()).padStart(2, "0");
			const minute = String(date.getMinutes()).padStart(2, "0");
			return `${date.getFullYear()}-${month}-${day} ${hour}:${minute}`;
		}

		// ---------------------------------------------------------------- store ---

		const listeners = new Set();
		let snapshot;
		let fetchedAt;
		let transportError;
		let actionState;
		let pendingAction;
		let timer;
		let timerIntervalMs = DEFAULT_POLL_INTERVAL_MS;

		function intervalMs() {
			const seconds = snapshot?.settings?.refreshIntervalSeconds;
			const raw = typeof seconds === "number" ? seconds * 1000 : DEFAULT_POLL_INTERVAL_MS;
			return Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, raw));
		}

		function syncTimer() {
			const next = intervalMs();
			if (timer !== undefined && next === timerIntervalMs) return;
			if (timer !== undefined) clearInterval(timer);
			timerIntervalMs = next;
			timer = setInterval(() => {
				void load();
			}, next);
			if (typeof timer.unref === "function") timer.unref();
		}

		function view() {
			return { status: snapshot, fetchedAt, transportError, actionState, pendingAction };
		}

		function publish() {
			const next = view();
			for (const listener of [...listeners]) listener(next);
		}

		async function load() {
			try {
				const response = await fetch(STATUS_PATH, { headers: { accept: "application/json" } });
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const payload = await response.json();
				snapshot = payload;
				fetchedAt = Date.now();
				transportError = undefined;
				syncTimer();
				publish();
			} catch (error) {
				transportError = error instanceof Error ? error.message : String(error);
				publish();
			}
		}

		function subscribe(listener) {
			listeners.add(listener);
			listener(view());
			if (listeners.size === 1) syncTimer();
			void load();
			return () => {
				listeners.delete(listener);
			};
		}

		function useStatus() {
			const [state, setState] = React.useState(() => view());
			React.useEffect(() => subscribe(setState), []);
			return [state, load];
		}

		// --------------------------------------------------- host model seating

		let hostModelDirectories;
		const selectionListeners = new Set();

		/** The model directory for one session, if the host has one. */
		function modelSelectionStore(sessionId) {
			if (hostModelDirectories === undefined) return undefined;
			if (typeof sessionId !== "string" || sessionId.length === 0) return undefined;
			try {
				return hostModelDirectories.directoryFor(sessionId)?.store;
			} catch {
				return undefined;
			}
		}

		/** The provider/model the session is bound to, or undefined when unknown. */
		function readModelSelection(sessionId) {
			const store = modelSelectionStore(sessionId);
			if (store === undefined) return undefined;
			const current = store.getSnapshot?.()?.current;
			if (current === null || current === undefined) return {};
			return { provider: current.provider, model: current.model };
		}

		/** Subscribe to the session's model seating. */
		function useModelSelection(sessionId) {
			const [selection, setSelection] = React.useState(() => readModelSelection(sessionId));
			React.useEffect(() => {
				const notify = () => setSelection(readModelSelection(sessionId));
				selectionListeners.add(notify);
				const store = modelSelectionStore(sessionId);
				const unsubscribe = store?.subscribe?.(notify);
				notify();
				return () => {
					selectionListeners.delete(notify);
					unsubscribe?.();
				};
			}, [sessionId]);
			return selection;
		}

		/** Run one action and keep the outcome for the banner. */
		async function act(action, body) {
			pendingAction = action;
			actionState = { phase: "pending", action };
			publish();
			let succeeded = false;
			try {
				const response = await fetch(`${ACTION_PATH}?action=${encodeURIComponent(action)}`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(body ?? {})
				});
				const payload = await response.json().catch(() => undefined);
				if (response.ok && payload?.ok !== false) {
					succeeded = true;
					actionState = {
						phase: "ok",
						action,
						message: payload?.message,
						elapsedMs: typeof payload?.elapsedMs === "number" ? payload.elapsedMs : undefined
					};
				} else {
					actionState = {
						phase: "failed",
						action,
						message: payload?.error ?? payload?.message ?? `HTTP ${response.status}`
					};
				}
			} catch (error) {
				actionState = { phase: "failed", action, message: error instanceof Error ? error.message : String(error) };
			} finally {
				pendingAction = undefined;
				void load();
			}
			return succeeded;
		}

		// -------------------------------------------------------------- helpers ---

		function row(label, value) {
			return h(
				"div",
				{ className: "lb-row" },
				h("span", { className: "lb-row-label" }, label),
				h("span", { className: "lb-row-value" }, value)
			);
		}

		function section(title, ...children) {
			return h(
				"div",
				{ className: "lb-card" },
				h("div", { className: "lb-card-title" }, title),
				...children
			);
		}

		function block(...children) {
			return h("div", { className: "lb-card" }, ...children);
		}

		/** A card whose body folds away, keeping long pages short. */
		function FoldableSection(props) {
			const [open, setOpen] = React.useState(true);
			return h(
				"div",
				{ className: "lb-card", "data-lobster-fold": props.foldId },
				h(
					"button",
					{
						type: "button",
						className: "lb-card-head",
						"aria-expanded": open ? "true" : "false",
						"data-lobster-fold-toggle": props.foldId,
						title: props.t("foldToggle"),
						onClick: () => setOpen((value) => !value)
					},
					h("span", { className: "lb-card-title" }, props.title),
					h("span", { className: "lb-fold-icon", "data-open": open ? "true" : "false" }, chevron(open))
				),
				open
					? h("div", { className: "lb-card-body", "data-lobster-fold-body": props.foldId }, ...props.children)
					: null
			);
		}

		function foldableSection(t, foldId, title, ...children) {
			return h(FoldableSection, { t, foldId, title }, ...children);
		}

		function actionButton(label, onClick, disabled, variant) {
			return h(
				"button",
				{
					type: "button",
					className: variant === "primary" ? "lb-btn lb-btn-primary" : "lb-btn",
					onClick,
					disabled: disabled === true
				},
				label
			);
		}

		/** The shared outcome banner: a click must never look like it did nothing. */
		function actionBanner(t, state, nameOf) {
			if (state === undefined) return null;
			const action = nameOf(state.action);
			if (state.phase === "pending") return h("div", { className: "lb-banner", "data-lobster-action-state": "pending" }, t("actionRunning", { action }));
			if (state.phase === "failed") {
				return h(
					"div",
					{ className: "lb-banner lb-banner-error", "data-lobster-action-state": "failed" },
					`${t("actionFailed", { action })}${state.message ? ` · ${state.message}` : ` · ${t("actionNoMessage")}`}`
				);
			}
			const suffix = typeof state.elapsedMs === "number" ? t("actionSucceededElapsed", { action, ms: state.elapsedMs }) : t("actionSucceeded", { action });
			return h(
				"div",
				{ className: "lb-banner", "data-lobster-action-state": "ok" },
				state.message ? `${suffix} · ${state.message}` : suffix
			);
		}

		function checkbox(label, checked, onChange, disabled) {
			return h(
				"label",
				{ className: "lb-check" },
				h("input", {
					type: "checkbox",
					checked: checked === true,
					disabled: disabled === true,
					onChange: (event) => onChange(event.target.checked)
				}),
				h("span", null, label)
			);
		}

		// ------------------------------------------------------- model picker ---

		/** The meta line under a model name, same shape the other connectors use. */
		function modelDescription(t, model) {
			const parts = [];
			if (Number.isFinite(model.contextWindow)) parts.push(t("modelContext", { tokens: tokens(model.contextWindow) }));
			if (Number.isFinite(model.maxTokens)) parts.push(t("modelMaxTokens", { tokens: tokens(model.maxTokens) }));
			const levels = Array.isArray(model.efforts) ? model.efforts : [];
			if (levels.length > 0) parts.push(t("modelEfforts", { levels: levels.join(" / ") }));
			return parts.join(" · ");
		}

		/**
		 * The checkable model catalogue, mirroring dsh-connect-lobsterai and
		 * dsh-connect-quwork: a search box, bulk toggles, a per-row checkbox, a
		 * draft with Save / Discard, and a meta line per model.
		 *
		 * The host stores a blacklist (`hiddenModelIds`), so the draft holds the
		 * hidden set and `enabled` is its complement. An undefined draft means
		 * "show the saved state"; saving only clears it once the host confirms, so
		 * a failed write never loses the user's edits.
		 */
		function ModelConfigList(props) {
			const t = props.t;
			const models = Array.isArray(props.models) ? props.models : [];
			const saved = Array.isArray(props.hiddenModelIds) ? props.hiddenModelIds : [];
			const [draft, setDraft] = React.useState(undefined);
			const [query, setQuery] = React.useState("");
			const [onlyEnabled, setOnlyEnabled] = React.useState(false);

			const hidden = draft ?? saved;
			const dirty = draft !== undefined;
			const busy = props.busy === true;
			const isHidden = (id) => hidden.includes(id);

			const toggleOne = (id, on) => {
				const base = new Set(draft ?? saved);
				if (on) base.delete(id);
				else base.add(id);
				setDraft([...base]);
			};
			const setAll = (hide) => setDraft(hide ? models.map((model) => model.id) : []);
			const save = async () => {
				if (draft === undefined) return;
				const ok = await props.onSave(draft);
				if (ok === true) setDraft(undefined);
			};
			const discard = () => setDraft(undefined);

			const needle = String(query).trim().toLowerCase();
			const shown = models.filter((model) => {
				if (onlyEnabled && isHidden(model.id)) return false;
				if (needle.length === 0) return true;
				return (
					String(model.name ?? "").toLowerCase().includes(needle) || String(model.id).toLowerCase().includes(needle)
				);
			});
			const enabledCount = models.filter((model) => !isHidden(model.id)).length;

			return h(
				"div",
				{ className: "lb-root", "data-lobster-model-config": true },
				h(
					"div",
					{ className: "lb-muted" },
					t("modelsVisibleCount", { enabled: enabledCount, total: models.length }),
					" · ",
					props.catalogLive === true ? t("catalogLive") : t("catalogFallback")
				),
				h(
					"div",
					{ className: "lb-btn-row" },
					h("input", {
						type: "search",
						className: "lb-input lb-search",
						placeholder: t("modelSearchPlaceholder"),
						"aria-label": t("modelSearchPlaceholder"),
						value: query,
						onChange: (event) => setQuery(String(event?.target?.value ?? ""))
					}),
					actionButton(t("reloadModels"), () => props.onReload?.(), busy),
					actionButton(t("modelToggleAll"), () => setAll(false), busy),
					actionButton(t("modelToggleNone"), () => setAll(true), busy)
				),
				h(
					"div",
					{ className: "lb-btn-row" },
					checkbox(t("modelOnlyEnabled"), onlyEnabled, setOnlyEnabled),
					h("span", { className: "lb-muted" }, t("modelsHint"))
				),
				dirty
					? h(
							"div",
							{ className: "lb-draft", "data-lobster-draft": true },
							h("span", null, t("modelDraftHint")),
							h(
								"span",
								{ className: "lb-btn-row" },
								actionButton(t("modelSave"), () => { void save(); }, busy, "primary"),
								actionButton(t("modelDiscard"), discard, busy)
							)
						)
					: null,
				shown.length === 0
					? h("div", { className: "lb-muted" }, t("modelsEmpty"))
					: h(
							"ul",
							{ className: "lb-models" },
							...shown.map((model) =>
								h(
									"li",
									{
										key: model.id,
										className: "lb-model",
										"data-off": isHidden(model.id) === true,
										title: model.id
									},
									h("input", {
										type: "checkbox",
										checked: !isHidden(model.id),
										disabled: busy,
										"aria-label": String(model.name ?? model.id),
										onChange: (event) => toggleOne(model.id, event?.target?.checked === true)
									}),
									h(
										"div",
										{ className: "lb-model-main" },
										h(
											"div",
											{ className: "lb-model-name" },
											h("span", null, String(model.name ?? model.id)),
											h("span", { className: "lb-model-id" }, model.id)
										),
										h("div", { className: "lb-model-meta" }, modelDescription(t, model))
									)
								)
							)
						)
			);
		}

		// ---------------------------------------------------------------- icons ---

		function refreshIcon(busy) {
			return h(
				"svg",
				{
					className: busy === true ? "lb-mini-icon lb-spin" : "lb-mini-icon",
					width: 12,
					height: 12,
					viewBox: "0 0 16 16",
					fill: "none",
					"aria-hidden": "true"
				},
				h("path", {
					d: "M13.3 8a5.3 5.3 0 1 1-1.55-3.75",
					stroke: "currentColor",
					strokeWidth: 1.5,
					strokeLinecap: "round"
				}),
				h("path", { d: "M13.4 2.2v2.9h-2.9", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" })
			);
		}

		function gearIcon() {
			return h(
				"svg",
				{ className: "lb-mini-icon", width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
				h("path", {
					d: "M8 1.9l1 .3.7 1.2 1.4.3.9 1.1-.3 1.4.9 1.1v1.4l-.9 1.1.3 1.4-.9 1.1-1.4.3-.7 1.2-1 .3-1-.3-.7-1.2-1.4-.3-.9-1.1.3-1.4-.9-1.1V7.7l.9-1.1-.3-1.4.9-1.1 1.4-.3.7-1.2z",
					stroke: "currentColor",
					strokeWidth: 1.2,
					strokeLinejoin: "round"
				}),
				h("circle", { cx: 8, cy: 8, r: 2.1, stroke: "currentColor", strokeWidth: 1.2 })
			);
		}

		function chevron(open) {
			return h(
				"svg",
				{
					width: 12,
					height: 12,
					viewBox: "0 0 16 16",
					fill: "none",
					"aria-hidden": "true",
					style: open ? undefined : { transform: "rotate(-90deg)" }
				},
				h("path", { d: "M4 6l4 4 4-4", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" })
			);
		}

		// -------------------------------------------------------------- popover ---

		const useIsomorphicLayoutEffect = typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

		/** Place the card next to the pill, flipping and clamping to the viewport. */
		function useAnchoredPosition(open, anchorRef, panelRef) {
			const [position, setPosition] = React.useState(undefined);
			useIsomorphicLayoutEffect(() => {
				if (!open) return undefined;
				const place = () => {
					const anchor = anchorRef.current;
					const panel = panelRef.current;
					if (!anchor || !panel) return;
					const box = anchor.getBoundingClientRect();
					const width = panel.offsetWidth || 268;
					const height = panel.offsetHeight || 220;
					let left = box.right - width;
					left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
					let top = box.top - height - 8;
					if (top < 8) top = box.bottom + 8;
					setPosition({ left: `${left}px`, top: `${top}px` });
				};
				place();
				window.addEventListener("resize", place);
				window.addEventListener("scroll", place, true);
				return () => {
					window.removeEventListener("resize", place);
					window.removeEventListener("scroll", place, true);
				};
			}, [open]);
			return position;
		}

		// --------------------------------------------------------------- surfaces ---

		/** The points pill beside the composer, plus its account card. */
		function ComposerCredits(props) {
			const t = props.t;
			const [state, reload] = useStatus();
			const [open, setOpen] = React.useState(false);
			const anchorRef = React.useRef(null);
			const panelRef = React.useRef(null);
			const position = useAnchoredPosition(open, anchorRef, panelRef);

			const status = state.status;
			const signedIn = status?.loggedIn === true;
			const total = status?.credits?.points;
			const busy = state.pendingAction !== undefined;
			const caption = typeof total === "number" ? t("balance", { total: points(total) }) : t("unavailable");

			React.useEffect(() => {
				if (!open) return undefined;
				const onKey = (event) => {
					if (event.key === "Escape") setOpen(false);
				};
				const onPointer = (event) => {
					const anchor = anchorRef.current;
					const panel = panelRef.current;
					if (anchor?.contains(event.target) === true) return;
					if (panel?.contains(event.target) === true) return;
					setOpen(false);
				};
				window.addEventListener("keydown", onKey);
				window.addEventListener("pointerdown", onPointer, true);
				return () => {
					window.removeEventListener("keydown", onKey);
					window.removeEventListener("pointerdown", onPointer, true);
				};
			}, [open]);

			const card =
				open && ReactDOM !== undefined && typeof document !== "undefined"
					? ReactDOM.createPortal(
							h(
								"div",
								{
									ref: panelRef,
									className: "lb-root lb-pop",
									role: "dialog",
									"data-lobster-credits-panel": true,
									style: position ?? { visibility: "hidden", left: 0, top: 0 }
								},
								h(
									"div",
									{ className: "lb-pop-head" },
									h("span", { className: "lb-pop-title" }, t("title")),
									h(
										"span",
										{ className: "lb-pop-actions" },
										h(
											"button",
											{
												type: "button",
												className: "lb-mini",
												disabled: busy,
												title: t("refresh"),
												"data-lobster-credits-refresh": true,
												style: { whiteSpace: "nowrap", flex: "none" },
												onClick: () => {
													void act(ACTIONS.refreshCredits).then(() => restate(reload));
												}
											},
											refreshIcon(busy),
											h("span", null, busy ? t("refreshing") : t("refresh"))
										),
										h(
											"button",
											{
												type: "button",
												className: "lb-mini lb-mini-brand",
												title: t("settings"),
												"data-lobster-credits-settings": true,
												style: { whiteSpace: "nowrap", flex: "none" },
												onClick: () => {
													if (!openSettingsSection()) {
														window.alert(t("actionOpenSettingsFailed"));
													}
													setOpen(false);
												}
											},
											gearIcon(),
											h("span", null, t("settings"))
										)
									)
								),
								signedIn
									? h(
											"div",
											{ className: "lb-pop-table" },
											h(
												"div",
												{ className: "lb-pop-tr" },
												h("span", { className: "lb-pop-th" }, t("accountColumn")),
												h("span", { className: "lb-pop-td" }, status?.account?.nickname ?? status?.account?.phone ?? "—")
											),
											h(
												"div",
												{ className: "lb-pop-tr" },
												h("span", { className: "lb-pop-th" }, t("creditsColumn")),
												h("span", { className: "lb-pop-td" }, points(total))
											),
											h(
												"div",
												{ className: "lb-pop-tr" },
												h("span", { className: "lb-pop-th" }, t("todayCheckin")),
												h("span", { className: "lb-pop-td" }, status?.signin?.claimedToday === true ? t("claimedYes") : t("claimedNo"))
											)
										)
									: h("div", { className: "lb-muted" }, t("signedOut")),
								h(
									"div",
									{ className: "lb-pop-foot" },
									typeof state.fetchedAt === "number" ? t("lastRefresh", { time: clock(state.fetchedAt) }) : ""
								),
								typeof status?.error === "string"
									? h("div", { className: "lb-error", "data-lobster-credits-error": true }, status.error)
									: null
							),
							document.body
						)
					: null;

			return h(
				"span",
				{ className: "lb-root", style: { position: "relative", display: "inline-flex", alignItems: "center" } },
				h(
					"button",
					{
						ref: anchorRef,
						type: "button",
						className: "lb-pill",
						title: t("hoverHint"),
						"aria-haspopup": "dialog",
						"aria-expanded": open ? "true" : "false",
						"data-lobster-credits-trigger": true,
						onClick: () => setOpen((value) => !value)
					},
					h("span", { className: "lb-pill-name" }, t("pillTitle")),
					h("span", { className: "lb-pill-dot", "aria-hidden": "true" }),
					h("span", { className: "lb-pill-value" }, caption)
				),
				card
			);
		}

		/** Reload the store after an action already refreshed the server. */
		function restate(reload) {
			if (typeof reload === "function") void reload();
		}

		/** Honour the display settings and the session's seating before rendering. */
		function ComposerCreditsGate(props) {
			const [state] = useStatus();
			// Both hooks run on every render: an early return above the second one
			// would change the hook count as settings arrive, and React rejects that
			// with "rendered fewer hooks than expected".
			const selection = useModelSelection(props.sessionId);
			const settings = state.status?.settings;
			if (settings?.enabled === false) return null;
			if (settings?.showCreditsInMainUi !== true) return null;
			if (settings?.creditPosition !== "composer") return null;
			// Only when this session is actually talking to Zhipu Qingyan: a pill
			// that follows every session would report someone else's balance. An
			// unresolved selection (`{}`) keeps it hidden until the host answers.
			if (selection !== undefined && selection.provider !== PROVIDER_ID) return null;
			return h(ComposerCredits, props);
		}

		/** The plugin's own page: a short summary and a compact card. */
		function PluginPage(props) {
			const t = props.t;
			const [state] = useStatus();
			const [busy, setBusy] = React.useState(undefined);
			const status = state.status;
			const settings = status?.settings;
			const actionState = state.actionState;

			if (status === undefined) return h("span", { className: "lb-root lb-summary" }, t("loading"));
			const total = status.credits?.points;
			if (props.view === "summary") {
				return h("span", { className: "lb-root lb-summary" }, t("summary", { total: points(total) }));
			}

			const run = async (action, body) => {
				setBusy(action);
				try {
					return await act(action, body);
				} finally {
					setBusy(undefined);
				}
			};

			const actionName = (action) => {
				switch (action) {
					case ACTIONS.refreshProfile: return t("actionRefreshProfile");
					case ACTIONS.refreshCredits: return t("actionRefreshCredits");
					case ACTIONS.refreshLogin: return t("actionRefreshLogin");
					case ACTIONS.claimCheckin: return t("actionClaim");
					case ACTIONS.refreshAll: return t("actionRefreshAll");
					case ACTIONS.openClient: return t("actionOpenClient");
					case ACTIONS.updateSettings: return t("settingsTitle");
					default: return action;
				}
			};

			const failures = [state.transportError, status.error].filter((entry) => typeof entry === "string" && entry.length > 0);

			return h(
				"div",
				{ className: "lb-root lb-page", "data-lobster-card": true },
				h(
					"div",
					{ className: "lb-head" },
					h(
						"div",
						{ className: "lb-head-text" },
						h("div", { className: "lb-title" }, t("title")),
						h("div", { className: "lb-sub" }, status.loggedIn ? `${t("statusOk")} · ${status.account?.nickname ?? ""}` : t("statusFailed"))
					),
					h("span", { className: "lb-head-state" }, h("span", { className: "lb-pill" }, points(total), " ", t("creditsColumn")))
				),
				section(
					t("accountSectionTitle"),
					row(t("accountName"), status.account?.nickname ?? "—"),
					row(t("accountPhone"), status.account?.phone ?? "—"),
					row(t("tokenExpires"), dateTime(status.tokenExpiresAt))
				),
				section(
					t("creditsSectionTitle"),
					h("div", { className: "lb-num" }, points(total)),
					row(t("todayCheckin"), status.signin?.claimedToday === true ? t("claimedYes") : t("claimedNo")),
					row(t("claimReward"), status.signin?.reward === undefined ? "—" : `${points(status.signin.reward)}`)
				),
				h(
					"div",
					{ className: "lb-btn-row" },
					actionButton(busy === ACTIONS.claimCheckin ? `${t("actionClaim")}…` : t("actionClaim"), () => { void run(ACTIONS.claimCheckin); }, busy !== undefined, "primary"),
					actionButton(t("actionRefreshAll"), () => { void run(ACTIONS.refreshAll); }, busy !== undefined),
					actionButton(t("actionOpenSettings"), () => {
						if (!openSettingsSection()) window.alert(t("actionOpenSettingsFailed"));
					}, busy !== undefined)
				),
				actionBanner(t, actionState, actionName),
				h("div", { className: "lb-muted" }, t("cardHint")),
				failures.length === 0
					? null
					: h(
							"div",
							{ className: "lb-error", "data-lobster-error": true },
							h("div", { className: "lb-error-title" }, t("errorTitle")),
							...failures.map((message, index) => h("div", { key: index }, message))
						)
			);
		}

		/** The panel inside DSH's own settings window. */
		function SettingsPanel(props) {
			const t = props.t;
			const [state] = useStatus();
			const [tab, setTab] = React.useState("overview");
			const status = state.status;
			const actionState = state.actionState;
			const busy = state.pendingAction;

			if (status === undefined) {
				return h("div", { className: "lb-root lb-page" }, h("div", { className: "lb-muted" }, t("loading")));
			}

			const settings = status.settings ?? {};
			const account = status.account;
			const credits = status.credits;
			const signin = status.signin;
			const records = Array.isArray(status.records) ? status.records : [];

			const run = (action, body) => {
				void act(action, body);
			};

			const actionName = (action) => {
				switch (action) {
					case ACTIONS.refreshProfile: return t("actionRefreshProfile");
					case ACTIONS.refreshCredits: return t("actionRefreshCredits");
					case ACTIONS.refreshLogin: return t("actionRefreshLogin");
					case ACTIONS.claimCheckin: return t("actionClaim");
					case ACTIONS.refreshAll: return t("actionRefreshAll");
					case ACTIONS.openClient: return t("actionOpenClient");
					case ACTIONS.updateSettings: return t("settingsTitle");
					default: return action;
				}
			};

			const quick = (...buttons) => h("div", { className: "lb-btn-row" }, ...buttons);

			const overviewBody = [
				foldableSection(
					t,
					"account",
					t("accountSectionTitle"),
					quick(
						actionButton(t("actionRefreshLogin"), () => run(ACTIONS.refreshLogin), busy !== undefined),
						actionButton(t("actionOpenClient"), () => run(ACTIONS.openClient), busy !== undefined)
					),
					row(t("accountName"), account?.nickname ?? "—"),
					row(t("accountPhone"), account?.phone ?? "—"),
					row(t("accountUid"), account?.uid ?? "—"),
					row(t("accountLogin"), status.loggedIn === true ? t("statusOk") : t("statusFailed")),
					row(t("tokenExpires"), dateTime(status.tokenExpiresAt))
				),
				foldableSection(
					t,
					"credits",
					t("creditsSectionTitle"),
					quick(
						actionButton(t("actionRefreshCredits"), () => run(ACTIONS.refreshCredits), busy !== undefined),
						actionButton(busy === ACTIONS.claimCheckin ? `${t("actionClaim")}…` : t("actionClaim"), () => run(ACTIONS.claimCheckin), busy !== undefined, "primary"),
						actionButton(t("actionRefreshAll"), () => run(ACTIONS.refreshAll), busy !== undefined)
					),
					h("div", { className: "lb-num" }, points(credits?.points)),
					row(t("todayCheckin"), signin?.claimedToday === true ? t("claimedYes") : t("claimedNo")),
					row(t("claimReward"), signin?.reward === undefined ? "—" : points(signin.reward)),
					row(t("ruleLabel"), credits?.rule ?? "—"),
					h("div", { className: "lb-card-title", style: { marginTop: "4px" } }, t("ledgerTitle")),
					records.length === 0
						? h("div", { className: "lb-muted" }, t("ledgerEmpty"))
						: h(
								"ul",
								{ className: "lb-credits", "data-lobster-credit-items": true },
								...records.map((record, index) =>
									h(
										"li",
										{ className: "lb-row", key: record.id ?? index, title: record.title },
										h("span", { className: "lb-row-label" }, record.title),
										h("span", { className: "lb-row-value" }, points(record.score))
									)
								)
							)
				)
			];

			const settingsBody = [
				section(
					t("settingsTitle"),
					checkbox(t("enabled"), settings.enabled === true, (value) => run(ACTIONS.updateSettings, { enabled: value })),
					checkbox(t("showCredits"), settings.showCreditsInMainUi === true, (value) => run(ACTIONS.updateSettings, { showCreditsInMainUi: value })),
					checkbox(t("chatProvider"), settings.chatProviderEnabled === true, (value) => run(ACTIONS.updateSettings, { chatProviderEnabled: value })),
					h("div", { className: "lb-muted" }, t("chatProviderHint")),
					h("div", { className: "lb-muted" }, t("enabledHint")),
					row(
						t("refreshIntervalLabel"),
						h("input", {
							className: "lb-input",
							type: "number",
							min: 5,
							max: 600,
							step: 5,
							style: { width: "88px" },
							defaultValue: String(settings.refreshIntervalSeconds ?? 60),
							onBlur: (event) => {
								const seconds = Number(event.target.value);
								if (Number.isFinite(seconds) && seconds >= 5 && seconds <= 600) {
									run(ACTIONS.updateSettings, { refreshIntervalSeconds: seconds });
								}
							}
						})
					),
					h("div", { className: "lb-muted" }, settings.chatProviderEnabled === true ? t("chatEnabledHint") : t("chatUnavailable")),
					settings.chatProviderEnabled === true ? h("div", { className: "lb-muted" }, t("chatEffortHint")) : null
				)
			];

			/**
			 * The model catalogue gets its own tab, as in dsh-connect-lobsterai and
			 * dsh-connect-quwork: a list of rows does not belong inside the settings
			 * card, and keeping it out of that card is what stops the page from
			 * growing a scrollbar of its own.
			 */
			const modelsBody = settings.chatProviderEnabled === true
				? [
						section(
							t("chatModelsLabel"),
							h(ModelConfigList, {
								t,
								models: Array.isArray(status.capabilities?.chatCatalog) ? status.capabilities.chatCatalog : [],
								hiddenModelIds: status.capabilities?.chatHidden ?? settings.hiddenModelIds ?? [],
								catalogLive: (status.capabilities?.chatCatalog?.length ?? 0) > 0,
								busy: busy !== undefined,
								onReload: () => run(ACTIONS.refreshModels, {}),
								onSave: async (ids) => (await act(ACTIONS.updateSettings, { hiddenModelIds: ids })) === true
							})
						)
					]
				: [
						section(
							t("chatModelsLabel"),
							h("div", { className: "lb-muted" }, t("chatUnavailable")),
							h("div", { className: "lb-btn-row" }, actionButton(t("chatProvider"), () => run(ACTIONS.updateSettings, { chatProviderEnabled: true }), busy !== undefined, "primary"))
						)
					];

			const tabs = [
				["overview", t("tabsOverview"), overviewBody],
				["models", t("tabsModels"), modelsBody],
				["settings", t("tabsSettings"), settingsBody]
			];
			const active = tabs.find((entry) => entry[0] === tab) ?? tabs[0];

			const failures = [state.transportError, status.error].filter((entry) => typeof entry === "string" && entry.length > 0);

			return h(
				"div",
				{ className: "lb-root lb-page", "data-lobster-settings": true },
				h(
					"div",
					{ className: "lb-head" },
					h(
						"div",
						{ className: "lb-head-text" },
						h("div", { className: "lb-title" }, t("title")),
						h("div", { className: "lb-sub" }, status.loggedIn ? `${t("statusOk")} · ${account?.nickname ?? ""}` : t("statusFailed"))
					),
					h("span", { className: "lb-head-state" }, h("span", { className: "lb-pill" }, points(credits?.points), " ", t("creditsColumn")))
				),
				h(
					"div",
					{ className: "lb-tabs", role: "tablist" },
					...tabs.map(([id, label]) =>
						h(
							"button",
							{
								key: id,
								type: "button",
								role: "tab",
								className: "lb-tab",
								"data-lobster-tab": id,
								"aria-selected": id === active[0] ? "true" : "false",
								onClick: () => setTab(id)
							},
							label
						)
					)
				),
				h("div", { className: "lb-panel", role: "tabpanel", "data-lobster-tab-panel": active[0] }, ...active[2]),
				actionBanner(t, actionState, actionName),
				failures.length === 0
					? null
					: h(
							"div",
							{ className: "lb-error", "data-lobster-error": true },
							h("div", { className: "lb-error-title" }, t("errorTitle")),
							...failures.map((message, index) => h("div", { key: index }, message))
						)
			);
		}

		/** Open the host's settings window on this plugin's section. */
		function openSettingsSection() {
			try {
				const bridge = globalThis.__DSH_SETTINGS__;
				if (bridge && typeof bridge.open === "function") {
					bridge.open(SETTINGS_SECTION_ID);
					return true;
				}
				const event = new CustomEvent("dsh:open-settings", { detail: { section: SETTINGS_SECTION_ID } });
				globalThis.dispatchEvent?.(event);
				return true;
			} catch {
				return false;
			}
		}

		// -------------------------------------------------------------- mounting ---

		/* The host calls `api.apply(ctx)` on the object a bundle factory returns.
		 * A dynamic package's service access is gated by the returned plugin's
		 * `inject`: the host guard rejects `ctx.slots` / `ctx.locale` reads that are
		 * not declared here, so both seats must be listed. */
		return {
			inject: ["slots", "locale"],
			apply(context) {
			let translator;
			context.effect(() => context.locale.register(NAMESPACE, { zh, en }), "dsh-connect-chatglm locale");
			translator = context.locale.bind(NAMESPACE);
			const t = translator;

			/* The credits pill belongs to a session seated on this provider, so the
			 * host's per-session model directory has to be reachable from the gate.
			 * An older shell without the service leaves `hostModelDirectories`
			 * undefined, and the gate then renders unconditionally. */
			try {
				context.inject(["modelDirectories"], (scope) => {
					hostModelDirectories = scope.modelDirectories;
					for (const notify of [...selectionListeners]) notify();
				});
			} catch {
				// Not every host build exposes model seating; the pill still works.
			}

			try {
				context.slots.inject("settings.section", () =>
					context.slots.register(
						{
							name: "settings.section",
							id: SETTINGS_SECTION_ID,
							order: 45,
							label: () => t("navPanel"),
							locale: NAMESPACE,
							inject: () => ({ t })
						},
						SettingsPanel
					)
				);
			} catch (error) {
				console.error("[dsh-connect-chatglm] settings section failed to register:", error);
			}

			try {
				context.slots.inject("settings.section.icon", () =>
					context.slots.register(
						{
							name: "settings.section.icon",
							id: SETTINGS_SECTION_ID,
							order: 45
						},
						(props) => {
										const size = typeof props?.size === "number" && props.size > 0 ? props.size : 16;
										return h("img", {
											src: "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2264%22%20height%3D%2264%22%20viewBox%3D%220%200%2064%2064%22%20role%3D%22img%22%20aria-label%3D%22%E6%99%BA%E8%B0%B1%E6%B8%85%E8%A8%80%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22cg%22%20x1%3D%228%22%20y1%3D%226%22%20x2%3D%2256%22%20y2%3D%2258%22%20gradientUnits%3D%22userSpaceOnUse%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%233b6ef6%22%2F%3E%3Cstop%20offset%3D%220.55%22%20stop-color%3D%22%236a4df5%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%239b3df0%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20x%3D%224%22%20y%3D%224%22%20width%3D%2256%22%20height%3D%2256%22%20rx%3D%2216%22%20fill%3D%22url(%23cg)%22%2F%3E%3Cpath%20d%3D%22M22%2020h20v6H22zM22%2030h14v6H22zM22%2040h20v6H22z%22%20fill%3D%22%23fff%22%20opacity%3D%220.92%22%2F%3E%3Ccircle%20cx%3D%2244%22%20cy%3D%2233%22%20r%3D%227%22%20fill%3D%22none%22%20stroke%3D%22%23fff%22%20stroke-width%3D%223%22%20opacity%3D%220.92%22%2F%3E%3Cpath%20d%3D%22M49.4%2038.4L55%2044%22%20stroke%3D%22%23fff%22%20stroke-width%3D%223%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E",
											alt: "",
											width: size,
											height: size,
											"aria-hidden": "true",
											style: {
												width: `${size}px`,
												height: `${size}px`,
												display: "block",
												borderRadius: "4px",
												objectFit: "contain",
												opacity: props?.active === false ? 0.75 : 1
											}
										});
									}
					)
				);
			} catch (error) {
				console.error("[dsh-connect-chatglm] settings icon failed to register:", error);
			}

			try {
				context.slots.inject("plugins.bundle.config", () =>
					context.slots.register(
						{
							name: "plugins.bundle.config",
							id: `${SETTINGS_SECTION_ID}-page`,
							key: BUNDLE_NAME,
							locale: NAMESPACE,
							inject: () => ({ t })
						},
						PluginPage
					)
				);
			} catch (error) {
				console.error("[dsh-connect-chatglm] plugin page failed to register:", error);
			}

			try {
				context.slots.inject("conversation.input.right", () =>
					context.slots.register(
						{
							name: "conversation.input.right",
							id: "chatglm-credits",
							order: 5,
							locale: NAMESPACE,
							inject: () => ({ t })
						},
						ComposerCreditsGate
					)
				);
			} catch (error) {
				console.error("[dsh-connect-chatglm] the points pill failed to register:", error);
			}
			}
		};
	}
})();
