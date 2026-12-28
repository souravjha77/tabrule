import {
  buildTabMatchContext,
  CHROME_GROUP_COLORS,
  COLOR_HEX,
  compileRule,
  getBaseDomain,
  matchCompiledRule,
} from './lib/matcher.js';
import { generateId, loadState, normalizeRule, saveRules, saveSettings } from './lib/storage.js';

const els = {
  tabSummary: document.getElementById('tabSummary'),
  autoGroupToggle: document.getElementById('autoGroupToggle'),
  openOptionsBtn: document.getElementById('openOptionsBtn'),
  toast: document.getElementById('toast'),
  // Quick group
  quickGroupForm: document.getElementById('quickGroupForm'),
  quickTypeBtns: Array.from(document.querySelectorAll('.seg-mini-btn')),
  quickMatchBadge: document.getElementById('quickMatchBadge'),
  quickGroupName: document.getElementById('quickGroupName'),
  quickPattern: document.getElementById('quickPattern'),
  useActiveSiteBtn: document.getElementById('useActiveSiteBtn'),
  quickError: document.getElementById('quickError'),
  quickColors: document.getElementById('quickColors'),
  quickGroupBtn: document.getElementById('quickGroupBtn'),
  quickOnceBtn: document.getElementById('quickOnceBtn'),
  // Actions
  applyRulesBtn: document.getElementById('applyRulesBtn'),
  groupByDomainBtn: document.getElementById('groupByDomainBtn'),
  rulesThenDomainBtn: document.getElementById('rulesThenDomainBtn'),
  ungroupAllBtn: document.getElementById('ungroupAllBtn'),
  // Rules list
  ruleCount: document.getElementById('ruleCount'),
  rulesList: document.getElementById('rulesList'),
  emptyRules: document.getElementById('emptyRules'),
  newRuleBtn: document.getElementById('newRuleBtn'),
  manageRulesFooter: document.getElementById('manageRulesFooter'),
};

let currentState = { rules: [], settings: {} };
let currentTabs = [];
let currentTabContexts = [];
let currentWindowId = null;
let activeBaseDomain = '';
let toastTimer = null;

let quickType = 'domain';
let quickColor = 'blue';
let quickPreviewTimer = null;

function showToast(text, isError = false) {
  if (toastTimer) clearTimeout(toastTimer);
  els.toast.textContent = text;
  els.toast.classList.toggle('error', isError);
  els.toast.classList.remove('hidden');
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 2600);
}

function openOptions(hash = '') {
  const url = chrome.runtime.getURL(`options.html${hash}`);
  chrome.tabs.create({ url });
}

async function sendAction(type, extra = {}) {
  return chrome.runtime.sendMessage({
    type,
    windowId: currentState.settings.scope === 'all' ? undefined : currentWindowId,
    ...extra,
  });
}

function renderQuickColors() {
  const fragment = document.createDocumentFragment();
  for (const color of CHROME_GROUP_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `q-swatch${color === quickColor ? ' selected' : ''}`;
    btn.style.backgroundColor = COLOR_HEX[color];
    btn.title = color.charAt(0).toUpperCase() + color.slice(1);
    btn.setAttribute('aria-label', color);
    btn.setAttribute('aria-checked', String(color === quickColor));
    btn.setAttribute('role', 'radio');
    btn.addEventListener('click', () => {
      quickColor = color;
      renderQuickColors();
    });
    fragment.append(btn);
  }
  els.quickColors.replaceChildren(fragment);
}

function setQuickType(type) {
  quickType = type === 'regex' ? 'regex' : 'domain';
  for (const btn of els.quickTypeBtns) {
    btn.classList.toggle('active', btn.dataset.qtype === quickType);
  }
  els.quickPattern.placeholder =
    quickType === 'regex' ? 'e.g. github\\.com/[^/]+/([^/]+)' : activeBaseDomain || 'github.com';
  updateQuickPreview();
}

function buildQuickRule() {
  return {
    name: els.quickGroupName.value.trim(),
    type: quickType,
    pattern: els.quickPattern.value.trim(),
    exactDomain: false,
    target: 'url',
    flags: 'i',
    color: quickColor,
    collapsed: false,
    enabled: true,
  };
}

