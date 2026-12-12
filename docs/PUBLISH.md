# 安装与验证记录（dsh-connect-chatglm）

## 0.1 数据来源与验证（2026-12-11）

| 环节 | 结果 |
| --- | --- |
| 客户端 | `C:\soft\chatglm\智谱清言.exe`，文件版本 2.0.9，Electron 壳，仅加载远程 AgentMore 前端 |
| 凭据 | `%APPDATA%\chatglm\Network\Cookies` 的 Chromium `cookies` 表，`value` 列即明文 JWT（`encrypted_value` 为空）；`chatglm.cn` 与 `agentmore.chatglm.cn` 两域各存一份相同的 access/refresh |
| 读取陷阱 | `select *` 会因 `expires_utc` 超出 JS 安全整数抛 `RangeError`，只选所需列；客户端运行时锁库，`SQLITE_BUSY` 时复制到临时目录再读 |
| 签名 | `X-Timestamp`（毫秒串，倒数第二位替换为 `(各位数字和 - 该位) % 10`）、`X-Nonce`、`X-Sign = md5(ts-nonce-8a1317a7468aa3ad86e997d08f3f31cb)` |
| 账号 | `GET /chatglm/user-api/user/info` → 昵称 `用户_JtapuN`、手机 `153****0060`、`left_score` 3200 |
| 积分明细 | `GET /chatglm/member-api/member/score_record` → 10 条流水（任务奖励 +1000、群聊消耗 -500、登录赠送 +200 …） |
| 签到 | `POST /chatglm/member-api/member/daily_login_score` → 已领取时 `status:10001`（幂等，不是错误） |
| 续期 | `POST /chatglm/user-api/user/refresh`（Bearer 用 refresh token），实测换回新的 access（363 字符，exp +1 天） |

## 0.2 界面（设置页两页签 + 插件页简版 + 输入框胶囊）

- 设置页 →「智谱清言」：**总览**（账号与登录 / 积分两张可折叠卡，积分明细限高滚动、细滚动条）+ **设置**（启用、输入框胶囊开关、刷新间隔、对话暂未接入的说明）。
- 插件页：简版卡片（账号、余额、今日签到、立即签到、一键刷新、打开设置页）。
- 输入框胶囊：`清言积分 3,200.00 积分`，点开是账号 / 积分 / 今日签到的小卡片，右上「⟳ 刷新」「⚙ 设置」两个不换行图标胶囊。

所有样式走宿主设计令牌（`--dsw-alias-*`、`--dsw-radius-*`、`--dsw-elevation-*`），在同一张注入的 `<style data-plugin-css="dsh-connect-chatglm/client.css">` 里，热重载时改写而不叠加。

## 0.3 测试

| 脚本 | 内容 | 结果 |
| --- | --- | --- |
| `test/backend-check.mjs` | 读凭据 → 账号 → 流水 → 签到幂等 | 6/6 PASS |
| `test/ui-smoke.mjs` | mock 宿主渲染整个 bundle：样式注入、两页签、折叠、签到按钮、输入框胶囊与卡片、开关隐藏胶囊、实验性对话开关、插件页简版 | 56/56 PASS |
| `test/bridge-check.mjs` | 本地桥：`/v1/models`、非流式、流式分帧、`[DONE]`、`finish_reason` | 6/6 PASS |
| `test/provider-check.mjs` | 经 pi-ai 的 provider 链路：模型发布、`streamSimple` 出文本、关掉开关后路由为空 | 5/5 PASS |

```powershell
node test/backend-check.mjs
node test/ui-smoke.mjs
node test/bridge-check.mjs
node test/provider-check.mjs
```

## 0.4 对话能力（未接入）

清言客户端的聊天**不是** OpenAI 兼容接口，而是自有流协议：

```
POST https://chatglm.cn/chatglm/agent-api/chat/stream
Accept: text/event-stream
{
  "assistant_id": "65940acff94777010aa6b796",
  "conversation_id": "",
  "chat_type": "user_chat",
  "meta_data": { "chat_mode": "chat", "reasoning_effort": "high", "platform": "pc", ... },
  "messages": [{ "role": "user", "content": [{ "type": "text", "text": "…" }] }]
}
```

响应是纯 `data:` 行的 SSE，`meta_data.full === true` 表示全量快照（替换累积文本），否则追加；`status:"finish"` 收尾。已实测可发消息并拿到回复（`通了`），续聊传回 `conversation_id` 上下文有效。

