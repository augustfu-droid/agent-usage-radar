# Agent Usage Radar

本地 AI 工具用量统计。使用 Node.js 24 原生模块读取 Windows、本机 Linux/macOS 和 Windows 下 WSL 的用量来源，无需安装 npm 依赖。支持的工具按本机探测结果显示。

## 运行

```sh
npm test
node bin/agent-radar.mjs scan
node bin/agent-radar.mjs status
node bin/agent-radar.mjs json --out radar-report.json
node bin/agent-radar.mjs html --out radar-report.html
node bin/agent-radar.mjs ui --no-open
node bin/agent-radar.mjs mcp
```

在 Mac 上，双击 `Agent-Radar.command` 可启动本地仪表盘。试用或许可不可用时，启动器会改为显示社区扫描。终端也可执行 `./Agent-Radar.command scan`。启动器会检查 Node.js 版本，支持当前 PATH、Homebrew 和本机已安装的 Codex 配套运行时。

用 `scan --no-wsl` 仅扫描本机。WSL 默认读取每个可访问发行版的默认账户。WSL 中的 Hermes 使用发行版内的 Python 3 标准库执行只读 SQLite 查询。缺少该运行时会显示来源告警。仪表盘绑定本机回环地址。离线 HTML 可直接打开，导出 JSON 可用于本地分析。

`scan` 和 `sync-prices` 在社区模式可用。历史累计、导出、仪表盘和 MCP 需要有效试用或签名许可。试用按本机用户状态计算，到期后仍可运行 `scan`。`v1.0.1` 已内置 Kestrel DevTools 发行方 Ed25519 公钥并支持 Creem 在线回执与离线 `AR1.*` 签名许可激活（详见 https://kestreldevtools.site/radar.html ）。

## 用量和金额

- 总 Token 包含未缓存输入、缓存读入、缓存写入、输出，以及来源只提供总数时的未拆分 Token。推理 Token 单列。缓存命中率按拆分输入的缓存读入占比计算。
- 金额分别显示来源日志记录值、价格目录估值及未计价用量。价格目录使用带日期的公开参考费率和兑换假设。历史按本次加载的目录和扫描日期估值。已公布的接续费率按 UTC 日期切换。到期后缺少适用费率的用量仍单列。来源缺少有效价格、用量拆分或货币单位时，相关用量留在未计价项。
- Dreamina 显示日志可辨认的积分，缺值单独计数。WorkBuddy 在积分单位可确认前只显示活动。不同工具的积分分列。应用安装或任务活动与用量统计分开显示。
- 日金额由已发生日期的分模型用量计算。MCP 使用 UTC 日期。存在来源、日期或价格缺口时，预算结果会保留未知状态。
- 试用及 Pro 的历史账本按可识别来源保留已观测用量。没有稳定身份的来源仅计入当前扫描。旧版差额或 MAX 账本留作历史记录，未验证余额排除在新统计外。

日常扫描使用本地价格目录。需要更新时运行 `npx agent-usage-radar sync-prices`（或 `node bin/agent-radar.mjs sync-prices [HTTPS-URL]`）。远程默认服务 `https://kestreldevtools.site/api/model-prices.json` 提供经过版本、单位、价格依据和数值校验的 schema 2 价表；同步失败时继续使用有效的本地目录。相同修订号应提供相同内容，修改内容时递增修订号。

报表公开结构仅保留用量数字、公共模型标识和固定提示。原始会话内容、路径、账户标识和许可签名留在各自的本地来源。
