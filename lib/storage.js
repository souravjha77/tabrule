import { CHROME_GROUP_COLORS, sanitizeRegexFlags } from './matcher.js';

export const DEFAULT_SETTINGS = {
  autoGroup: true,
  autoGroupMode: 'rules', // 'rules' | 'rules_then_domain'
  scope: 'current', // 'current' | 'all'
  skipGrouped: false,
  ignoreInternal: true,
  autoUngroupLast: true,
  minTabsForDomain: 2,
};

export const SAMPLE_RULES = [
  {
    id: 'sample-github',
    name: 'GitHub',
    type: 'domain',
    pattern: 'github.com',
    exactDomain: false,
    target: 'url',
    flags: 'i',
    color: 'purple',
    collapsed: false,
    enabled: true,
  },
  {
    id: 'sample-google-workspace',
    name: 'Google Docs',
    type: 'regex',
    pattern: '^https?://(docs|sheets|slides|drive)\\.google\\.com/',
    exactDomain: false,
    target: 'url',
    flags: 'i',
    color: 'blue',
    collapsed: false,
    enabled: true,
  },
  {
    id: 'sample-localhost',
    name: 'Localhost',
    type: 'regex',
    pattern: '^https?://(localhost|127\\.0\\.0\\.1)(:\\d+)?/',
    exactDomain: false,
    target: 'url',
    flags: 'i',
    color: 'green',
    collapsed: false,
    enabled: true,
  },
  {
    id: 'sample-video',
    name: 'Video',
    type: 'domain',
    pattern: 'youtube.com, vimeo.com, twitch.tv',
    exactDomain: false,
    target: 'url',
    flags: 'i',
    color: 'red',
    collapsed: false,
    enabled: true,
  },
];

export function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rule-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function normalizeRule(raw) {
  const type = raw?.type === 'regex' ? 'regex' : 'domain';
  const color = CHROME_GROUP_COLORS.includes(raw?.color) ? raw.color : 'blue';
  const target = ['url', 'host', 'title', 'url_title'].includes(raw?.target)
    ? raw.target
    : 'url';

  return {
    id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId(),
    name: typeof raw?.name === 'string' ? raw.name.trim() : '',
    type,
    pattern: typeof raw?.pattern === 'string' ? raw.pattern.trim() : '',
    exactDomain: Boolean(raw?.exactDomain),
    target,
    flags: sanitizeRegexFlags(raw?.flags ?? 'i'),
    color,
    collapsed: Boolean(raw?.collapsed),
    enabled: raw?.enabled !== false,
  };
}

export function normalizeSettings(raw) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  merged.autoGroup = Boolean(merged.autoGroup);
  merged.autoGroupMode = merged.autoGroupMode === 'rules_then_domain' ? 'rules_then_domain' : 'rules';
  merged.scope = merged.scope === 'all' ? 'all' : 'current';
  merged.skipGrouped = Boolean(merged.skipGrouped);
  merged.ignoreInternal = merged.ignoreInternal !== false;
  merged.autoUngroupLast = merged.autoUngroupLast !== false;
  const minTabs = Number(merged.minTabsForDomain);
  merged.minTabsForDomain = Number.isFinite(minTabs) ? Math.min(20, Math.max(1, Math.round(minTabs))) : 2;
  return merged;
}

export async function loadState() {
  const data = await chrome.storage.local.get({
    rules: [],
    settings: DEFAULT_SETTINGS,
  });
  const rules = Array.isArray(data.rules) ? data.rules.map(normalizeRule) : [];
  const settings = normalizeSettings(data.settings);
  return { rules, settings };
}

export async function saveRules(rules) {
  const normalized = (Array.isArray(rules) ? rules : []).map(normalizeRule);
  await chrome.storage.local.set({ rules: normalized });
  return normalized;
}

export async function saveSettings(settings) {
  const normalized = normalizeSettings(settings);
  await chrome.storage.local.set({ settings: normalized });
  return normalized;
}
