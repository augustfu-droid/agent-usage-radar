/**
 * DoubaoWork (豆包工作), ByteDance Trae / Trae CN, MiniMax/Hailuo,
 * Cursor, AWS Kiro, GitHub Copilot, Tongyi Lingma, Gemini CLI, Grokbot,
 * SheetAgent, Continue.dev, Aider, OpenCode, Goose, Cherry Studio, Chatbox, Ollama.
 *
 * Reports exact metrics where logs expose unencrypted token/credit schemas,
 * and honest [Activity Only] presence/session counts where desktop apps use encrypted/opaque binary DBs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createToolAccumulator, toDayIso } from './_base.mjs';
import { withSafeSqlite, tableExists, boundedRows } from '../utils/sqlite-safe.mjs';

export function scanDoubaoWork(env) {
  const dwHomeChats = path.join(env.homeDir, 'DoubaoWork', 'chats');
  const isMac = env.platform === 'darwin';
  const sdkRoot = isMac ? env.appData : env.localAppData;
  const sdkParts = isMac ? ['DoubaoWork'] : ['DoubaoWork', 'User Data'];
  const dwSdkLogDir = sdkRoot && path.join(sdkRoot, ...sdkParts, 'sdk_storage', 'log');

  const acc = createToolAccumulator({
    toolId: 'doubao-work',
    toolName: '字节豆包工作 (DoubaoWork)',
    category: 'desktop_chat',
    envId: env.envId,
    precision: 'activity_only',
  });

  const hasHome = fs.existsSync(dwHomeChats);
  const hasLogs = dwSdkLogDir && fs.existsSync(dwSdkLogDir);
  if (!hasHome && !hasLogs) return acc.finalize();
  acc.markInstalled();

  if (hasHome) {
    try {
      const chatDirs = fs.readdirSync(dwHomeChats);
      for (const cd of chatDirs) {
        try {
          const st = fs.statSync(path.join(dwHomeChats, cd));
          acc.addUsage({ model: 'doubao-seed-2.1-pro', day: toDayIso(st.mtimeMs), sessions: 1 });
        } catch { acc.warn('source-unreadable'); }
      }
    } catch { acc.warn('source-unreadable'); }
  }

  if (hasLogs) {
    try {
      let totalBytes = 0;
      const logDays = new Set();
      let samanCount = 0;
      for (const entry of fs.readdirSync(dwSdkLogDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const f = entry.name;
        const m = isMac
          ? f.match(/^saman(?:_frontend)?_(\d{4})\.(\d{2})(\d{2})(?:\.\d+)?\.log$/)
          : f.match(/saman(?:_frontend)?_(\d{4})\.(\d{2})(\d{2})/);
        if (m) {
          samanCount += 1;
          logDays.add(`${m[1]}-${m[2]}-${m[3]}`);
        }
        if (!isMac) {
          try { totalBytes += fs.statSync(path.join(dwSdkLogDir, f)).size; } catch { acc.warn('source-unreadable'); }
        }
      }
      if (isMac) {
        acc.markInstalled(`${samanCount} SDK logs across ${logDays.size} active days; token, task and credit usage unavailable`);
      } else {
        for (const d of logDays) {
          acc.addUsage({ model: 'doubao-work-desktop', day: d, tasks: 1 });
        }
        acc.markInstalled(`${samanCount} SDK logs (${(totalBytes / 1048576).toFixed(0)} MB) across ${logDays.size} active days — local Electron log is binary/opaque`);
      }
    } catch { acc.warn('source-unreadable'); }
  }

  return acc.finalize();
}

export function scanTraeCn(env) {
  const traeHome = path.join(env.homeDir, '.trae-aicc');
  const traeCnHome = path.join(env.homeDir, '.trae-cn');
  const traeDataDir = env.appData ? path.join(env.appData, 'Trae CN', 'ModularData', 'ai-agent') : '';
  const hasDesktopDir = Boolean(env.appData && ['Trae', 'Trae CN']
    .some(name => fs.existsSync(path.join(env.appData, name))));

  const acc = createToolAccumulator({
    toolId: 'trae-cn',
    toolName: 'ByteDance Trae / Trae CN',
    category: 'ide',
    envId: env.envId,
    precision: 'activity_only',
  });

  if (!fs.existsSync(traeHome) && !fs.existsSync(traeCnHome) && !hasDesktopDir) {
    return acc.finalize();
  }
  acc.markInstalled();

  if (traeDataDir && fs.existsSync(path.join(traeDataDir, 'database.db'))) {
    try {
      const st = fs.statSync(path.join(traeDataDir, 'database.db'));
      acc.addUsage({ model: 'trae-ai-agent', day: toDayIso(st.mtimeMs), tasks: 1 });
      acc.markInstalled(`database.db ${(st.size / 1048576).toFixed(1)} MB (SQLCipher encrypted — session store active)`);
    } catch { acc.warn('source-unreadable'); }
  }

  return acc.finalize();
}

export function scanCursorAndIdeMatrix(env) {
  const results = [];

  // 1. Cursor
  const cursorDir = path.join(env.homeDir, '.cursor');
  const hasCursorDesktop = env.appData && fs.existsSync(path.join(env.appData, 'Cursor'));
  if (fs.existsSync(cursorDir) || hasCursorDesktop) {
    const acc = createToolAccumulator({
      toolId: 'cursor',
      toolName: 'Cursor AI IDE',
      category: 'ide',
      envId: env.envId,
      precision: 'activity_only',
    });
    acc.markInstalled();
    const dbPath = path.join(cursorDir, 'ai-tracking', 'ai-code-tracking.db');
    if (fs.existsSync(dbPath)) {
      withSafeSqlite(dbPath, (db) => {
        if (tableExists(db, 'ai_code_hashes')) {
          const rows = boundedRows(db.prepare('SELECT model, timestamp FROM ai_code_hashes'), { onWarning: acc.warn });
          for (const r of rows) {
            acc.addUsage({ model: r.model || 'cursor-composer', day: toDayIso(r.timestamp), calls: 1 });
          }
        }
        if (tableExists(db, 'conversation_summaries')) {
          const rows = boundedRows(db.prepare('SELECT model, updatedAt FROM conversation_summaries'), { onWarning: acc.warn });
          for (const r of rows) {
            acc.addUsage({ model: r.model || 'cursor-composer', day: toDayIso(r.updatedAt), sessions: 1 });
          }
        }
      }, { onWarning: acc.warn });
    }
    const projectsDir = path.join(cursorDir, 'projects');
    if (fs.existsSync(projectsDir)) {
      try {
        const projCount = fs.readdirSync(projectsDir).length;
        acc.markInstalled(`${projCount} Cursor workspace(s)`);
      } catch { acc.warn('source-unreadable'); }
    }
    results.push(acc.finalize());
  }

  // 2. Ecosystem Presence & Activity Detectors (GitHub Copilot, AWS Kiro, MiniMax, Lingma, Gemini CLI, Grokbot, SheetAgent, Continue, Aider, OpenCode, Goose, CherryStudio, Chatbox, Ollama)
  const ecosystemSpecs = [
    {
      toolId: 'minimax-hailuo',
      toolName: 'MiniMax M3 / H3 / 海螺 (Hailuo)',
      category: 'aigc_multimedia',
      paths: [path.join(env.homeDir, '.minimax'), path.join(env.homeDir, '.hailuo')],
      hint: 'MiniMax also tracked per-model across Hermes / Cline / Shengsuan in Model View',
    },
    {
      toolId: 'github-copilot',
      toolName: 'GitHub Copilot Chat',
      category: 'ide',
      globalStorageIds: ['github.copilot-chat', 'github.copilot'],
    },
    {
      toolId: 'tencent-coding-copilot',
      toolName: 'Tencent CodeBuddy Extension',
      category: 'ide',
      globalStorageIds: ['tencent-cloud.coding-copilot'],
    },
    {
      toolId: 'aws-kiro',
      toolName: 'Kiro IDE & Kiro-Cli',
      category: 'coding_agent',
      paths: [
        path.join(env.homeDir, '.kiro'),
        env.platform !== 'darwin' && env.localAppData ? path.join(env.localAppData, 'Kiro-Cli') : '',
      ],
    },
    {
      toolId: 'tongyi-lingma',
      toolName: '阿里通义灵码 (Tongyi Lingma)',
      category: 'ide',
      paths: [path.join(env.homeDir, '.lingma')],
    },
    {
      toolId: 'qoder',
      toolName: '阿里 Qoder (IDE & CLI)',
      category: 'ide',
      paths: [
        path.join(env.homeDir, '.qoder'),
        env.appData ? path.join(env.appData, 'Qoder') : '',
        env.platform !== 'darwin' && env.localAppData ? path.join(env.localAppData, 'Qoder') : '',
      ],
      hint: 'Subscription/credit-based; check /usage in Qoder CLI or Qoder web dashboard for exact cloud credits',
    },
    {
      toolId: 'windsurf',
      toolName: 'Windsurf IDE (Codeium)',
      category: 'ide',
      paths: [
        path.join(env.homeDir, '.codeium', 'windsurf'),
        env.appData ? path.join(env.appData, 'Windsurf') : '',
        env.platform !== 'darwin' && env.localAppData ? path.join(env.localAppData, 'Windsurf') : '',
      ],
      hint: 'Subscription/credit-based IDE; check Windsurf dashboard for cloud credits',
    },
    {
      toolId: 'zed-ai',
      toolName: 'Zed AI Editor',
      category: 'ide',
      paths: [
        path.join(env.homeDir, '.config', 'zed'),
        env.appData ? path.join(env.appData, 'Zed') : '',
      ],
      hint: 'Subscription/BYOK editor; check Zed billing or provider API dashboard for usage',
    },
    {
      toolId: 'aider',
      toolName: 'Aider CLI',
      category: 'cli',
      paths: [
        path.join(env.homeDir, '.aider'),
        path.join(env.homeDir, '.aider.conf.yml'),
        path.join(env.homeDir, '.aider.chat.history.md'),
      ],
      hint: 'CLI coding agent; check provider API dashboard or session history for exact spend',
    },
    {
      toolId: 'amp-code',
      toolName: 'Sourcegraph Amp',
      category: 'coding_agent',
      paths: [
        path.join(env.homeDir, '.config', 'amp'),
        path.join(env.homeDir, '.local', 'share', 'amp'),
        env.appData ? path.join(env.appData, 'amp') : '',
      ],
      hint: 'Cloud-metered coding agent; check ampcode.com settings for credit balance',
    },
    {
      toolId: 'augment-code',
      toolName: 'Augment Code',
      category: 'ide',
      paths: [path.join(env.homeDir, '.augment')],
      globalStorageIds: ['augment.vscode-augment'],
      hint: 'Subscription/message-based IDE agent; check Augment dashboard for quota',
    },
    {
      toolId: 'jetbrains-junie',
      toolName: 'JetBrains Junie',
      category: 'coding_agent',
      paths: [path.join(env.homeDir, '.junie')],
      hint: 'Subscription/quota-based coding agent; check JetBrains AI dashboard for cloud credits',
    },
    {
      toolId: 'baidu-comate',
      toolName: '百度文心快码 (Baidu Comate)',
      category: 'ide',
      paths: [path.join(env.homeDir, '.comate')],
      globalStorageIds: ['baidu.comate'],
      hint: 'Subscription/enterprise IDE assistant; check Comate console for cloud usage',
    },
    {
      toolId: 'marscode',
      toolName: '豆包 MarsCode',
      category: 'ide',
      paths: [
        path.join(env.homeDir, '.marscode'),
        env.appData ? path.join(env.appData, 'MarsCode') : '',
      ],
      globalStorageIds: ['marscode.marscode-extension'],
      hint: 'Cloud-metered IDE assistant; check MarsCode console for quota',
    },
    {
      toolId: 'lm-studio',
      toolName: 'LM Studio Local LLM',
      category: 'desktop_chat',
      paths: [
        path.join(env.homeDir, '.lmstudio'),
        path.join(env.homeDir, '.cache', 'lm-studio'),
      ],
      hint: 'Local LLM runner ($0 API cost); local hardware inference',
    },
    {
      toolId: 'gemini-cli',
      toolName: 'Google Gemini CLI',
      category: 'cli',
      paths: [path.join(env.homeDir, '.gemini', 'tmp')],
    },
    {
      toolId: 'grokbot',
      toolName: 'Grokbot Local Agent',
      category: 'coding_agent',
      paths: [path.join(env.homeDir, '.grokbot')],
    },
    {
      toolId: 'sheetagent',
      toolName: 'SheetAgent',
      category: 'desktop_chat',
      paths: [path.join(env.homeDir, '.sheetagent')],
    },
    {
      toolId: 'continue-dev',
      toolName: 'Continue.dev',
      category: 'ide',
      paths: [path.join(env.homeDir, '.continue')],
    },
    {
      toolId: 'opencode',
      toolName: 'OpenCode CLI',
      category: 'cli',
      paths: [path.join(env.homeDir, '.local', 'share', 'opencode')],
    },
    {
      toolId: 'goose',
      toolName: 'Block Goose Agent',
      category: 'cli',
      paths: [path.join(env.homeDir, '.local', 'share', 'goose'), path.join(env.homeDir, '.config', 'goose')],
    },
    {
      toolId: 'cherry-studio',
      toolName: 'Cherry Studio / Chatbox',
      category: 'desktop_chat',
      paths: [
        env.appData ? path.join(env.appData, 'CherryStudio') : '',
        env.appData ? path.join(env.appData, 'xyz.chatboxapp.app') : '',
      ],
    },
    {
      toolId: 'ollama',
      toolName: 'Ollama Local LLM',
      category: 'cli',
      paths: [path.join(env.homeDir, '.ollama', 'models')],
    },
  ];

  for (const spec of ecosystemSpecs) {
    const acc = createToolAccumulator({
      toolId: spec.toolId,
      toolName: spec.toolName,
      category: spec.category,
      envId: env.envId,
      precision: 'activity_only',
    });

    for (const p of spec.paths || []) {
      if (p && fs.existsSync(p)) {
        try {
          const st = fs.statSync(p);
          acc.addUsage({ model: spec.toolId, day: toDayIso(st.mtimeMs), tasks: 1 });
          if (spec.hint) acc.markInstalled(spec.hint);
        } catch { acc.warn('source-unreadable'); }
      }
    }

    for (const extId of spec.globalStorageIds || []) {
      for (const root of env.configRoots || []) {
        const ep = path.join(root, extId);
        if (fs.existsSync(ep)) {
          try {
            const st = fs.statSync(ep);
            acc.addUsage({ model: spec.toolId, day: toDayIso(st.mtimeMs), tasks: 1 });
          } catch { acc.warn('source-unreadable'); }
        }
      }
    }

    const fin = acc.finalize();
    if (fin.installed) results.push(fin);
  }

  return results;
}
