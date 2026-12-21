---
name: agent-usage-radar
description: Use Agent Usage Radar to summarize local AI tool usage, separate recorded costs from estimates, examine model costs, or check a UTC daily USD budget. Use for Radar requests or audits of existing local agent logs.
---

# Agent Usage Radar

Start from an existing report if it answers the question. Installing this skill adds instructions only. It does not configure MCP or run Radar.

For a setup check that leaves the trial untouched, verify Node.js 24+ with `node --version`, then show `npx agent-usage-radar@1.2.11 help`. Running that command can download the package. The bare CLI defaults to a scan, and `status` is not a trial-free check.

## Choose a data source

Before a new scan, make sure the user wants to read local AI tool logs. For a new setup, explain that the first scan, status check or MCP launch can start a single 14-day Pro trial. The terminal scan remains free. The CLI can store local usage history. Any aggregates provided to the assistant may reach its model provider. If the user only wants setup advice or has not agreed to the trial starting, explain the options and stop before running Radar.

- With the Radar MCP server already available, use `get_ai_usage_summary` for an overview or `get_model_cost_breakdown` for models. The latter accepts `limit` from 0 to 100. Set `includeWsl` to `false` for host-only use. Include accessible WSL environments only when in scope.
- For a dated report or a free terminal summary, use Node.js 24+ and `npx agent-usage-radar@1.2.11 scan --no-wsl`. The first invocation may download the package from npm. To restrict the scan, append `--from YYYY-MM-DD --to YYYY-MM-DD` with real, inclusive dates. Omit `--no-wsl` when the user wants WSL included. A date filter excludes undated records. The MCP overview accepts no date range.
- For today's UTC budget, call `check_daily_token_budget` with `dailyBudgetUsd` and `includeWsl`. Confirm the threshold if the user has not specified one. The tool defaults to USD 20. Preserve the returned date, coverage and `overBudget` value. A null verdict means insufficient coverage. A known total above the limit still proves an overrun even if some activity is unpriced. Never label a UTC day as the user's local calendar day without checking the boundary.

## Read the result

State the date range and environments covered. Separate recorded costs, estimates and unpriced activity. Keep unsplit tokens separate and avoid counting cached input twice. Report potential cache savings separately from amounts charged. No observed activity does not establish a zero bill.

MCP requires an active trial or Pro license. If unavailable, offer the free terminal summary or use an existing report. Keep raw logs, local paths, prompts and license keys out of the response. Use [the project guide](https://github.com/augustfu-droid/agent-usage-radar#install-the-mcp-plugin-in-claude-code-or-codex) for setup or licensing questions.
