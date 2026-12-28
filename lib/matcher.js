export const CHROME_GROUP_COLORS = [
  'grey',
  'blue',
  'red',
  'yellow',
  'green',
  'pink',
  'purple',
  'cyan',
  'orange',
];

export const COLOR_HEX = {
  grey: '#5f6368',
  blue: '#1a73e8',
  red: '#d93025',
  yellow: '#f9ab00',
  green: '#188038',
  pink: '#d01884',
  purple: '#9334e6',
  cyan: '#007b83',
  orange: '#e8710a',
};

const CHROMATIC_COLORS = [
  'blue',
  'green',
  'purple',
  'orange',
  'cyan',
  'red',
  'pink',
  'yellow',
];

const MULTI_PART_TLDS = new Set([
  'co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'net.uk',
  'co.in', 'net.in', 'org.in', 'gov.in', 'ac.in',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp',
  'com.br', 'org.br', 'net.br',
  'com.mx', 'org.mx', 'net.mx',
  'co.nz', 'org.nz', 'net.nz',
  'co.za', 'org.za', 'net.za',
  'co.kr', 'or.kr', 'ne.kr',
  'com.cn', 'net.cn', 'org.cn',
  'com.tw', 'org.tw', 'net.tw',
  'com.hk', 'org.hk', 'net.hk',
  'com.sg', 'org.sg', 'net.sg',
  'co.id', 'or.id', 'web.id',
  'co.th', 'or.th', 'in.th',
  'com.tr', 'org.tr', 'net.tr',
  'com.ar', 'org.ar', 'net.ar',
]);

const INTERNAL_PROTOCOLS = new Set([
  'chrome:',
  'chrome-extension:',
  'chrome-search:',
  'chrome-untrusted:',
  'edge:',
  'brave:',
  'vivaldi:',
  'opera:',
  'about:',
  'devtools:',
  'view-source:',
  'moz-extension:',
]);

export function getTabUrl(tab) {
  return (tab && (tab.pendingUrl || tab.url)) || '';
}

const regexCache = new Map();
const REGEX_CACHE_MAX = 256;

export function isInternalUrl(url) {
  if (!url || typeof url !== 'string') return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  // Fast path before allocating a URL object
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return false;
  }
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx === -1) return true;
  return INTERNAL_PROTOCOLS.has(trimmed.slice(0, colonIdx + 1).toLowerCase());
}

export function extractHostname(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  // Fast path for standard http(s) URLs
  const schemeEnd = trimmed.startsWith('https://') ? 8 : trimmed.startsWith('http://') ? 7 : -1;
  if (schemeEnd !== -1) {
    let end = trimmed.length;
    for (let i = schemeEnd; i < trimmed.length; i += 1) {
      const code = trimmed.charCodeAt(i);
      // '/', '?', '#', ':'
      if (code === 47 || code === 63 || code === 35 || code === 58) {
        end = i;
        break;
      }
    }
    const host = trimmed.slice(schemeEnd, end).toLowerCase().replace(/\.$/, '');
    if (host && !host.includes('@')) return host;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return '';
  }
}

export function isIpAddress(hostname) {
  if (!hostname) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return true;
  if (hostname.includes(':')) return true;
  return false;
}

