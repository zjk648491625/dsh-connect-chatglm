# dsh-connect-chatglm

把本机已登录的**智谱清言**桌面客户端账号接入 DeepSeek Harness。插件自己读客户端本地登录态，不需要粘贴 token、不需要填任何配置。

> 当前能力：账号信息、积分余额、积分明细、每日签到、登录态自动续期，以及**实验性对话**（默认关闭）。
> 对话接入方式：清言客户端的聊天是自有流协议（见 `docs/CHAT-PROTOCOL.md`），插件在本机起一个只监听 `127.0.0.1` 的 OpenAI 兼容桥，把它翻译成 pi-ai 能用的 provider（`chatglm` / 模型 `qingyan`）。该协议**没有 tools**，所以这个路由只能对话、不能调用工具——因此默认关闭，在设置页里手动打开。

## 它读什么

| 来源 | 内容 |
| --- | --- |
| `%APPDATA%\chatglm\Network\Cookies` | Chromium Cookies 里明文 JWT：`chatglm_token`（access）、`chatglm_refresh_token` |
| `%APPDATA%\chatglm\logs\main.log` | 客户端版本与登录态（用于拼请求头 `X-App-Version`） |
| `.dsh\state\dsh-connect-chatglm\token.json` | 插件自己的续期结果缓存（客户端轮换 Cookie 时以 Cookie 为准） |

请求都带客户端的签名头：`X-Timestamp`（末两位校验位）、`X-Nonce`、`X-Sign`（`md5(ts-nonce-secret)`）、`X-Device-Id`、`X-App-Platform`、`X-App-Version`。

**只读为主**：插件不写客户端的 Cookies，只在 access token 临期（10 分钟内）时调一次刷新接口，把结果写进自己的缓存目录。

## 界面

- **设置页**（DSH 设置 →「智谱清言」）：两个页签
  - **总览**：账号与登录（昵称 / 手机号 / 用户 ID / 登录态到期 + 刷新登录态、打开数据目录）、积分（余额、今日签到、签到奖励、积分规则、积分明细列表）+ 刷新积分 / 立即签到 / 一键全部刷新；两张卡片可折叠，明细列表限高滚动。
  - **设置**：启用插件、输入框积分胶囊开关、**实验性对话（无工具调用）开关**、自动刷新间隔。
- **插件页**：简版卡片——账号、余额、今日签到、立即签到、一键刷新、打开设置页。
- **输入框积分胶囊**：只在当前会话选中清言模型时出现（切到别的 provider 会自动隐藏），显示 `清言积分 3,200.00 积分`，点开是账号 / 积分 / 今日签到的小卡片，右上两个胶囊按钮「⟳ 刷新」「⚙ 设置」。

## 安装

```powershell
dsh plugin install file:D:/path/to/dsh-connect-chatglm
```

或在 profile 的 `package.json` 里加依赖并启用 `include` 行：

```jsonc
{ "dependencies": { "dsh-connect-chatglm": "file:../../../插件/dsh-connect-chatglm" } }
```

```yaml
# cordis.patch.yml
- insert:
    - id: account-chatglm
      name: dsh-connect-chatglm
```

安装后在插件的 Bundles 列表里启用，浏览器按一次 `Ctrl+R` 让前端 bundle 重新加载。

## 状态与接口

插件在本地暴露两个只读/幂等接口（仅 loopback 可访问）：

- `GET /plugins/dsh-connect-chatglm/status`：`loggedIn`、`account`、`credits`、`signin`、`records`、`tokenExpiresAt`、`capabilities`
- `POST /plugins/dsh-connect-chatglm/action?action=…`：`refresh-profile`、`refresh-credits`、`refresh-login`、`claim-checkin`、`refresh-all`、`update-settings`、`open-client`、`route-check`（问宿主选择器实际能看到什么）、`self-test`（走宿主真实调用链发一句话，验证凭据链路）

签到是幂等的：今天已领过会直接回 `{"ok":true,"alreadyClaimed":true}`，不会打服务端。

## 实验性对话怎么开

设置 →「智谱清言」→ **设置** 页签 → 勾选「实验性对话（无工具调用）」。打开后模型选择器出现「智谱清言 · GLM」（provider `chatglm`，模型 `qingyan`），关掉即消失，无需重启。

实现链路：`lib/chat.js` 起本地桥（随机端口，仅 127.0.0.1）→ `lib/adapter.js` 用 `openai-completions` 指向它 → 宿主 `llm` 服务把它当作普通 provider。桥把 OpenAI 的 `messages` 折叠成清言协议的 `messages[0].content = [{type:"text",text}]`，再解析 SSE（`meta_data.full` 为全量快照、否则增量）。

自检脚本（都会真实打一次上游，消耗极少量积分）：

```powershell
node test/bridge-check.mjs     # 桥本身：非流式 + 流式 + [DONE]
node test/provider-check.mjs   # 经 pi-ai 的 provider 链路，含开关关闭后路由为空
node test/chat-probe.mjs "只回复两个字：通了"
```

## 限制

- 需要在同一台机器的智谱清言客户端里登录过；多账号只取当前登录的那一个。
- 积分规则随官方活动变化，插件只展示接口返回的 `left_score` 与积分流水。
- 实验性对话能对话但不能调用工具：清言协议没有 tools / function calling，需要工具的活请换别的模型。
- 每条对话按官方规则扣积分（一句「通了」约 2 分），插件不做额外计费或拦截。

## 许可

MIT。
