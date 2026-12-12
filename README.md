# dsh-connect-chatglm

Connect the signed-in **Zhipu Qingyan** desktop account to DeepSeek Harness. The plugin reads the client's local session by itself — no token to paste, no configuration.

> What it does today: account details, points balance, points ledger, daily check-in, automatic token renewal.
> Chat is available as an **experiment, off by default**. The Qingyan client talks a private stream protocol (see `docs/CHAT-PROTOCOL.md`), so the plugin runs a loopback-only OpenAI-compatible bridge in front of it and publishes that as a pi-ai provider (`chatglm` / model `qingyan`). The protocol has **no tools**, so this route can talk but not act — hence the switch.

## What it reads

| Source | Content |
| --- | --- |
| `%APPDATA%\chatglm\Network\Cookies` | plaintext JWTs in the Chromium cookie store: `chatglm_token` (access), `chatglm_refresh_token` |
| `%APPDATA%\chatglm\logs\main.log` | client version and sign-in trace (for `X-App-Version`) |
| `.dsh\state\dsh-connect-chatglm\token.json` | this plugin's renewal cache (a rotated cookie always wins) |

Every request carries the client's signature headers: `X-Timestamp` (with the checksum digit), `X-Nonce`, `X-Sign` (`md5(ts-nonce-secret)`), `X-Device-Id`, `X-App-Platform`, `X-App-Version`.

**Mostly read-only**: the plugin never writes the client's cookie jar; when the access token is within ten minutes of expiry it calls the refresh endpoint once and caches the result in its own state directory.

## Interface

- **Settings page** (DSH Settings → "Zhipu Qingyan"), two tabs:
  - **Overview**: account and sign-in (nickname / phone / user id / expiry, with refresh and open-data-folder), points (balance, today's check-in, reward, rule, ledger) plus refresh / check in / refresh everything. Both cards fold, and the ledger scrolls inside a fixed height.
  - **Settings**: enable the plugin, show the composer pill, the **experimental chat switch (no tool calls)**, and the poll interval.
- **Plugin page**: a compact card — account, balance, today's check-in, check in, refresh, open settings.
- **Composer pill**: appears only while the session is seated on a Qingyan model (switching to another provider hides it). It reads `Qingyan points 3,200.00 points`; clicking opens a small card with the account, the balance and today's check-in, plus two icon pills "Refresh" and "Settings".

## Install

```powershell
dsh plugin install file:D:/path/to/dsh-connect-chatglm
```

Or add the dependency to the profile and enable its `include` row:

```jsonc
{ "dependencies": { "dsh-connect-chatglm": "file:../../../插件/dsh-connect-chatglm" } }
```

```yaml
# cordis.patch.yml
- insert:
    - id: account-chatglm
      name: dsh-connect-chatglm
```

Enable it in the plugin manager, then press `Ctrl+R` once in the browser so the client bundle reloads.

## Endpoints

- `GET /plugins/dsh-connect-chatglm/status` — `loggedIn`, `account`, `credits`, `signin`, `records`, `tokenExpiresAt`, `capabilities`
- `POST /plugins/dsh-connect-chatglm/action?action=…` — `refresh-profile`, `refresh-credits`, `refresh-login`, `claim-checkin`, `refresh-all`, `update-settings`, `open-client`, `route-check` (what the picker can actually see), `self-test` (one throwaway turn through the host's real call path, to prove the credential hop)

Both are loopback-only. Check-in is idempotent: if today's reward is already collected the action returns `{"ok":true,"alreadyClaimed":true}` without hitting the server.

## Turning the experimental chat on

Settings → **Zhipu Qingyan** → **Settings** tab → tick **Experimental chat (no tool calls)**. The model picker then lists "Zhipu Qingyan · GLM" (provider `chatglm`, model `qingyan`); untick it and the route disappears, no restart needed.

Path: `lib/chat.js` starts the bridge (random port, loopback only) → `lib/adapter.js` points an `openai-completions` provider at it → the host `llm` service treats it as an ordinary provider. The bridge folds OpenAI `messages` into the protocol's `messages[0].content = [{type:"text",text}]` and parses the SSE reply (`meta_data.full` is a snapshot, otherwise a delta).

Self-checks (each makes one real upstream call and spends a few points):

```powershell
node test/bridge-check.mjs     # the bridge: non-stream, stream, [DONE]
node test/provider-check.mjs   # through pi-ai, including the route emptying when switched off
node test/chat-probe.mjs "只回复两个字：通了"
```

## Limits

- The desktop client must be signed in on this machine; with several accounts only the current one is read.
- Point rules follow the official programme; the plugin only renders what the API returns.
- The experimental chat can talk but not call tools: the Qingyan protocol has no tools / function calling. Use another model for work that needs tools.
- Every message costs points by the official rules (a single "通了" is about 2 points); the plugin neither meters nor blocks that.

## License

MIT.