## 0.4.1 实验性对话已接入（默认关闭）

按上面的思路做成了本地桥，但**默认关闭**，因为该协议确实没有 tools：

| 文件 | 作用 |
| --- | --- |
| `lib/chat.js` | `startChatBridge()` 起一个只监听 `127.0.0.1`（随机端口）的 OpenAI 兼容服务：`GET /v1/models`、`POST /v1/chat/completions`（流式与非流式）。把 OpenAI `messages` 折叠成 `messages[0].content=[{type:"text",text}]`（system/developer 合进首个 user 轮），解析 SSE：`meta_data.full===true` 为快照、否则为增量，`status:"error"` 或 `event:"FatalError"` 抛错 |
| `lib/adapter.js` | `createChatglmAdapter({ baseUrl, enabled })`：`openai-completions` provider 指向桥，`getModels()` 每次动态求值——桥未起或开关关闭时返回空数组，所以关掉即从选择器消失 |
| `lib/index.js` | `export const inject = ["llm"]`；启动桥 → `ctx.llm.registerAdapter([PROVIDER_ID], adapter)`；`update-settings` 里 `chatProviderEnabled` 变化时 `announceModels()`（`invalidate()` + `releaseAdapter.replace([PROVIDER_ID])` 让宿主重发 `llm/adapters-updated`） |

开关：设置 →「智谱清言」→ 设置 →「实验性对话（无工具调用）」。打开后选择器出现「智谱清言 · GLM」（provider `chatglm`，模型 `qingyan`，contextWindow 65536 / maxTokens 8192）。

活体验证（`http://127.0.0.1:<插件端口>`）：

| 检查 | 结果 |
| --- | --- |
| `action=route-check`（问宿主 `ctx.llm.listModels("chatglm")`） | `{provider:"chatglm", id:"qingyan", name:"智谱清言 · GLM"}` |
| 桥启动 | `baseUrl=http://127.0.0.1:<随机端口>/v1`，`bridgeReady=true` |
| 关闭开关 | `capabilities.chat=false`、`getModels()` 返回空、选择器无该模型 |
| 打开开关 | `capabilities.chat=true`、`chatModel=qingyan`、路由出现在宿主 |

**代价**：这一层仍是纯聊天——`tools` 会被接受但忽略，agent 无法调用工具；每次对话消耗清言积分（实测一条「通了」约 2 分）。

## 0.5 安装

```powershell
dsh plugin install file:D:/data/Claws/Deepseek-Harness/插件/dsh-connect-chatglm
```

安装后插件在 Bundles 列表里显示为 `dsh-connect-chatglm 0.1.0`（应用 `applied`），浏览器 `Ctrl+R` 后前端生效。

## 0.5 修复：界面整体不显示（2026-11-11）

现象：QuWork / 智谱清言 两个插件在 DSH Desktop 里既没有插件介绍页，也没有设置页与输入框积分胶囊，但后端 `/plugins/<pkg>/status` 一切正常。

根因：宿主对 `dsh.client.immediately: true` 的动态包使用受守卫的 ctx（`dsh-cordis-client-runner` 的 `dynamicCordisContext`）：`ctx.<service>` 的**直接读取**只有在插件返回对象的 `inject` 中声明过才放行，否则 `rejectGuard` 抛出

```
service "slots" is not declared by your plugin. Declare it on the plugin you return:
{ inject: ['slots', …], apply(ctx) { … } } — a plain `function` has no declaration site
```

本插件 client bundle 原先只返回 `{ apply }`，没有 `inject`，于是 `apply()` 里第一次 `context.slots.inject(...)` 就抛错，整包挂载失败 —— 三个界面（设置页 / 插件页 / 胶囊）一起消失。`dsh-connect-lobsterai` 一直写作 `{ inject: ["slots","locale"], apply }`，所以它没受影响。

修复：factory 返回 `{ inject: ["slots", "locale"], apply }`。两处服务正是本插件用到的（`context.slots` 与 `context.locale`）。

验证：
- 以宿主同构的严格守卫 ctx 运行三个 bundle，全部 `apply OK (inject=[slots,locale])`；
- 拼接 combo 后仍注册三个 id 且 `apply=function`；
- `test/ui-smoke.mjs` 56 项 PASS；
- 同步安装副本 + 热重载后，`/plugins/dsh-connect-chatglm/status` 返回 ok=true、loggedIn=true、points=3167.03、claimed=true、chat=true。

