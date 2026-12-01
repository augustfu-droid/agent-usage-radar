/**
 * Cross-Platform + WSL Environment Root Resolver.
 * Discovers the local host user's roots and default/explicit WSL accounts.
 * Note: Windows UNC root `\\wsl.localhost` itself returns false for fs.existsSync,
 * so distributions are enumerated via `wsl.exe -l -q`.
 */
import fs from 'node:fs';
import { anonymousKey } from '../adapters/_base.mjs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function getWslDistroNames(onWarning = () => {}) {
  const distros = new Set();
  try {
    const buf = execFileSync('wsl.exe', ['-l', '-q'], { timeout: 5000, windowsHide: true, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'ignore'] });
    // wsl.exe prints UTF-16LE on Windows
    const decoded = buf.includes(0) ? buf.toString('utf16le') : buf.toString('utf8');
    for (const line of decoded.split(/\r?\n/)) {
      const clean = line.replace(/\0/g, '').trim();
      if (clean && !/^docker-desktop/i.test(clean)) {
        distros.add(clean);
      }
    }
  } catch {
    onWarning('wsl-distro-discovery-unavailable');
  }
  return [...distros];
}

export function discoverEnvironments(options = {}) {
  // Platform selects the layout; native path joins also allow isolated fixtures
  // for another platform without accessing that platform's actual user folders.
  const platform = options.platform ?? process.platform;
  const home = options.homeDir || os.homedir();
  const appData = options.appData ?? (platform === 'win32' ? process.env.APPDATA || ''
    : platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : '');
  const localAppData = options.localAppData ?? (platform === 'win32' ? process.env.LOCALAPPDATA || '' : '');
  const envs = [
    {
      envId: `host:${anonymousKey(platform === 'win32' ? path.resolve(home).toLowerCase() : path.resolve(home)).slice(0, 24)}`,
      label: `Host (${platform})`,
      platform,
      isWsl: false,
      homeDir: home,
      appData,
      localAppData,
      configRoots: getHostConfigRoots(home, appData, localAppData, platform),
    },
  ];

  if (options.includeWsl !== false && platform === 'win32') {
    const wslHomes = discoverWslHomes(options);
    for (const w of wslHomes) {
      envs.push({
        envId: w.envId,
        label: 'WSL',
        platform: 'linux',
        isWsl: true,
        distro: w.distro,
        homeDir: w.homeDir,
        linuxHome: w.linuxHome,
        wslUser: w.wslUser,
        appData: '',
        localAppData: '',
        configRoots: [
          path.join(w.homeDir, '.config'),
          path.join(w.homeDir, '.local', 'share'),
        ],
      });
    }
  }

  return envs;
}

function getHostConfigRoots(home, appData, localAppData, platform) {
  const roots = [];
  if (platform === 'win32' || platform === 'darwin') {
    if (appData) {
      roots.push(
        path.join(appData, 'Code', 'User', 'globalStorage'),
        path.join(appData, 'Code - Insiders', 'User', 'globalStorage'),
        path.join(appData, 'Cursor', 'User', 'globalStorage'),
        path.join(appData, 'Windsurf', 'User', 'globalStorage'),
        path.join(appData, 'WorkBuddy', 'User', 'globalStorage'),
        path.join(appData, 'CodeBuddy CN', 'User', 'globalStorage'),
        path.join(appData, 'CodeBuddy', 'User', 'globalStorage'),
        path.join(appData, 'Antigravity', 'User', 'globalStorage'),
        ...(platform === 'darwin' ? [path.join(appData, 'Antigravity IDE', 'User', 'globalStorage')] : []),
        path.join(appData, 'Trae CN', 'User', 'globalStorage'),
        path.join(appData, 'Trae', 'User', 'globalStorage'),
        path.join(appData, 'CherryStudio'),
        path.join(appData, 'xyz.chatboxapp.app'),
      );
    }
    if (platform === 'win32' && localAppData) {
      roots.push(path.join(localAppData, 'DoubaoWork'));
    }
  } else {
    roots.push(
      path.join(home, '.config', 'Code', 'User', 'globalStorage'),
      path.join(home, '.config', 'Cursor', 'User', 'globalStorage'),
      path.join(home, '.config', 'Windsurf', 'User', 'globalStorage'),
      path.join(home, '.local', 'share'),
      path.join(home, '.config', 'CherryStudio'),
    );
  }
  return [...new Set(roots)];
}

function defaultWslUser(distro) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // Starting a stopped distribution routinely takes longer than a warm whoami.
      const out = execFileSync('wsl.exe', ['-d', distro, '--exec', 'whoami'], { timeout: 12000, maxBuffer: 8192, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      return out.toString('utf8').replace(/\0/g, '').trim();
    } catch (err) { if (err.code !== 'ETIMEDOUT') break; }
  }
  return '';
}

export function discoverWslHomes(options = {}) {
  const results = [];
  const onWarning = options.onWarning || (() => {});
  const distros = (options.listDistros || getWslDistroNames)(onWarning);
  for (const distro of distros) {
    // Explicit per-distro accounts replace the default. Never enumerate other users' homes.
    const selected = options.wslUsers?.[distro];
    const users = selected ? (Array.isArray(selected) ? selected : [selected]) : [(options.defaultUser || defaultWslUser)(distro)];
    for (const user of new Set(users)) {
      if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(user || '')) { onWarning('wsl-default-user-unavailable'); continue; }
      let linuxHome = '';
      try {
        if (options.resolveHome) linuxHome = options.resolveHome(distro, user);
        else {
          const passwd = execFileSync('wsl.exe', ['-d', distro, '--exec', 'getent', 'passwd', user], { timeout: 8000, maxBuffer: 8192, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
          linuxHome = passwd.trim().split(':')[5] || '';
        }
      } catch { onWarning('wsl-home-unavailable'); continue; }
      if (!linuxHome.startsWith('/') || linuxHome.split('/').includes('..')) { onWarning('wsl-home-unavailable'); continue; }
      let homeDir = '';
      for (const prefix of ['\\\\wsl.localhost', '\\\\wsl$']) {
        const candidate = `${prefix}\\${distro}${linuxHome.replaceAll('/', '\\')}`;
        if ((options.exists || fs.existsSync)(candidate)) { homeDir = candidate; break; }
      }
      if (!homeDir) { onWarning('wsl-home-unavailable'); continue; }
      results.push({ distro, homeDir, linuxHome, wslUser: user, envId: `wsl:${anonymousKey(distro.toLowerCase(), user).slice(0, 24)}` });
    }
  }
  return results;
}
