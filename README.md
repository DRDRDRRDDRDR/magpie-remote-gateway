# magpie-remote-gateway

把本机的 [Magpie](https://usemagpie.ai) 网关通过 **OpenTunnel** 共享给其他机器（手机、另一台电脑、云端 agent），并让它在开机后自动保持在线。

思路和 OpenCode 的 `opencode pair --remote` 一样：复用设备上那条 OpenTunnel 隧道身份，另注册一条 route 指向本机 Magpie 网关。一个设备只有一个 tunnel 主机名，但可以挂多条 route，所以 OpenCode 的路由和 Magpie 的路由互不冲突。

```
另一台机器 ──https://<route>.<tunnel-hostname>──▶ OpenTunnel 中继
                                                     │  (盲中继，只转发加密字节)
本机 OpenTunnel 客户端 ◀──────────────────────────────┘
        │ 终结 TLS，转发明文
        ▼
   <LAN_IP>:3425 (Magpie 网关，需网关密钥)
```

## 为什么目标是局域网地址而不是 127.0.0.1

Magpie 对来自 loopback 的请求一律视为本机、任何 token 都放行。如果把隧道 route 指向 `127.0.0.1:3425`，拿到隧道 URL 的任何人都能**免密钥**调用网关。

把 route 指向本机自己的**局域网地址**（如 `<LAN_IP>:3425`）后，连接的对端不是 loopback，Magpie 会按远程请求处理：必须带一个已启用的网关密钥，否则返回 401。这也是 Magpie 文档里对「不带 PROXY protocol 的裸 TCP 隧道」的推荐做法。

## 前置条件

- Windows（脚本里开机自启用的是当前用户 Run 键；其他系统只用 `tunnel-magpie.mjs` 也可以）
- 已安装并运行 [Magpie](https://usemagpie.ai)（`magpie` 在 PATH 里）
- 已安装 [Bun](https://bun.sh)（脚本用它运行，`bun --version` 能跑即可）
- 能访问 `https://opentunnel.xyz`；如果本机需要代理，设置 `HTTPS_PROXY` 或 `MAGPIE_TUNNEL_PROXY`
- 一个 OpenTunnel 隧道身份。SDK 默认读 `~/.local/share/opentunnel/default/`，**没有会自动创建**；如果本机已经在用 OpenCode 远程配对，这份身份已经存在，直接复用即可

## 步骤

### 1. 打开 Magpie 的局域网共享

```bash
magpie lan on
```

之后 `magpie lan` 应显示 `Share on local network: on`，并且 `netstat -ano | findstr :3425` 能看到 `0.0.0.0:3425` 在监听。

### 2. 建一个给其他机器用的网关密钥

```bash
magpie gateway-key add remote-machines
```

输出的一行就是密钥（`sk-magpie-key-...`，只显示一次）。下面用 `<GATEWAY_KEY>` 指代。

### 3. 装依赖并运行隧道

```bash
bun add @opentunnel/client
bun tunnel-magpie.mjs
```

启动后同目录会生成 `status.json`，里面有公网地址：

```json
{
  "url": "https://<route>.<tunnel-hostname>",
  "target": "<LAN_IP>:3425",
  "route": "magpie",
  "tunnel": "<tunnel-hostname>"
}
```

可用环境变量（全部可选）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `MAGPIE_TUNNEL_ROUTE` | `magpie` | route 名，URL 为 `https://<route>.<tunnel-hostname>` |
| `MAGPIE_TUNNEL_PORT` | `3425` | 本机 Magpie 端口 |
| `MAGPIE_TUNNEL_PROFILE` | `default` | OpenTunnel 配置档名 |
| `MAGPIE_TUNNEL_PROXY` | 无 | 访问 OpenTunnel API/中继用的代理，如 `http://127.0.0.1:<port>` |
| `MAGPIE_TUNNEL_IP` | 自动 | 固定目标 IPv4；不设则自动挑 RFC 1918 的局域网地址 |
| `MAGPIE_TUNNEL_LOG` / `MAGPIE_TUNNEL_STATUS` | 同目录 | 日志与状态文件路径 |

脚本会自己处理断线重连，并每 60 秒检查一次局域网 IP，变了就自动重定向 route。

### 4. 开机自启（Windows）

```powershell
powershell -ExecutionPolicy Bypass -File install-autostart.ps1
```

它会在当前目录生成 `start-hidden.vbs`（隐藏窗口启动 bun），并在 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 注册 `magpie-opentunnel`。不需要管理员权限。卸载：`install-autostart.ps1 -Remove`。

> 注意：Run 键启动的进程不带你当前终端里的临时环境变量。如果 OpenTunnel 需要代理，请把 `HTTPS_PROXY` 或 `MAGPIE_TUNNEL_PROXY` 设成**用户环境变量**。

### 5. 验证

```bash
# 不带密钥：应为 401
curl -s -o NUL -w "%{http_code}\n" https://<route>.<tunnel-hostname>/v1/models

# 带密钥：应为 200，返回模型目录
curl -s -H "Authorization: Bearer <GATEWAY_KEY>" https://<route>.<tunnel-hostname>/v1/models
```

一次真实的对话冒烟测试：

```bash
curl -s https://<route>.<tunnel-hostname>/v1/chat/completions \
  -H "Authorization: Bearer <GATEWAY_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"model":"<provider>/<model>","messages":[{"role":"user","content":"Reply with one word: pong"}],"max_tokens":16}'
```

## 其他机器怎么接

公网地址：`https://<route>.<tunnel-hostname>`；同一局域网也可以直连 `http://<LAN_IP>:3425`。密钥都是 `<GATEWAY_KEY>`。

### OpenAI 兼容客户端 / OpenCode

```bash
export OPENAI_BASE_URL=https://<route>.<tunnel-hostname>/v1
export OPENAI_API_KEY=<GATEWAY_KEY>
```

`opencode.jsonc` 里加一个 provider：

```jsonc
{
  "providers": {
    "magpie-remote": {
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://<route>.<tunnel-hostname>/v1",
        "apiKey": "<GATEWAY_KEY>"
      },
      "discovery": { "format": "openai" }
    }
  }
}
```

### Claude Code

```bash
export ANTHROPIC_BASE_URL=https://<route>.<tunnel-hostname>
export ANTHROPIC_AUTH_TOKEN=<GATEWAY_KEY>
```

### Codex

```toml
model_provider = "magpie"
model = "<provider>/<model>"

[model_providers.magpie]
name = "magpie"
base_url = "https://<route>.<tunnel-hostname>/v1"
model_catalog_url = "https://<route>.<tunnel-hostname>/v1/codex/models"
env_key = "MAGPIE_API_KEY"
wire_api = "responses"
supports_websockets = false
```

Magpie 还暴露 `/v1/messages`（Anthropic）、`/v1beta/models/...`（Gemini）、`/v1/magpie/quotas`（额度）等，见 Magpie 文档。

## 安全说明

- 网关密钥只在 Magpie 里校验，隧道本身不鉴权；**不要把密钥写进公开仓库或截图**。
- route 名是 URL 的一部分，等同于地址的保密段：别把完整的 `https://<route>.<tunnel-hostname>` 发到公开场合。想更隐蔽可以换一个随机的 route 名（`MAGPIE_TUNNEL_ROUTE=<random>`）。
- 想缩小暴露面：用 `magpie gateway-key models <id> ...` 限制密钥能用的模型，用 `magpie gateway-key limit <id> ...` 加额度，或用 `magpie gateway-key access <id> read-only` 只读。
- 局域网共享（`magpie lan on`）会让网关监听所有网卡；所有非本机请求都要密钥，密钥不对直接 401。
- 想进一步收紧到设备证书，Magpie 支持 mTLS：`magpie mtls on`、`magpie mtls issue <device>`（仅对带证书的客户端放行）。

## 排障

| 现象 | 原因与处理 |
| --- | --- |
| 脚本日志里 `fetch failed` / 连不上 opentunnel.xyz | 本机需要代理：设 `MAGPIE_TUNNEL_PROXY` 或 `HTTPS_PROXY` 再启动 |
| 公网地址返回 502 / 连接被重置 | 隧道在线但目标 `<LAN_IP>:3425` 不通：确认 Magpie 在运行、`magpie lan on` 已开、防火墙放行 3425 |
| 公网地址不带密钥也返回 200 | 目标被设成了 `127.0.0.1`（或 `MAGPIE_TUNNEL_IP` 填了回环地址）：改成局域网 IP，或打开 `magpie lan localkey on` |
| 日志出现 `route_conflict` | 同一 route 被另一个客户端占着（比如上次的进程没退）；脚本会自动退避重试，等对方释放后接管 |
| 局域网 IP 变了 | 脚本每 60 秒自动重定向；也可以直接设 `MAGPIE_TUNNEL_IP` 固定 |
| `magpie gateway-key add` 之后忘了密钥 | 密钥只显示一次，重新 `add` 一个新名字，或 `rotate <id>` 换新 |

## 文件

| 文件 | 作用 |
| --- | --- |
| `tunnel-magpie.mjs` | 保持 OpenTunnel route 在线、自动重连、IP 变化自动重定向、写 `status.json` |
| `install-autostart.ps1` | 生成 `start-hidden.vbs` 并注册/移除当前用户 Run 键自启 |
| `package.json` | 依赖 `@opentunnel/client` |

## 参考

- Magpie 文档（局域网共享、网关密钥、隧道、HTTPS/mTLS）：<https://usemagpie.ai>
- OpenTunnel 协议与客户端 SDK：<https://github.com/anomalyco/opentunnel>
