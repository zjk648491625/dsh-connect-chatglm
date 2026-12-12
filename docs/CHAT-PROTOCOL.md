# 智谱清言（AgentMore 桌面端 2.0.9）聊天接口协议

逆向目标：用脚本发一条消息并拿到流式回复。**结论：已打通。**

- 可执行脚本：`%TEMP%\cg-chat-ok.mjs`
- 抓取时间：2026-12-11
- 前端来源：`https://agentmore.chatglm.cn/assets/index-Dgk0tW5R.js`（入口）
  + 懒加载 chunk `assets/ChatList-Lk997ehv.js`（真正的请求体构造在这里）

---

## 1. 最终可用的请求

```
POST https://chatglm.cn/chatglm/agent-api/chat/stream
Content-Type: application/json
Accept: text/event-stream
```

### Headers（全部）

| Header | 值 | 说明 |
| --- | --- | --- |
| `Authorization` | `Bearer <chatglm_token>` | cookie 里的 JWT |
| `Content-Type` | `application/json` | |
| `Accept` | `text/event-stream` | 必须；否则前端/网关按 JSON 处理 |
| `App-Name` | `chatglm` | 来自 bundle 的 `bte()` |
| `X-Device-Id` | `a840d4a49208468eb955fec3fa480f13` | |
| `X-App-Platform` | `win` | |
| `X-App-Version` | `2.0.9` | |
| `X-Request-Id` | 32 位随机 hex（`randomUUID()` 去连字符） | |
| `X-Timestamp` | 见签名算法 | |
| `X-Nonce` | `randomUUID()` 去连字符 | |
| `X-Sign` | `md5(timestamp + "-" + nonce + "-" + secret)` | secret `8a1317a7468aa3ad86e997d08f3f31cb` |
| `Origin` | `https://agentmore.chatglm.cn` | |
| `Referer` | `https://agentmore.chatglm.cn/` | |

签名算法（`X-Timestamp`）：

1. 取当前毫秒时间戳字符串 `now`（13 位）。
2. 取倒数第二位数字 `d`。
3. 令 `sum` = 所有位数字之和，把倒数第二位替换成 `(sum - d) % 10`。
4. `X-Sign = md5(`${ts}-${nonce}-8a1317a7468aa3ad86e997d08f3f31cb`)`。

### Body

```json
{
  "assistant_id": "65940acff94777010aa6b796",
  "conversation_id": "",
  "chat_type": "user_chat",
  "meta_data": {
    "cogview": { "rm_label_watermark": false },
    "is_test": false,
    "input_question_type": "xxxx",
    "channel": "",
    "chat_mode": "chat",
    "reasoning_effort": "high",
    "selected_model": "",
    "is_networking": false,
    "platform": "pc"
  },
  "messages": [
    { "role": "user", "content": [{ "type": "text", "text": "只回复两个字：通了" }] }
  ]
}
```

### 三个关键点（都是踩过的坑）

1. **`messages` 数组，不是 `prompt`。** 之前用 `{prompt, chat_mode}` 拿到 500 / 400，就是因为字段名整体错了。真实构造（`ChatList-Lk997ehv.js` 内 `streamAssistantReply`）是：
   ```js
   { assistant_id, conversation_id, chat_type:"user_chat", meta_data:{...}, messages:[{role:"user", content:...}] }
   ```
2. **`messages[0].content` 必须是内容块数组** `[{type:"text",text:"..."}]`。
   - 传裸字符串 `"只回复两个字：通了"` → **400 `invalid param`**
   - 传 `[{type:"text",text}]` → **200 + SSE**
3. **`chat_type: "user_chat"` 必须带**（主对话分支）。去掉 → 400 `invalid param`。

### 前置步骤

**不需要**。`conversation_id` 传空字符串，服务端会在首个事件里返回新建的 `conversation_id`；后续把该值填回去即可续聊（已验证上下文延续）。

---

## 2. 响应格式：SSE（`text/event-stream`）

只有 `data:` 行，没有 `event:` 行（正常路径）。每个 `data:` 是一个完整 JSON：

```json
{
  "id": "6b1bcd4ab2d8c028aa77a7cc",
  "conversation_id": "6b1bcd4ab2d8c028aa77a7cb",
  "parts": [
    {
      "id": "6b1bcd4ab2d8c028aa77a7cc",
      "logic_id": "bb192813-4768-4040-96e3-ca09774e88ed",
      "role": "assistant",
      "content": [{ "type": "text", "text": "通了", "tool_calls": {} }],
      "model": "moe_53",
      "meta_data": { "agent": { "node": "worker_chat_agent" } },
      "status": "init"
    }
  ],
  "created_at": "2026-12-11 18:15:38",
  "status": "init",
  "last_error": {},
  "meta_data": { "full": true }
}
```

