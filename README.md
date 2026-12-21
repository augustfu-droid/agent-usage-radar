# Agent Usage Radar

**Zero-dependency local AI agent token & AIGC credit auditor across macOS, Windows, Linux & WSL2.**

[![npm version](https://img.shields.io/npm/v/agent-usage-radar?color=14B8A6&style=flat-square)](https://www.npmjs.com/package/agent-usage-radar)
[![Node >=22.13](https://img.shields.io/badge/node-%3E%3D22.13%20(node%3Asqlite)-38BDF8?style=flat-square)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-22C55E?style=flat-square)](./package.json)
[![Tests](https://img.shields.io/badge/tests-146%2F146%20passing-22C55E?style=flat-square)](./test)
[![License: MIT](https://img.shields.io/badge/license-MIT%20Core-F59E0B?style=flat-square)](./package.json)
[![Live Benchmark](https://img.shields.io/badge/benchmark-%26%20pricing-0EA5E9?style=flat-square)](https://kestreldevtools.site/radar.html)
[![HOL Guard](https://img.shields.io/endpoint?url=https%3A%2F%2Fhol.org%2Fapi%2Fregistry%2Fbadges%2Fplugin%3Fslug%3Daugustfu-droid%252Fagent-usage-radar%26metric%3Drelease)](https://hol.org/registry/plugins/augustfu-droid%2Fagent-usage-radar?utm_source=hol_marketplace&utm_medium=plugins_badge&utm_campaign=plugins&utm_content=augustfu-droid%2Fagent-usage-radar&ref=plugin-author-5dc237a4)
[![agent-usage-radar MCP server](https://glama.ai/mcp/servers/augustfu-droid/agent-usage-radar/badges/score.svg)](https://glama.ai/mcp/servers/augustfu-droid/agent-usage-radar)

[![Agent Usage Radar — Local AI Agent Token & AIGC Credit Auditor](https://kestreldevtools.site/media/agent-radar-promo-banner.png)](https://kestreldevtools.site/radar.html)

> **Reads usage logs locally · No usage telemetry · Node.js 22.13+ (`node:sqlite`)**
> Radar saves license state and may store usage history locally. MCP clients receive report data. See [installation and data access](#install-the-mcp-plugin-in-claude-code-or-codex) before enabling the plugin.
> Audits **38+ local AI coding agents, IDEs, gateways & AIGC studios** — OpenAI Codex, Claude Code, Google Antigravity, Nous Hermes (Host & WSL2), Cursor, Windsurf, Zed AI, Aider, Cline/Roo, JetBrains Junie, Alibaba Qoder, WorkBuddy, Dreamina/Jimeng, Volcengine Ark, MiniMax, Kimi, Trae, LM Studio, and more.

---

## Quick Start (1 Command, Zero Install)

**Trial timing** — Your 14-day Pro trial starts the first time you actually use a Pro feature (`budget`, `html`, `ui`, full-history `json`, or the Pro MCP tools), not when you look around. `status`, `scan`, last-7-days `json`, and `check_daily_token_budget` never start the clock, so checking whether the tool installed correctly costs you nothing. No card is required, and `status` shows `TRIAL_NOT_STARTED` until the trial really begins.

**If `npx` resolves an older version** — the newest build is also attached to each [GitHub Release](https://github.com/augustfu-droid/agent-usage-radar/releases/latest) as a tarball, which installs identically and needs no registry:

```bash
npm install -g https://github.com/augustfu-droid/agent-usage-radar/releases/download/v1.2.11/agent-usage-radar-1.2.11.tgz
agent-usage-radar scan
```

```bash
# 1. Forever-free MIT CLI usage summary (Host + WSL2)
npx agent-usage-radar scan

# Filter any scan/export by date range (ISO YYYY-MM-DD, UTC)
npx agent-usage-radar scan --from 2026-11-01 --to 2026-11-30

# 2. Forecast when you will hit your monthly/daily budget + top burn drivers (Trial / Pro)
npx agent-usage-radar budget --monthly 200
npx agent-usage-radar budget --monthly 200 --daily 15 --recorded-only --json

# 3. Launch local loopback GUI (127.0.0.1, date-range picker, bilingual EN/ZH, $/¥ toggle)
npx agent-usage-radar ui

# 4. Export offline single-file HTML dashboard or Zero-PII JSON
npx agent-usage-radar html --out radar-report.html --from 2026-11-01 --to 2026-11-30
npx agent-usage-radar json --out radar-report.json --from 2026-11-01 --to 2026-11-30

# 5. Sync daily Schema 2 first-party pricing catalog
npx agent-usage-radar sync-prices

# 6. Run built-in stdio MCP server so agents can check their own spend & budget runway before overspending
npx agent-usage-radar mcp
```

- **No WSL scan?** Run `npx agent-usage-radar scan --no-wsl`.
- **Desktop launchers included**: double-click `Agent-Radar.command` on macOS or `Agent-Radar-UI.cmd` on Windows.

---

## Why Engineers Switch from Naive Trackers

| Capability | **Agent Usage Radar** | `ccusage` | `tokscale` | `splitrail` |
| :--- | :---: | :---: | :---: | :---: |
| **Multi-Agent Coverage (Codex, Claude, Antigravity, Hermes, Cursor, Windsurf, Cline/Roo)** | **38+ tools** | ~5 | ~6 | Limited |
| **Strict Inclusive vs. Disjoint Cache Math** *(fixes Codex double-counting)* | **Yes** | Partial | Partial | No |
| **Lock-Free Host + WSL2 SQLite WAL Reads** *(no `SQLITE_BUSY` / file copying)* | **Yes** | No | No | Partial |
| **Identity-Keyed History Ledger** *(survives rolling JSONL log rotation)* | **Yes** | No | No | Partial |
| **Honest Unsplit & Unknown-SKU Boundaries** *(zero fabricated ratios/rates)* | **Yes** | No | No | No |
| **Separate AIGC Multimedia Credit Ledger** *(Dreamina / Hailuo / WorkBuddy)* | **Yes** | No | No | No |
| **Built-in Zero-Dep Stdio MCP Server** | **Yes** | No | No | No |
| **Effective-Dated Schema 2 Live Price Feed** | **Daily** | No | Manual | No |

### Accounting Guarantees
- **No cache double-counting**: OpenAI Codex's `input_tokens` *includes* `cached_input_tokens`, whereas Anthropic/Antigravity/Hermes report cache reads as a separate disjoint bucket. Each adapter normalizes exact token buckets before summation.
- **No fabricated splits or guessed prices**: Pruned aggregate-only threads remain explicitly `unsplit`; models without verified first-party rates or expired promotional tiers remain `unpriced` instead of silently estimating `$0` or guessing.
- **Zero-PII public projection**: Raw prompts, user paths, machine hostnames, account IDs, and license signatures never leave their local sources and are stripped from all exported JSON/HTML reports.
- **Verified across platforms**: Automated regression suite covering live WAL writers, date-range filtering, monthly/daily burn-rate forecasting, partial/full log rotation, clock rollback, macOS/Windows/WSL2 discovery, and Schema 2 price validation.

---

## Built-in Stdio MCP Server

### Install the MCP plugin in Claude Code or Codex

You'll need Node.js 22.13+ and `npx` on your PATH. Pick one method per client. Skip the plugin if you already configured Radar manually in that client.

**Before enabling the plugin** — Your client lists tools on connect, which no longer starts the trial; only a real Pro tool call does. `check_daily_token_budget` stays free forever, so an agent can hold a daily budget without a licence. The other three tools (`get_ai_usage_summary`, `get_model_cost_breakdown`, `forecast_monthly_budget`) need a trial or a [Pro license](#community-mit-vs-pro-perpetual-buyout).

**Claude Code 2.1.275+** — Run this in a Claude Code session.

```text
/plugin install agent-usage-radar --marketplace augustfu-droid/agent-usage-radar
```

**Codex CLI** — If your CLI supports `codex plugin add`, run these commands in a terminal.

```sh
codex plugin marketplace add augustfu-droid/agent-usage-radar
codex plugin add agent-usage-radar@kestrel-radar
```

Both plugins run `npx -y agent-usage-radar@1.2.11 mcp`. The first run can download the package from npm. A tool call checks local usage logs, including accessible WSL distributions by default. Your client receives the results and may share them with its model provider. For a host-only check, ask your agent to run `get_ai_usage_summary` with `includeWsl` set to `false`.

### Manual MCP configuration

To configure Radar without a marketplace, add the following entry to your client's MCP settings. It provides `get_ai_usage_summary`, `get_model_cost_breakdown`, `check_daily_token_budget` and `forecast_monthly_budget`.

```json
{
  "mcpServers": {
    "agent-usage-radar": {
      "command": "npx",
      "args": ["-y", "agent-usage-radar@1.2.11", "mcp"]
    }
  }
}
```

---

## Community (MIT) vs. Pro Perpetual Buyout

The free tier is a product, not a refusal — you can confirm the tool reads your logs and answers a real question before paying anything.

- **Community — Free Forever (MIT)**, no account, no credit card, no telemetry:
  - `scan` — terminal usage summary across every local agent, IDE and AIGC studio.
  - `sync-prices` — update the local Schema 2 price catalog.
  - `json` — Zero-PII export of the **last 7 days**, so the numbers can leave the tool.
  - `mcp` — the server starts and serves `check_daily_token_budget` **permanently**, so an agent can hold its own daily budget before it overspends.
- **Pro — 14-Day Free Trial (auto-enabled on first real Pro use, no credit card)**: monthly & daily burn-rate overrun forecasting (`budget`), interactive loopback GUI (`ui`), offline HTML dashboard (`html`), `json` export with **no time limit**, the persistent SQLite rotation ledger, and the three Pro MCP tools (`get_ai_usage_summary`, `get_model_cost_breakdown`, `forecast_monthly_budget`). After 14 days it downgrades cleanly to Community with all data preserved.
- **Early-Bird Perpetual Buyout — `$14.90` one-time** *(reg. `$19`, 3 devices, Visa / Mastercard / Apple Pay / **Alipay** via Creem, Ed25519 online receipt + offline `AR1.*` support)*:
  - [**Product Overview & Live Benchmark**](https://kestreldevtools.site/radar.html)
  - [**Buy Pro Perpetual License ($14.90 · Creem)**](https://www.creem.io/product/prod_4WGfr9iaXR585zlZrOtHfk)
  - Activate in terminal: `npx agent-usage-radar activate <your-license-key>`

---

## Development & Tests

```bash
npm test
node bin/agent-radar.mjs scan
node bin/agent-radar.mjs status
```

<details>
<summary><strong>中文说明 / Chinese Documentation</strong></summary>

本地 AI 工具用量统计。使用 Node.js 22.13 起的原生模块（`node:sqlite`）读取 Windows、macOS、Linux 和 Windows 下 WSL 的用量来源，零 npm 外部依赖、100% 本地只读、零遥测。

### 常用命令

新环境第一次运行 `scan`、查看 `status` 或启动 MCP 服务，都可能开启同一个 14 天 Pro 试用期。客户端启用插件后可能立即启动服务。试用无需绑卡，结束后仍可免费使用 `scan` 和 `sync-prices`。详见[安装与数据范围](#install-the-mcp-plugin-in-claude-code-or-codex)。

```sh
npm test
npx agent-usage-radar scan
npx agent-usage-radar ui
npx agent-usage-radar html --out radar-report.html
npx agent-usage-radar json --out radar-report.json
npx agent-usage-radar sync-prices
npx agent-usage-radar mcp
```

- 在 macOS 上，双击 `Agent-Radar.command` 可直接启动本地仪表盘；Windows 上可双击 `Agent-Radar-UI.cmd`。
- 用 `scan --no-wsl` 仅扫描本机。WSL 默认读取每个可访问发行版的默认账户，WSL 中的 Hermes 使用发行版内的 Python 3 标准库执行只读 SQLite 查询。
- 历史累计、导出、仪表盘和 MCP 需要有效试用或 Pro 许可。`v1.0.1` 已内置 Kestrel DevTools 发行方 Ed25519 公钥，支持 Creem 在线回执与离线 `AR1.*` 签名许可激活（详见 https://kestreldevtools.site/radar.html ）。
- **严格口径与零虚估**：总 Token 区分未缓存输入、缓存读入、缓存写入、输出及未拆分项（推理 Token 单列）；已公布的接续费率按 UTC 日期切换（默认价格源 `https://kestreldevtools.site/api/model-prices.json` 提供 Schema 2 每日同步价表）；来源缺少有效官方单价或拆分时诚实留白；即梦 Dreamina 等 AIGC 积分按工具独立计量，不混入 LLM Token 金额。

</details>