function updateQuickPreview() {
  const draft = buildQuickRule();
  if (!draft.pattern) {
    els.quickError.classList.add('hidden');
    els.quickMatchBadge.textContent = '0';
    els.quickMatchBadge.classList.remove('has-matches');
    return;
  }

  const compiled = compileRule(draft);
  if (!compiled || compiled.error) {
    els.quickError.textContent = compiled?.error || 'Invalid pattern.';
    els.quickError.classList.remove('hidden');
    els.quickMatchBadge.textContent = '!';
    els.quickMatchBadge.classList.remove('has-matches');
    return;
  }

  els.quickError.classList.add('hidden');
  const ignoreInternal = currentState.settings.ignoreInternal !== false;
  let matches = 0;
  for (const ctx of currentTabContexts) {
    if (ctx.tab.pinned) continue;
    if (ignoreInternal && ctx.internal) continue;
    if (matchCompiledRule(ctx.tab, compiled, ctx)) matches += 1;
  }
  els.quickMatchBadge.textContent = String(matches);
  els.quickMatchBadge.classList.toggle('has-matches', matches > 0);
}

function scheduleQuickPreview() {
  if (quickPreviewTimer) clearTimeout(quickPreviewTimer);
  quickPreviewTimer = setTimeout(() => {
    quickPreviewTimer = null;
    updateQuickPreview();
  }, 40);
}

function renderSummary() {
  const total = currentTabs.length;
  const grouped = currentTabs.filter((t) => typeof t.groupId === 'number' && t.groupId !== -1).length;
  const ungrouped = total - grouped;
  els.tabSummary.textContent = `${total} tabs · ${grouped} grouped · ${ungrouped} free`;

  const activeCtx = currentTabContexts.find((c) => c.tab.active);
  if (activeCtx && !activeCtx.internal) {
    const domain = getBaseDomain(activeCtx.hostname);
    if (domain) {
      activeBaseDomain = domain;
      els.useActiveSiteBtn.classList.remove('hidden');
      els.useActiveSiteBtn.title = `Use ${domain}`;
      if (quickType === 'domain' && !els.quickPattern.value) {
        els.quickPattern.placeholder = domain;
      }
      return;
    }
  }
  activeBaseDomain = '';
  els.useActiveSiteBtn.classList.add('hidden');
}

function countRuleMatches(rule) {
  const compiled = compileRule(rule);
  if (!compiled || compiled.error) return 0;
  let count = 0;
  const ignoreInternal = currentState.settings.ignoreInternal !== false;
  for (const ctx of currentTabContexts) {
    if (ctx.tab.pinned) continue;
    if (ignoreInternal && ctx.internal) continue;
    if (matchCompiledRule(ctx.tab, compiled, ctx)) {
      count += 1;
    }
  }
  return count;
}