## 0.6 收口：上下文窗口、席位门控（2026-11-12）

两条反馈的修复与结论：

1. **`Cannot switch to chatglm/qingyan: context compaction failed`**。`dsh-compaction-basic` 的默认 `headroomTokens` 是 65536，而桥的模型原来声明 `contextWindow: 65536`、`maxTokens: 8192`，于是 `65536 - 8192 - 65536 <= 0`，压缩没有压力预算可用。把 `contextWindow` 提到 131072 后压力预算为 57344；同时 `buildProfiles` 的 `configuredMaxTokens` 发布 `qingyan` 的 8192，让宿主知道输出预留。`test/window-check.mjs` 直接按 `resolveModel` 的结果算这笔账，输出 `ctx=131072 defaultMaxTokens=8192 headroom=65536 pressure=57344`。

2. **积分胶囊按席位显隐**。此前只看了两个显示开关，任何会话都挂着一枚清言积分，等于是把别处余额写在当前对话下面。现在通过 `context.inject(["modelDirectories"], …)` 拿到宿主按会话的模型目录，gate 订阅 `store.getSnapshot().current`：`provider !== "chatglm"` 或尚未解析（`current === null`）都不渲染；宿主没有该服务时退回原行为，胶囊照常显示。注意两个 hook 都放在提前 return 之前，否则设置到位时 hook 数量变化会触发 React 的 "rendered fewer hooks than expected"。

验证：`test/ui-smoke.mjs` 59 项 PASS（新增「pill hides when another provider's model is selected」「pill returns for a Qingyan model」「pill stays hidden while the seat is unresolved」）；活体 status 仍为 points=3364.97、claimed=true、chat=true。

## 0.7 修复：真机「处理失败 · Could not resolve authentication method」（2026-11-12）

症状：在会话里选 `chatglm/qingyan` 发送，报
`Could not resolve authentication method. Expected either apiKey or adminAPIKey to be set. Or for one of the "Authorization" or "api-key" headers to be explicitly omitted`。
上下文压缩那一步已经过了，失败发生在真正发请求时——即凭据没有落到 OpenAI 客户端手里。

根因：`PiAiAdapter` 的 `resolveApiKey()` 必须返回**裸字符串**。宿主
`dsh-llm-pi-ai` 用它拼 `profileOptions(profile, reasoning, apiKey)`，再作为
`options.apiKey` 交给 `pi-ai`；而 `pi-ai` 的 provider 层 `auth.apiKey.resolve()`
返回的才是 `{ auth: { apiKey } }` 信封。本插件照抄了 provider 层的形状，把信封塞进
`options.apiKey`，OpenAI SDK 认为没给凭据，于是抛上面那句。

修复（`lib/adapter.js`）：

```js
const BRIDGE_API_KEY = "chatglm-bridge";
// 宿主直接把它放进 options.apiKey，必须是纯字符串
// 信封形状 { auth: { apiKey } } 只有 provider 层的 auth.apiKey.resolve 才用
resolveApiKey: async () => BRIDGE_API_KEY
```

验证分两层，因为 `test/provider-check.mjs` 直接调 `piProvider.streamSimple` 并手传
apiKey，**跳过了**宿主那一段，测不出这个 bug：

- 新增 `test/host-check.mjs`：不带 apiKey 调 `adapter.stream()`，让适配器自己解析。
  修复后 `block-start,text-delta,block-end,usage,finish` 且回复「通了」；
  把 `resolveApiKey` 改回信封形状做反向验证，流退化成 `usage,finish`、文本为空、
  `RESULT: FAIL`——证明这个测试确实能抓住该缺陷。
- 新增 action `self-test`：走 `ctx.llm.stream()`，与真实会话同一条链路（含宿主
  `resolveApiKey`）但不出现在对话里。活体
  `POST /plugins/dsh-connect-chatglm/action?action=self-test` →
  `{"ok":true,"model":"qingyan","reply":"通了","chunks":"block-start,text-delta,block-end,usage,finish","elapsedMs":1576}`。

回归：`test/ui-smoke.mjs` 59、`test/provider-check.mjs` 5、`test/host-check.mjs` 3、
`test/bridge-check.mjs` 6，全部 PASS。同类检查了 `dsh-connect-quwork` 与
`dsh-connect-lobsterai`，两者 `resolveApiKey` 本来就返回字符串，无此隐患。