### 事件序列（实测 4~5 条）

1. 第 1 条：`model:"ping_package"`、`content: []`、`meta_data.full: true` —— 预热/占位，无正文。
2. 中间若干条：`content[0].text` 是**增量片段**，`meta_data` 里**没有** `full` 字段。
3. 倒数第二条：`meta_data.full: true`，正文是**全量快照**。
4. 最后一条：`status: "finish"`、`meta_data.full: true` —— 结束。

### 拼装规则（重要）

- `meta_data.full === true` → 整体**替换**累积文本；
- 无 `full` 字段 → **追加**。

实测（问「从1数到10」）：

```
[1] status=init   full=true       text=""
[2] status=init   full=undefined  text="1 2"
[3] status=init   full=undefined  text=" 3 4 5"
[4] status=init   full=true       text="1 2 3 4 5 6 7 8 9 10"
[5] status=finish full=true       text="1 2 3 4 5 6 7 8 9 10"
```

若只看最后一条事件的文本也能拿到完整答案；但按上面的规则逐条拼才是正确的流式语义。

### 其它 `status` 取值（来自 bundle 的错误处理逻辑）

- `finish` → 正常结束
- `intervene` → 需要人工干预，按致命错误处理
- `error` → 流内错误，`last_error` 里有内容
- `event: FatalError` → 致命错误（会把 `data` 直接当错误内容抛出）

---

## 3. 端点是按 `chat_mode` 路由的

bundle 里的映射表（`xte`）：

| chat_mode | 端点 |
| --- | --- |
| `chat` | `/chatglm/agent-api/chat/stream` ✅ 本文档验证的就是这条 |
| `chat_agent` | `/chatglm/agent-api/chat/stream`（body 用 `agent_id` 分支） |
| `engine_agent` | `/chatglm/mainchat-api/engine/stream` |
| `deep_thinking` | `/chatglm/backend-api/assistant/stream` |
| 其它 / 未命中 | `/chatglm/agent-api/stream`（兜底） |

主对话（`chat`）用 `assistant_id`（固定值 `65940acff94777010aa6b796`，bundle 里的常量 `cs`）+ `chat_type:"user_chat"`；
agent 会话用 `agent_id` + `meta_data.mcp_list`，没有 `chat_type`。

---

## 4. 实测输出

```
$ node cg-chat-ok.mjs
通了
---
回复文本: "通了"
conversation_id: 6b1bcd721a092909f1d4e00b
最终 status: finish
```

续聊（把 conversation_id 作为第二个参数）：

```
$ node cg-chat-ok.mjs "刚才你数到几？只回答数字" 6b1bcd7747d18a5e88a62e79
10
---
回复文本: "10"
conversation_id: 6b1bcd7747d18a5e88a62e79
最终 status: finish
```

---

## 5. 失败路径备忘（别再原样重试）

| 尝试 | 结果 | 原因 |
| --- | --- | --- |
| `POST /chatglm/agent-api/chat/stream` body `{prompt, conversation_id:"", chat_mode:"chat_agent", meta_data:{}}` | 200 但 `{"status":500,"message":"internal server error"}` | 缺 `messages`/`assistant_id`，服务端解析 body 失败 |
| 同上但 `messages[0].content` 是裸字符串 | 400 `invalid param` | content 必须是块数组 |
| 同上但去掉 `chat_type` | 400 `invalid param` | 主对话分支必带 `chat_type:"user_chat"` |
| `POST /chatglm/agent-api/chat/stream` 用 `agent_id` + `chat_mode:"chat_agent"` 单发 | 400 `invalid param` | agent 分支需要真实存在的 agent_id |
| `POST /chatglm/agent-api/conversation` body `{}` | 400 `invalid param` | 创建会话需要完整字段；但**聊天下发并不需要先建会话** |

## 6. 复现要点

- token 从 Chromium Cookies SQLite 的 `value` 列取（`host_key='chatglm.cn'`, `name='chatglm_token'`），
  **只 select 需要的列**，`select *` 会因 `expires_utc` 超出 JS 安全整数抛 RangeError。
- 纯 Node 24 内置能力（`fetch` / `crypto` / `node:sqlite`），无 npm 依赖。
- 全程只读：未修改客户端目录或任何已有用户文件。
