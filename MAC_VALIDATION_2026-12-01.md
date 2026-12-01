# macOS 本机验收记录 · 2026-12-01

本轮验收以本地 `agent-usage-radar` 仓库为准。源码包交接已包含在仓库中，未用旧压缩包覆盖本地开发结果。

## 环境与运行方式

| 项目 | 结果 |
|---|---|
| 系统 | macOS 26.7.3，arm64 |
| 验收运行时 | Node.js 24.22.3 |
| 终端默认运行时 | Node.js 23.10.0，低于项目要求；本轮显式使用已安装的 Node.js 24 |
| Mac 启动器 | `./Agent-Radar.command` 成功选择 Node.js 24+ |
| 许可 | 当前账户有效试用；未替换或绕过账户许可 |
| 依赖 | 无 npm 依赖 |

复验命令（先选用 Node.js 24+）：

```sh
npm test
./Agent-Radar.command status
./Agent-Radar.command scan
node test/mac-cli-smoke.mjs
./Agent-Radar.command ui --no-open
```

本轮扫描和手动 UI 使用临时 `AGENT_RADAR_HOME`；CLI 冒烟脚本自己创建并清理临时报告目录，沿用正常账户的许可状态。原始会话数据库仅作只读扫描。

## 测试结果

| 检查 | 结果 |
|---|---|
| 基线回归 | 72 项：71 通过、1 跳过、0 失败 |
| 修复后回归 | 74 项：73 通过、1 跳过、0 失败 |
| 平台跳过 | 仅适用于 Windows/Linux 的 WSL Python 集成夹具；其他合成 WSL 用例仍执行 |
| 正常扫描 | 退出码 0，识别 24 个工具/生态来源 |
| JSON | 总量等于 Token 分项之和，且与工具、模型、供应商合计相符 |
| HTML | 导出成功，包含有效仪表盘数据 |
| 回环服务 | HTML 与 JSON 端点均返回 200 |
| MCP | 初始化成功，列举 `check_daily_token_budget`、`get_ai_usage_summary`、`get_model_cost_breakdown` |
| 浏览器 | 中文/English、USD/RMB、工具筛选正常；重新扫描后生成时间更新；未捕获浏览器控制台错误 |
| 刷新节流 | 一分钟内再次扫描显示等待提示，间隔满足后可成功扫描 |
| 隐私 | 终端、JSON、HTML 的自动隐私断言通过；未将真实日志、导出报告、数据库或许可文件纳入 Git |

MCP 本轮验证初始化和工具列表，未逐一验收三个工具的调用结果。浏览器测试通过直接打开本地回环地址完成；没有将 Finder 双击行为单独记为已验证。

## 本轮修复

Hermes 的会话总量超过模型明细时，旧实现只恢复 Token 正差，漏掉费用残差；没有 Token 正差的调用和推理用量也会被漏掉。新增两项合成回归先证实旧代码失败，再验证修复通过。

修复仅在会话总费用和所有明细费用均为有效非负数、且总费用不小于明细和时恢复已记录费用差。对应 Token 不重复计估值。未知、无效或矛盾费用保持未知，纯调用、推理或正费用增量独立保留。测试覆盖重复账本扫描以及上述异常边界。

## 来源覆盖与边界

本机识别到的 24 个来源包括 Codex、Hermes、Roo Code、Antigravity、Claude Code、QClaw、Cline、Dreamina、Cherry Studio/Chatbox、Trae、GitHub Copilot Chat、CodeBuddy Extension、通义灵码、Grokbot、SheetAgent、OpenCode、Ollama、Cursor、WorkBuddy/CodeBuddy、火山方舟、Roo Code Chinese、Kimi、豆包工作和 OpenClaw。工具被识别不代表存在可读取的 Token 计量；仅活动、配置或安装痕迹的来源按原口径显示。

Codex 扫描仍出现 `jsonl-line-limit` 和 `jsonl-size-limit` 告警。缺少 rollout 明细的索引累计量作为 `unsplitTokens` 单列并保持未计价，缺少事件日期的累计量不进入日统计。报表合计对得上不代表日志覆盖完整，也不等于账单核对完成。本轮没有修改 Codex 累计量口径。

Hermes 会话与模型明细的 Token 分项互相矛盾时仍保留原有不归属处理。Trae 的加密数据、只提供活动的桌面来源、Dreamina 缺失积分值等边界继续显示。

正式商业激活和线上价格目录发布不属于本轮验收。