function renderRules() {
  const { rules } = currentState;
  els.ruleCount.textContent = String(rules.length);

  if (rules.length === 0) {
    els.rulesList.replaceChildren();
    els.emptyRules.classList.remove('hidden');
    return;
  }
  els.emptyRules.classList.add('hidden');

  const fragment = document.createDocumentFragment();
  for (const rule of rules) {
    const li = document.createElement('li');
    li.className = `rule-row${rule.enabled ? '' : ' disabled'}`;

    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.backgroundColor = COLOR_HEX[rule.color] || COLOR_HEX.blue;

    const meta = document.createElement('div');
    meta.className = 'rule-meta';

    const top = document.createElement('div');
    top.className = 'rule-top';

    const name = document.createElement('span');
    name.className = 'rule-name';
    name.textContent = rule.name || rule.pattern;

    const badge = document.createElement('span');
    badge.className = `type-badge ${rule.type}`;
    badge.textContent = rule.type === 'regex' ? 'REGEX' : 'DOMAIN';

    top.append(name, badge);

    const pattern = document.createElement('div');
    pattern.className = 'rule-pattern';
    pattern.textContent = rule.pattern;
    pattern.title = rule.pattern;

    meta.append(top, pattern);

    const matches = countRuleMatches(rule);
    const matchPill = document.createElement('span');
    matchPill.className = `match-count${matches > 0 ? ' has-matches' : ''}`;
    matchPill.textContent = String(matches);
    matchPill.title = `${matches} matching tab${matches === 1 ? '' : 's'} in current window`;

    const toggleLabel = document.createElement('label');
    toggleLabel.className = 'mini-toggle';
    toggleLabel.title = rule.enabled ? 'Disable rule' : 'Enable rule';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = rule.enabled;
    checkbox.addEventListener('change', async () => {
      const updated = currentState.rules.map((r) =>
        r.id === rule.id ? { ...r, enabled: checkbox.checked } : r
      );
      currentState.rules = await saveRules(updated);
      renderRules();
    });

    const slider = document.createElement('span');
    slider.className = 'mini-slider';
    toggleLabel.append(checkbox, slider);

    li.append(dot, meta, matchPill, toggleLabel);
    fragment.append(li);
  }
  els.rulesList.replaceChildren(fragment);
}

async function refreshTabsAndRender() {
  currentTabs = await chrome.tabs.query({ currentWindow: true });
  currentWindowId = currentTabs.length > 0 ? currentTabs[0].windowId : null;
  currentTabContexts = currentTabs.map(buildTabMatchContext);
  renderSummary();
  updateQuickPreview();
  renderRules();
}

async function runQuickGroup(alsoSave) {
  const draft = buildQuickRule();
  if (!draft.pattern && activeBaseDomain && quickType === 'domain') {
    draft.pattern = activeBaseDomain;
    els.quickPattern.value = activeBaseDomain;
  }

  const compiled = compileRule(draft);
  if (!draft.pattern || !compiled || compiled.error) {
    els.quickError.textContent = compiled?.error || 'Enter a domain or regex pattern.';
    els.quickError.classList.remove('hidden');
    els.quickPattern.focus();
    return;
  }
  els.quickError.classList.add('hidden');

  if (alsoSave) {
    const normalizedPattern = draft.pattern.toLowerCase();
    const existingIdx = currentState.rules.findIndex(
      (r) => r.type === draft.type && r.pattern.trim().toLowerCase() === normalizedPattern
    );
    if (existingIdx !== -1) {
      const updatedRules = currentState.rules.map((r, i) =>
        i === existingIdx ? normalizeRule({ ...r, ...draft, id: r.id, enabled: true }) : r
      );
      currentState.rules = await saveRules(updatedRules);
    } else {
      const newRule = normalizeRule({ ...draft, id: generateId() });
      currentState.rules = await saveRules([...currentState.rules, newRule]);
    }
    // Ensure auto-group is turned on so future new tabs go straight to this group
    if (!currentState.settings.autoGroup) {
      currentState.settings = await saveSettings({ ...currentState.settings, autoGroup: true });
      els.autoGroupToggle.checked = true;
    }
  }

  const res = await sendAction('GROUP_WITH_RULE', { rule: draft });
  if (!res?.ok) {
    showToast(res?.error || 'Could not group tabs.', true);
    return;
  }
  const label = res.groupName || draft.name || draft.pattern;
  if (res.groupedTabs > 0) {
    showToast(
      `${alsoSave ? 'Grouped & saved' : 'Grouped'} ${res.groupedTabs} tab${res.groupedTabs === 1 ? '' : 's'} as "${label}".`
    );
  } else {
    showToast(alsoSave ? `Rule "${label}" saved — new tabs will auto-group.` : 'No matching tabs to move.');
  }
  await refreshTabsAndRender();
}

async function init() {
  renderQuickColors();
  const [state, tabs] = await Promise.all([
    loadState(),
    chrome.tabs.query({ currentWindow: true }),
  ]);
  currentState = state;
  currentTabs = tabs;
  currentWindowId = tabs.length > 0 ? tabs[0].windowId : null;
  currentTabContexts = tabs.map(buildTabMatchContext);
  els.autoGroupToggle.checked = Boolean(currentState.settings.autoGroup);
  renderSummary();
  updateQuickPreview();
  renderRules();
}

