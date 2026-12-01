# Agent Usage Radar · Mac mini 交接

把 `agent-usage-radar-mac-mini.zip` 解压到 Mac mini 的本地工作目录，从压缩包里的 `agent-usage-radar` 目录开始。源码、测试和这份说明都在包里。Mac 版和 Windows 版共用 `bin/agent-radar.mjs` 入口及 Node.js 24 源码。

## 2026-12-01 本机复验

本轮以本地 Git 仓库为准。在 macOS 26.7.3 arm64、Node.js 24.22.3 上完成 74 项回归：73 通过、1 项 WSL Python 平台用例跳过、0 失败。真实账户试用有效，`test/mac-cli-smoke.mjs` 已通过扫描、JSON 合计与隐私校验、HTML 导出、回环仪表盘及 MCP 初始化和三个工具的列举。浏览器中已验证语言、币种、工具筛选和重新扫描。详细结果见 [本机验收记录](MAC_VALIDATION_2026-12-01.md)。

补充回归复现并修复了 Hermes 的费用与纯调用残差漏计：仅当会话与所有明细费用均有效且没有负差时恢复已记录费用，缺失和矛盾费用继续保留未知口径。该修复没有改变 Codex 的统计口径。

下面早先受限执行环境中的监听及许可初始化阻断已被本轮复验结果取代；正式付费激活和线上价格源发布仍未进行。

## 2026-12-01 早先交接给 Antigravity

已在 macOS 26.7.3 arm64 和 Node.js 24.22.3 上跑通社区扫描。Hermes 的四个 Token 分项、总量和会话数均与独立只读 SQL 对账一致。测试覆盖同一模型与供应商的多条计量、账本重复扫描和向下修正。豆包工作的 Mac SDK 日期、Antigravity IDE 的扩展目录、Cline 的 `execution_id` 都有合成回归用例。

早先受限执行环境禁止监听回环端口，并且程序无法初始化当前账户的许可状态。当时完成了社区扫描、许可拦截、离线 HTML 渲染和进程内仪表盘刷新；交互式浏览器、实际许可下的导出及 MCP 已在上方本轮复验中完成。部分 Codex 日志触及扫描上限，索引汇总列在 `unsplitTokens`。Cline 的 SQLite 若不能取得只读快照会显示来源告警。

1. 在仓库根目录用 Node.js 24+ 运行 `npm test`。Mac 跳过仅适用于 Windows/Linux 的 WSL Python 用例。
2. 运行 `./Agent-Radar.command status` 和 `./Agent-Radar.command scan`。
3. 账户已有有效试用或许可时，用 Node.js 24+ 运行 `node test/mac-cli-smoke.mjs`。脚本核对 JSON 各层合计、HTML、回环页和 MCP 的三个工具。它使用临时报告目录，沿用当前账户许可。
4. 双击 `Agent-Radar.command`，检查浏览器中显示的工具及重新扫描后的数据。手动重新扫描的最短间隔为一分钟。无有效许可时启动器显示社区扫描。
5. GitHub Actions 在 macOS、Linux 和 Windows 上运行回归，macOS 作业也执行上述 CLI 冒烟测试。项目无需 npm 依赖。

## 已写好的 macOS 支持

- 当前账户的 `~/Library/Application Support` 用于发现 VS Code、Code - Insiders、Cursor、Windsurf、Antigravity、WorkBuddy、CodeBuddy、Trae 及其已支持的目录变体。
- Codex、Hermes 和 Cline 沿用已支持的日志或数据库结构。仅发现 Cursor、Trae、WorkBuddy 或 CodeBuddy 的桌面目录时，程序记录应用存在及覆盖边界。Cherry Studio 和 Chatbox 沿用活动量口径。豆包工作识别家目录聊天位置和已在 Mac 核实的 `~/Library/Application Support/DoubaoWork/sdk_storage/log`。SDK 日志按日期显示活动，文件数量不计入会话、任务或 Token。
- 本地仪表盘沿用回环服务。macOS 浏览器启动使用系统 `open`。

