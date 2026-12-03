/**
 * Secure, Zero-PII, CSP-safe installable theme pack loader for Agent Usage Radar.
 * Reads optional user-installed `*.json` theme packs from `~/.agent-radar/themes/`.
 * Never allows raw CSS injection or external URLs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getRadarHomeDir } from '../pricing/catalog.mjs';
import { sanitizeText } from '../utils/sanitize.mjs';

const MAX_THEME_FILES = 20;
const MAX_THEME_BYTES = 32 * 1024;
const ALLOWED_VARS = [
  '--bg', '--card', '--card2', '--border',
  '--cyan', '--green', '--amber', '--purple',
  '--text', '--muted', '--dim', '--radius',
];
const SAFE_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;
const SAFE_RADIUS_RE = /^\d{1,2}px$/;
const SAFE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const ALLOWED_FX = new Set(['none', 'scanlines', 'sparkles', 'sakura', 'grid', 'ink']);

export function getThemesDir() {
  return path.join(getRadarHomeDir(), 'themes');
}

export function validateThemePack(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.schema !== 'agent-radar-theme-v1') return null;
  if (typeof raw.id !== 'string' || !SAFE_ID_RE.test(raw.id)) return null;
  if (['auto', 'dark', 'light', 'cyberpunk', 'anime-sky', 'sakura-moe', 'guofeng-ink', 'tang-gold', 'versailles-rose', 'nordic-aurora', 'matcha-zen', 'vaporwave'].includes(raw.id)) return null;
  const name = sanitizeText(String(raw.name || '')).trim().slice(0, 40);
  if (!name) return null;
  const nameZh = sanitizeText(String(raw.nameZh || name)).trim().slice(0, 40);
  const colorScheme = raw.colorScheme === 'light' ? 'light' : 'dark';
  const fx = ALLOWED_FX.has(raw.fx) ? raw.fx : 'none';
  if (!raw.vars || typeof raw.vars !== 'object' || Array.isArray(raw.vars)) return null;

  const vars = {};
  for (const key of ALLOWED_VARS) {
    if (!Object.hasOwn(raw.vars, key)) continue;
    const val = String(raw.vars[key] ?? '').trim();
    if (key === '--radius') {
      if (!SAFE_RADIUS_RE.test(val)) return null;
    } else if (!SAFE_COLOR_RE.test(val)) {
      return null;
    }
    vars[key] = val;
  }
  if (!vars['--bg'] || !vars['--card'] || !vars['--text']) return null;
  return { schema: 'agent-radar-theme-v1', id: raw.id, name, nameZh, colorScheme, fx, vars };
}

export function loadLocalThemePacks(dir = getThemesDir()) {
  const packs = [];
  if (!dir || !fs.existsSync(dir)) return packs;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return packs;
  }
  const seen = new Set();
  for (const entry of entries) {
    if (packs.length >= MAX_THEME_FILES) break;
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const full = path.join(dir, entry.name);
    try {
      const stat = fs.statSync(full);
      if (stat.size <= 0 || stat.size > MAX_THEME_BYTES) continue;
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, ''));
      const valid = validateThemePack(parsed);
      if (valid && !seen.has(valid.id)) {
        seen.add(valid.id);
        packs.push(valid);
      }
    } catch {
      // Skip malformed user theme files safely
    }
  }
  return packs;
}