// Event bindings
for (const btn of els.quickTypeBtns) {
  btn.addEventListener('click', () => setQuickType(btn.dataset.qtype));
}

els.quickPattern.addEventListener('input', scheduleQuickPreview);
els.quickGroupName.addEventListener('input', scheduleQuickPreview);

els.useActiveSiteBtn.addEventListener('click', () => {
  if (!activeBaseDomain) return;
  setQuickType('domain');
  els.quickPattern.value = activeBaseDomain;
  if (!els.quickGroupName.value.trim()) {
    const label = activeBaseDomain.split('.')[0];
    els.quickGroupName.value = label.charAt(0).toUpperCase() + label.slice(1);
  }
  updateQuickPreview();
  els.quickGroupName.focus();
  els.quickGroupName.select();
});

els.quickGroupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  runQuickGroup(true);
});

els.quickOnceBtn.addEventListener('click', () => runQuickGroup(false));

els.autoGroupToggle.addEventListener('change', async () => {
  const next = { ...currentState.settings, autoGroup: els.autoGroupToggle.checked };
  currentState.settings = await saveSettings(next);
  showToast(next.autoGroup ? 'Auto-grouping enabled' : 'Auto-grouping paused');
});

els.applyRulesBtn.addEventListener('click', async () => {
  if (currentState.rules.filter((r) => r.enabled).length === 0) {
    showToast('Add an enabled rule first.', true);
    return;
  }
  const res = await sendAction('APPLY_RULES');
  if (!res?.ok) {
    showToast(res?.error || 'Could not apply rules.', true);
    return;
  }
  showToast(
    res.groupedTabs > 0
      ? `Grouped ${res.groupedTabs} tab${res.groupedTabs === 1 ? '' : 's'} into ${res.groupsTouched} group${res.groupsTouched === 1 ? '' : 's'}.`
      : 'All matching tabs are already grouped.'
  );
  await refreshTabsAndRender();
});

els.groupByDomainBtn.addEventListener('click', async () => {
  const res = await sendAction('GROUP_BY_DOMAIN');
  if (!res?.ok) {
    showToast(res?.error || 'Could not group by domain.', true);
    return;
  }
  const min = currentState.settings.minTabsForDomain;
  showToast(
    res.groupedTabs > 0
      ? `Grouped ${res.groupedTabs} tab${res.groupedTabs === 1 ? '' : 's'} across ${res.groupsTouched} domain${res.groupsTouched === 1 ? '' : 's'}.`
      : `No domains had ${min}+ ungrouped tabs.`
  );
  await refreshTabsAndRender();
});

els.rulesThenDomainBtn.addEventListener('click', async () => {
  const res = await sendAction('APPLY_RULES_THEN_DOMAIN');
  if (!res?.ok) {
    showToast(res?.error || 'Could not group tabs.', true);
    return;
  }
  showToast(
    res.groupedTabs > 0
      ? `Grouped ${res.groupedTabs} tab${res.groupedTabs === 1 ? '' : 's'} (${res.groupsTouched} group${res.groupsTouched === 1 ? '' : 's'}).`
      : 'Everything is already neatly grouped.'
  );
  await refreshTabsAndRender();
});

els.ungroupAllBtn.addEventListener('click', async () => {
  const res = await sendAction('UNGROUP_ALL');
  if (!res?.ok) {
    showToast(res?.error || 'Could not ungroup tabs.', true);
    return;
  }
  showToast(
    res.ungroupedTabs > 0
      ? `Ungrouped ${res.ungroupedTabs} tab${res.ungroupedTabs === 1 ? '' : 's'}.`
      : 'No grouped tabs to ungroup.'
  );
  await refreshTabsAndRender();
});

els.openOptionsBtn.addEventListener('click', () => openOptions());
els.newRuleBtn.addEventListener('click', () => openOptions('#add'));
els.manageRulesFooter.addEventListener('click', () => openOptions());

init();