代码位置为 `src/utils/wsl-discovery.mjs`、`src/adapters/workbuddy.mjs` 和 `src/adapters/doubao-trae-universal.mjs`。Windows 上通过 7 项合成 Mac 测试与全套 67 项测试。真机需要核实应用路径和读取权限、原生 SQLite/WAL 及浏览器启动。优先检查该机已安装的工具。

## 在 Mac mini 上运行

在解压后的项目根目录执行。也可直接运行 `./Agent-Radar.command scan`，让启动器选择本机可用的 Node.js 24+。运行时需要 Node.js 24 或更高版本。项目没有 npm 依赖。 [Node.js 官方下载](https://nodejs.org/en/download)

```sh
sw_vers -productVersion
uname -m
node --version
npm test

radar_check="$(mktemp -d -t agent-radar-mac)"
export AGENT_RADAR_HOME="$radar_check"
node bin/agent-radar.mjs scan
node bin/agent-radar.mjs status
```

`AGENT_RADAR_HOME` 将本次验收的历史账本、价格缓存和导出文件放到临时目录。试用状态按本机账户保存。若 `status` 显示 `active: true`，继续验收导出和仪表盘。

```sh
node bin/agent-radar.mjs json --out "$radar_check/report.json"
node bin/agent-radar.mjs html --out "$radar_check/report.html"
open "$radar_check/report.html"
node bin/agent-radar.mjs ui
```

检查仪表盘能在默认浏览器打开，刷新后能显示结果。用 Ctrl+C 停止服务。验证 MCP 的初始化和工具列表时，可在另一个终端运行下方命令，返回应包含三个工具。

```sh
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize"}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | node bin/agent-radar.mjs mcp
```

试用已到期时，正常完成社区扫描和合成测试，并在记录里标明真机导出、仪表盘及 MCP 的许可状态。Mac 上的 Node 测试会跳过仅供 Windows 和 Linux 使用的 WSL Python 集成夹具。付费激活和线上价格源发布单独待办。

## 真机验收重点

| 项目 | 检查 |
|---|---|
| 环境和进程 | 终端显示一台本机环境。完成扫描时退出码为 0。 |
| CLI 来源 | 若已安装 Codex、Claude Code、Hermes 或 Dreamina，先确认本机目录或数据库是否实际存在，再核对工具是否被识别。 |
| 桌面来源 | 优先核对 VS Code、Cursor、WorkBuddy、Trae 和豆包工作中已安装的应用。用已知候选目录、固定文件名、SQLite 表名、列名和计数确认布局。 |
| 用量口径 | 有 Token 分项才计入相应字段。加密、缺权限或只有安装痕迹的应用如实显示覆盖边界。积分仍按工具分列。 |
| 导出和隐私 | JSON 的拆分总量与工具、模型、供应商合计一致。检查终端、错误输出、HTML 和 JSON 中的真实用户名、路径、邮箱、密钥和聊天正文，返还时只给命中数。 |
| 兼容性 | 给每处 Mac 特有目录或字段补小型合成测试。保留原有 Windows、Linux 与 WSL 测试。 |

VS Code 的用户目录和 Electron 的 per-user 应用支持根都有公开约定。具体应用、版本和安装方式仍需用真机结构验证。 [VS Code 用户目录](https://code.visualstudio.com/docs/configure/settings#_settings-file-locations) · [Electron 应用目录](https://www.electronjs.org/docs/latest/api/app#appgetpathname)

## 给 Mac mini 编码代理的任务

> 从这份源码继续完成 macOS 真机验收。先跑 `npm test` 和正常的 `scan`，再根据本机许可状态验证 JSON、HTML、浏览器仪表盘和 MCP。对本机已安装但漏报的工具，先核实目录与可用计量字段，再在现有适配器上做最小修改并加合成回归。数据库使用只读查询，跨机器只共享工具名、库表字段名、汇总数字、固定告警和代码位置。完成后汇报 macOS 版本、架构、Node 版本、测试通过数、已识别工具、缺失来源的原因及隐私检查结果。此阶段完成本地程序，正式付费激活与发布留给发行协作。