export function getBaseDomain(hostname) {
  const host = (hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return '';
  if (host === 'localhost' || isIpAddress(host)) return host;

  const stripped = host.startsWith('www.') ? host.slice(4) : host;
  const parts = stripped.split('.').filter(Boolean);
  if (parts.length <= 2) return stripped;

  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

export function normalizeDomainToken(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let value = raw.trim().toLowerCase();
  if (!value) return '';

  // Strip leading protocol if user pasted a full URL
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    const host = extractHostname(value);
    value = host || value;
  } else {
    // Strip path/query/hash/port when entered without scheme
    value = value.split(/[/?#]/)[0];
    if (value.includes(':') && !value.startsWith('[')) {
      value = value.split(':')[0];
    }
  }

  // Strip leading wildcard prefix like "*.example.com"
  while (value.startsWith('*.')) {
    value = value.slice(2);
  }
  value = value.replace(/^\.+|\.+$/g, '');
  return value;
}

export function parseDomainPatterns(pattern) {
  if (!pattern || typeof pattern !== 'string') return [];
  return pattern
    .split(/[\n,]+/)
    .map(normalizeDomainToken)
    .filter(Boolean);
}

export function sanitizeRegexFlags(flags) {
  const input = new Set(String(flags || ''));
  return ['i', 'm', 's', 'u'].filter((ch) => input.has(ch)).join('');
}

export function compileRegex(pattern, flags = 'i') {
  if (!pattern || typeof pattern !== 'string') {
    return { regex: null, error: 'Pattern cannot be empty.' };
  }
  const safeFlags = sanitizeRegexFlags(flags);
  const cacheKey = `${safeFlags}\0${pattern}`;
  const cached = regexCache.get(cacheKey);
  if (cached) return cached;

  let result;
  try {
    result = { regex: new RegExp(pattern, safeFlags), error: null };
  } catch (err) {
    result = { regex: null, error: err?.message || 'Invalid regular expression.' };
  }

  if (regexCache.size >= REGEX_CACHE_MAX) {
    const oldestKey = regexCache.keys().next().value;
    regexCache.delete(oldestKey);
  }
  regexCache.set(cacheKey, result);
  return result;
}

/**
 * Precompiles a list of rules once so matching many tabs avoids repeatedly
 * parsing domain lists or compiling RegExp objects.
 */
export function compileRule(rule) {
  if (!rule || typeof rule !== 'object') return null;
  const color = CHROME_GROUP_COLORS.includes(rule.color) ? rule.color : 'blue';
  const collapsed = Boolean(rule.collapsed);
  const name = typeof rule.name === 'string' ? rule.name.trim() : '';

  if (rule.type === 'regex') {
    const { regex, error } = compileRegex(rule.pattern, rule.flags ?? 'i');
    return {
      rule,
      type: 'regex',
      enabled: Boolean(rule.enabled),
      name,
      color,
      collapsed,
      target: rule.target || 'url',
      regex,
      error,
    };
  }

  const domains = parseDomainPatterns(rule.pattern);
  const exact = Boolean(rule.exactDomain);
  return {
    rule,
    type: 'domain',
    enabled: Boolean(rule.enabled),
    name,
    color,
    collapsed,
    domains,
    exact,
    domainSet: exact ? new Set(domains) : null,
    error: domains.length === 0 ? 'Enter at least one valid domain.' : null,
  };
}

export function compileRules(rules, includeDisabled = false) {
  if (!Array.isArray(rules)) return [];
  const compiled = [];
  for (const rule of rules) {
    if (!includeDisabled && (!rule || !rule.enabled)) continue;
    const entry = compileRule(rule);
    if (entry && !entry.error) compiled.push(entry);
  }
  return compiled;
}

export function matchCompiledRule(tab, compiled, precomputed = null) {
  if (!compiled || !tab) return null;
  const url = precomputed ? precomputed.url : getTabUrl(tab);
  if (!url) return null;

  if (compiled.type === 'regex') {
    if (!compiled.regex) return null;
    let haystack;
    if (precomputed) {
      switch (compiled.target) {
        case 'host':
          haystack = precomputed.hostname;
          break;
        case 'title':
          haystack = precomputed.title;
          break;
        case 'url_title':
          haystack = `${precomputed.url}\n${precomputed.title}`;
          break;
        case 'url':
        default:
          haystack = precomputed.url;
          break;
      }
    } else {
      haystack = getRegexTargetString(tab, compiled.target);
    }
    if (!haystack) return null;
    const match = compiled.regex.exec(haystack);
    if (!match) return null;

    const hostname = precomputed ? precomputed.hostname : extractHostname(url);
    const resolvedName =
      applyTemplate(compiled.name, match) ||
      compiled.name ||
      getBaseDomain(hostname) ||
      'Matched';

    return {
      rule: compiled.rule,
      groupName: resolvedName,
      color: compiled.color,
      collapsed: compiled.collapsed,
      matchText: match[0],
    };
  }

  const hostname = precomputed ? precomputed.hostname : extractHostname(url);
  if (!hostname) return null;

  if (compiled.exact) {
    if (compiled.domainSet.has(hostname)) {
      return {
        rule: compiled.rule,
        groupName: compiled.name || hostname,
        color: compiled.color,
        collapsed: compiled.collapsed,
        matchText: hostname,
      };
    }
    return null;
  }

  for (const domain of compiled.domains) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) {
      return {
        rule: compiled.rule,
        groupName: compiled.name || domain,
        color: compiled.color,
        collapsed: compiled.collapsed,
        matchText: domain,
      };
    }
  }
  return null;
}

export function buildTabMatchContext(tab) {
  const url = getTabUrl(tab);
  const internal = isInternalUrl(url);
  const hostname = internal ? '' : extractHostname(url);
  return {
    tab,
    url,
    title: (tab && tab.title) || '',
    hostname,
    internal,
  };
}

export function applyTemplate(template, match) {
  if (!template || typeof template !== 'string') return '';
  if (!match) return template.trim();

  let output = template.replace(/\$<([a-zA-Z0-9_]+)>/g, (_, groupName) => {
    const val = match.groups && match.groups[groupName];
    return typeof val === 'string' ? val : '';
  });

  output = output.replace(/\$(\d+)/g, (_, idxStr) => {
    const idx = Number(idxStr);
    return idx < match.length && typeof match[idx] === 'string' ? match[idx] : '';
  });

  return output.replace(/\s+/g, ' ').trim();
}

export function getRegexTargetString(tab, target = 'url') {
  const url = getTabUrl(tab);
  const title = (tab && tab.title) || '';
  switch (target) {
    case 'host':
      return extractHostname(url);
    case 'title':
      return title;
    case 'url_title':
      return `${url}\n${title}`;
    case 'url':
    default:
      return url;
  }
}

export function colorForDomain(domain) {
  const str = (domain || '').toLowerCase();
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return CHROMATIC_COLORS[Math.abs(hash) % CHROMATIC_COLORS.length];
}

export function validateRule(rule) {
  if (!rule || typeof rule !== 'object') {
    return { valid: false, error: 'Invalid rule object.' };
  }
  if (!rule.pattern || !String(rule.pattern).trim()) {
    return { valid: false, error: 'Pattern is required.' };
  }
  if (rule.type === 'regex') {
    const { error } = compileRegex(rule.pattern, rule.flags ?? 'i');
    if (error) return { valid: false, error };
    return { valid: true, error: null };
  }
  const domains = parseDomainPatterns(rule.pattern);
  if (domains.length === 0) {
    return { valid: false, error: 'Enter at least one valid domain.' };
  }
  return { valid: true, error: null };
}

export function matchRule(tab, rule) {
  if (!rule || !rule.enabled || !tab) return null;
  const compiled = compileRule(rule);
  if (!compiled || compiled.error) return null;
  return matchCompiledRule(tab, compiled);
}

export function findMatchingRule(tab, rulesOrCompiled, ignoreInternal = true, precomputed = null) {
  const url = precomputed ? precomputed.url : getTabUrl(tab);
  if (!url) return null;
  if (ignoreInternal && (precomputed ? precomputed.internal : isInternalUrl(url))) return null;
  if (!Array.isArray(rulesOrCompiled) || rulesOrCompiled.length === 0) return null;

  const isPrecompiled = rulesOrCompiled[0] && 'rule' in rulesOrCompiled[0];
  const compiledList = isPrecompiled ? rulesOrCompiled : compileRules(rulesOrCompiled);

  for (const compiled of compiledList) {
    if (!compiled.enabled) continue;
    const result = matchCompiledRule(tab, compiled, precomputed);
    if (result) return result;
  }
  return null;
}

/**
 * Given a list of tabs (within one window) and settings/rules, computes
 * grouping buckets: [{ key, groupName, color, collapsed, tabIds, source }].
 *
 * mode:
 * - 'rules': only group tabs matching enabled rules
 * - 'domain': group all eligible tabs by base domain (respecting minTabsForDomain)
 * - 'rules_then_domain': apply custom rules first, then group remaining tabs by domain
 */
export function planWindowGrouping(tabs, rulesOrCompiled, settings = {}, mode = 'rules') {
  const {
    skipGrouped = false,
    ignoreInternal = true,
    minTabsForDomain = 2,
  } = settings;

  const eligibleContexts = [];
  for (const tab of tabs || []) {
    if (!tab || typeof tab.id !== 'number' || tab.pinned) continue;
    if (skipGrouped && typeof tab.groupId === 'number' && tab.groupId !== -1) {
      continue;
    }
    const ctx = buildTabMatchContext(tab);
    if (!ctx.url) continue;
    if (ignoreInternal && ctx.internal) continue;
    eligibleContexts.push(ctx);
  }

  const buckets = new Map();
  const unmatched = [];

  const addToBucket = (key, groupName, color, collapsed, tabId, source) => {
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        groupName,
        color,
        collapsed: Boolean(collapsed),
        tabIds: [],
        source,
      };
      buckets.set(key, bucket);
    }
    bucket.tabIds.push(tabId);
  };

  if (mode === 'rules' || mode === 'rules_then_domain') {
    const isPrecompiled =
      Array.isArray(rulesOrCompiled) &&
      rulesOrCompiled.length > 0 &&
      'rule' in rulesOrCompiled[0];
    const compiledList = isPrecompiled ? rulesOrCompiled : compileRules(rulesOrCompiled);

    for (const ctx of eligibleContexts) {
      const hit = findMatchingRule(ctx.tab, compiledList, ignoreInternal, ctx);
      if (hit) {
        const key = `rule::${hit.groupName.toLowerCase()}`;
        addToBucket(key, hit.groupName, hit.color, hit.collapsed, ctx.tab.id, 'rule');
      } else {
        unmatched.push(ctx);
      }
    }
  } else {
    unmatched.push(...eligibleContexts);
  }

  if (mode === 'domain' || mode === 'rules_then_domain') {
    const byDomain = new Map();
    for (const ctx of unmatched) {
      const base = getBaseDomain(ctx.hostname);
      if (!base) continue;
      let ids = byDomain.get(base);
      if (!ids) {
        ids = [];
        byDomain.set(base, ids);
      }
      ids.push(ctx.tab.id);
    }

    const threshold = Math.max(1, Number(minTabsForDomain) || 2);
    for (const [domain, tabIds] of byDomain.entries()) {
      if (tabIds.length < threshold) continue;
      const key = `domain::${domain.toLowerCase()}`;
      const color = colorForDomain(domain);
      for (const tabId of tabIds) {
        addToBucket(key, domain, color, false, tabId, 'domain');
      }
    }
  }

  return Array.from(buckets.values());
}
