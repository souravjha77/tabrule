import {
  buildTabMatchContext,
  CHROME_GROUP_COLORS,
  COLOR_HEX,
  compileRule,
  matchCompiledRule,
  normalizeDomainToken,
  validateRule,
} from './lib/matcher.js';
import {
  generateId,
  loadState,
  normalizeRule,
  SAMPLE_RULES,
  saveRules,
  saveSettings,
} from './lib/storage.js';

const els = {
  banner: document.getElementById('banner'),
  applyAllBtn: document.getElementById('applyAllBtn'),
  groupDomainBtn: document.getElementById('groupDomainBtn'),
  exportBtn: document.getElementById('exportBtn'),
  importBtn: document.getElementById('importBtn'),
  importFileInput: document.getElementById('importFileInput'),
  ruleCountBadge: document.getElementById('ruleCountBadge'),
  newRuleBtn: document.getElementById('newRuleBtn'),
  searchInput: document.getElementById('searchInput'),
  ruleList: document.getElementById('ruleList'),
  emptyState: document.getElementById('emptyState'),
  loadSamplesBtn: document.getElementById('loadSamplesBtn'),
  emptyCreateBtn: document.getElementById('emptyCreateBtn'),
  // Settings
  settingAutoGroup: document.getElementById('settingAutoGroup'),
  settingAutoMode: document.getElementById('settingAutoMode'),
  settingScope: document.getElementById('settingScope'),
  settingMinTabs: document.getElementById('settingMinTabs'),
  settingSkipGrouped: document.getElementById('settingSkipGrouped'),
  settingIgnoreInternal: document.getElementById('settingIgnoreInternal'),
  settingAutoUngroupLast: document.getElementById('settingAutoUngroupLast'),
  // Editor
  editorTitle: document.getElementById('editorTitle'),
  cancelEditBtn: document.getElementById('cancelEditBtn'),
  ruleForm: document.getElementById('ruleForm'),
  segButtons: Array.from(document.querySelectorAll('.seg-btn')),
  ruleName: document.getElementById('ruleName'),
  nameHint: document.getElementById('nameHint'),
  patternLabel: document.getElementById('patternLabel'),
  rulePattern: document.getElementById('rulePattern'),
  patternHelp: document.getElementById('patternHelp'),
  validationError: document.getElementById('validationError'),
  domainOptions: document.getElementById('domainOptions'),
  exactDomain: document.getElementById('exactDomain'),
  regexOptions: document.getElementById('regexOptions'),
  regexTarget: document.getElementById('regexTarget'),
  flagCheckboxes: Array.from(document.querySelectorAll('[data-flag]')),
  colorPicker: document.getElementById('colorPicker'),
  ruleCollapsed: document.getElementById('ruleCollapsed'),
  ruleEnabled: document.getElementById('ruleEnabled'),
  saveRuleBtn: document.getElementById('saveRuleBtn'),
  resetFormBtn: document.getElementById('resetFormBtn'),
  // Preview
  previewCount: document.getElementById('previewCount'),
  refreshTabsBtn: document.getElementById('refreshTabsBtn'),
  previewEmpty: document.getElementById('previewEmpty'),
  previewList: document.getElementById('previewList'),
};

let rules = [];
let settings = {};
let openTabs = [];
let openTabContexts = [];
let editingRuleId = null;
let draftType = 'domain';
let draftColor = 'blue';
let bannerTimer = null;
let previewTimer = null;
const MAX_PREVIEW_ITEMS = 60;

function showBanner(text, isError = false) {
  if (bannerTimer) clearTimeout(bannerTimer);
  els.banner.textContent = text;
  els.banner.classList.toggle('error', isError);
  els.banner.classList.remove('hidden');
  bannerTimer = setTimeout(() => els.banner.classList.add('hidden'), 3600);
}

function getSelectedFlags() {
  return els.flagCheckboxes
    .filter((cb) => cb.checked)
    .map((cb) => cb.dataset.flag)
    .join('');
}

function setSelectedFlags(flags) {
  const flagSet = new Set(String(flags || '').split(''));
  for (const cb of els.flagCheckboxes) {
    cb.checked = flagSet.has(cb.dataset.flag);
  }
}

function renderColorPicker() {
  els.colorPicker.replaceChildren();
  for (const color of CHROME_GROUP_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `color-swatch${color === draftColor ? ' selected' : ''}`;
    btn.style.backgroundColor = COLOR_HEX[color];
    btn.title = color.charAt(0).toUpperCase() + color.slice(1);
    btn.setAttribute('aria-label', color);
    btn.setAttribute('aria-checked', String(color === draftColor));
    btn.setAttribute('role', 'radio');
    btn.addEventListener('click', () => {
      draftColor = color;
      renderColorPicker();
      updateLivePreview();
    });
    els.colorPicker.append(btn);
  }
}

function setEditorType(type) {
  draftType = type === 'regex' ? 'regex' : 'domain';
  for (const btn of els.segButtons) {
    btn.classList.toggle('active', btn.dataset.type === draftType);
  }

  if (draftType === 'regex') {
    els.domainOptions.classList.add('hidden');
    els.regexOptions.classList.remove('hidden');
    els.patternLabel.textContent = 'Regular Expression';
    els.rulePattern.placeholder = '^https?://github\\.com/([^/]+)/';
    els.patternHelp.textContent =
      'JavaScript regular expression (without surrounding slashes). Flags are configured below.';
    els.nameHint.textContent = '(supports $1, $2 or $<name> captures)';
  } else {
    els.domainOptions.classList.remove('hidden');
    els.regexOptions.classList.add('hidden');
    els.patternLabel.textContent = 'Domain(s)';
    els.rulePattern.placeholder = 'github.com, gist.github.com';
    els.patternHelp.textContent =
      'Matches the domain and its subdomains by default. Separate multiple domains with commas or paste a full URL.';
    els.nameHint.textContent = '(optional — defaults to domain)';
  }
  updateLivePreview();
}

function readDraftRule() {
  return {
    id: editingRuleId || generateId(),
    name: els.ruleName.value.trim(),
    type: draftType,
    pattern: els.rulePattern.value.trim(),
    exactDomain: els.exactDomain.checked,
    target: els.regexTarget.value,
    flags: getSelectedFlags(),
    color: draftColor,
    collapsed: els.ruleCollapsed.checked,
    enabled: true,
  };
}

function resetEditor(focusPattern = false) {
  editingRuleId = null;
  els.editorTitle.textContent = 'New Rule';
  els.saveRuleBtn.textContent = 'Add Rule';
  els.cancelEditBtn.classList.add('hidden');
  els.ruleName.value = '';
  els.rulePattern.value = '';
  els.exactDomain.checked = false;
  els.regexTarget.value = 'url';
  setSelectedFlags('i');
  draftColor = 'blue';
  els.ruleCollapsed.checked = false;
  els.ruleEnabled.checked = true;
  els.validationError.classList.add('hidden');
  setEditorType('domain');
  renderColorPicker();
  renderRules();
  if (focusPattern) els.rulePattern.focus();
}

function loadRuleIntoEditor(rule) {
  editingRuleId = rule.id;
  els.editorTitle.textContent = 'Edit Rule';
  els.saveRuleBtn.textContent = 'Save Changes';
  els.cancelEditBtn.classList.remove('hidden');
  els.ruleName.value = rule.name;
  els.rulePattern.value = rule.pattern;
  els.exactDomain.checked = Boolean(rule.exactDomain);
  els.regexTarget.value = rule.target || 'url';
  setSelectedFlags(rule.flags ?? 'i');
  draftColor = CHROME_GROUP_COLORS.includes(rule.color) ? rule.color : 'blue';
  els.ruleCollapsed.checked = Boolean(rule.collapsed);
  els.ruleEnabled.checked = rule.enabled !== false;
  setEditorType(rule.type);
  renderColorPicker();
  renderRules();
  els.rulePattern.focus();
}

function scheduleLivePreview() {
  if (previewTimer) clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    previewTimer = null;
    updateLivePreview();
  }, 60);
}

function updateLivePreview() {
  const draft = readDraftRule();

  if (!draft.pattern) {
    els.previewList.replaceChildren();
    els.validationError.classList.add('hidden');
    els.previewCount.textContent = '0 matches';
    els.previewCount.classList.remove('has-matches');
    els.previewEmpty.textContent = 'Type a domain or regex pattern above to preview matching open tabs.';
    els.previewEmpty.classList.remove('hidden');
    return;
  }

  const compiled = compileRule(draft);
  if (!compiled || compiled.error) {
    els.previewList.replaceChildren();
    els.validationError.textContent = compiled?.error || 'Invalid pattern.';
    els.validationError.classList.remove('hidden');
    els.previewCount.textContent = 'Invalid';
    els.previewCount.classList.remove('has-matches');
    els.previewEmpty.textContent = 'Fix the pattern error above to preview matching tabs.';
    els.previewEmpty.classList.remove('hidden');
    return;
  }

  els.validationError.classList.add('hidden');

  const ignoreInternal = settings.ignoreInternal !== false;
  const hits = [];
  let totalHits = 0;
  for (const ctx of openTabContexts) {
    if (ctx.tab.pinned) continue;
    if (ignoreInternal && ctx.internal) continue;
    const matched = matchCompiledRule(ctx.tab, compiled, ctx);
    if (matched) {
      totalHits += 1;
      if (hits.length < MAX_PREVIEW_ITEMS) {
        hits.push({ ctx, matched });
      }
    }
  }

  els.previewCount.textContent = `${totalHits} match${totalHits === 1 ? '' : 'es'}`;
  els.previewCount.classList.toggle('has-matches', totalHits > 0);

  if (totalHits === 0) {
    els.previewList.replaceChildren();
    els.previewEmpty.textContent = 'No currently open unpinned tabs match this rule.';
    els.previewEmpty.classList.remove('hidden');
    return;
  }
  els.previewEmpty.classList.add('hidden');

  const fragment = document.createDocumentFragment();
  for (const { ctx, matched } of hits) {
    const li = document.createElement('li');
    li.className = 'preview-item';

    const top = document.createElement('div');
    top.className = 'preview-top';

    const title = document.createElement('span');
    title.className = 'preview-title';
    title.textContent = ctx.title || ctx.url;

    const chip = document.createElement('span');
    chip.className = 'group-chip';
    chip.style.backgroundColor = COLOR_HEX[matched.color] || COLOR_HEX.blue;
    chip.textContent = matched.groupName;

    top.append(title, chip);

    const urlEl = document.createElement('div');
    urlEl.className = 'preview-url';
    urlEl.textContent = ctx.url;

    li.append(top, urlEl);
    fragment.append(li);
  }

  if (totalHits > MAX_PREVIEW_ITEMS) {
    const more = document.createElement('li');
    more.className = 'preview-empty';
    more.textContent = `+ ${totalHits - MAX_PREVIEW_ITEMS} more matching tab${totalHits - MAX_PREVIEW_ITEMS === 1 ? '' : 's'}`;
    fragment.append(more);
  }
  els.previewList.replaceChildren(fragment);
}

function countOpenMatches(rule) {
  const compiled = compileRule(rule);
  if (!compiled || compiled.error) return 0;
  const ignoreInternal = settings.ignoreInternal !== false;
  let count = 0;
  for (const ctx of openTabContexts) {
    if (ctx.tab.pinned) continue;
    if (ignoreInternal && ctx.internal) continue;
    if (matchCompiledRule(ctx.tab, compiled, ctx)) count += 1;
  }
  return count;
}

function renderRules() {
  const query = els.searchInput.value.trim().toLowerCase();
  els.ruleCountBadge.textContent = String(rules.length);
  els.ruleList.replaceChildren();

  const filtered = rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => {
      if (!query) return true;
      return (
        rule.name.toLowerCase().includes(query) ||
        rule.pattern.toLowerCase().includes(query) ||
        rule.type.includes(query)
      );
    });

  if (rules.length === 0) {
    els.emptyState.classList.remove('hidden');
    return;
  }
  els.emptyState.classList.add('hidden');

  if (filtered.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'preview-empty';
    empty.textContent = 'No rules match your filter.';
    els.ruleList.append(empty);
    return;
  }

  const isFiltered = Boolean(query);
  const fragment = document.createDocumentFragment();

  for (const { rule, index } of filtered) {
    const li = document.createElement('li');
    li.className = `rule-item${rule.enabled ? '' : ' disabled'}${rule.id === editingRuleId ? ' editing' : ''}`;

    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.backgroundColor = COLOR_HEX[rule.color] || COLOR_HEX.blue;

    const body = document.createElement('div');
    body.className = 'rule-body';

    const head = document.createElement('div');
    head.className = 'rule-head';

    const title = document.createElement('span');
    title.className = 'rule-title';
    title.textContent = rule.name || rule.pattern;

    const typePill = document.createElement('span');
    typePill.className = `type-pill ${rule.type}`;
    typePill.textContent = rule.type === 'regex' ? 'REGEX' : 'DOMAIN';

    head.append(title, typePill);

    if (rule.type === 'regex') {
      const targetPill = document.createElement('span');
      targetPill.className = 'meta-pill';
      const labels = { url: 'URL', host: 'Host', title: 'Title', url_title: 'URL+Title' };
      targetPill.textContent = `${labels[rule.target] || 'URL'}${rule.flags ? ` /${rule.flags}` : ''}`;
      head.append(targetPill);
    } else if (rule.exactDomain) {
      const exactPill = document.createElement('span');
      exactPill.className = 'meta-pill';
      exactPill.textContent = 'Exact';
      head.append(exactPill);
    }

    if (rule.collapsed) {
      const colPill = document.createElement('span');
      colPill.className = 'meta-pill';
      colPill.textContent = 'Collapsed';
      head.append(colPill);
    }

    const matchCount = countOpenMatches(rule);
    const matchBadge = document.createElement('span');
    matchBadge.className = `badge${matchCount > 0 ? ' has-matches' : ''}`;
    matchBadge.textContent = `${matchCount}`;
    matchBadge.title = `${matchCount} open matching tab${matchCount === 1 ? '' : 's'}`;
    head.append(matchBadge);

    const patternText = document.createElement('div');
    patternText.className = 'rule-pattern-text';
    patternText.textContent = rule.pattern;
    patternText.title = rule.pattern;

    body.append(head, patternText);

    const controls = document.createElement('div');
    controls.className = 'rule-controls';

    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'checkbox';
    toggle.checked = rule.enabled;
    toggle.title = rule.enabled ? 'Disable rule' : 'Enable rule';
    toggle.addEventListener('change', async () => {
      rules[index] = { ...rule, enabled: toggle.checked };
      rules = await saveRules(rules);
      renderRules();
    });

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'icon-action';
    upBtn.textContent = '↑';
    upBtn.title = 'Move up (higher priority)';
    upBtn.disabled = isFiltered || index === 0;
    upBtn.addEventListener('click', async () => {
      [rules[index - 1], rules[index]] = [rules[index], rules[index - 1]];
      rules = await saveRules(rules);
      renderRules();
    });

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'icon-action';
    downBtn.textContent = '↓';
    downBtn.title = 'Move down (lower priority)';
    downBtn.disabled = isFiltered || index === rules.length - 1;
    downBtn.addEventListener('click', async () => {
      [rules[index + 1], rules[index]] = [rules[index], rules[index + 1]];
      rules = await saveRules(rules);
      renderRules();
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'icon-action';
    editBtn.textContent = '✎';
    editBtn.title = 'Edit rule';
    editBtn.addEventListener('click', () => loadRuleIntoEditor(rule));

    const dupBtn = document.createElement('button');
    dupBtn.type = 'button';
    dupBtn.className = 'icon-action';
    dupBtn.textContent = '⧉';
    dupBtn.title = 'Duplicate rule';
    dupBtn.addEventListener('click', async () => {
      const copy = normalizeRule({
        ...rule,
        id: generateId(),
        name: rule.name ? `${rule.name} (copy)` : '',
      });
      rules.splice(index + 1, 0, copy);
      rules = await saveRules(rules);
      renderRules();
      showBanner('Rule duplicated.');
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'icon-action delete';
    delBtn.textContent = '✕';
    delBtn.title = 'Delete rule';
    delBtn.addEventListener('click', async () => {
      rules = rules.filter((r) => r.id !== rule.id);
      rules = await saveRules(rules);
      if (editingRuleId === rule.id) resetEditor();
      else renderRules();
      showBanner('Rule deleted.');
    });

    controls.append(toggle, upBtn, downBtn, editBtn, dupBtn, delBtn);
    li.append(dot, body, controls);
    fragment.append(li);
  }
  els.ruleList.replaceChildren(fragment);
}

function renderSettings() {
  els.settingAutoGroup.checked = Boolean(settings.autoGroup);
  els.settingAutoMode.value = settings.autoGroupMode || 'rules';
  els.settingScope.value = settings.scope || 'current';
  els.settingMinTabs.value = String(settings.minTabsForDomain ?? 2);
  els.settingSkipGrouped.checked = Boolean(settings.skipGrouped);
  els.settingIgnoreInternal.checked = settings.ignoreInternal !== false;
  els.settingAutoUngroupLast.checked = settings.autoUngroupLast !== false;
}

async function persistSettingsFromUI() {
  settings = await saveSettings({
    autoGroup: els.settingAutoGroup.checked,
    autoGroupMode: els.settingAutoMode.value,
    scope: els.settingScope.value,
    minTabsForDomain: Number(els.settingMinTabs.value) || 2,
    skipGrouped: els.settingSkipGrouped.checked,
    ignoreInternal: els.settingIgnoreInternal.checked,
    autoUngroupLast: els.settingAutoUngroupLast.checked,
  });
  updateLivePreview();
  renderRules();
}

async function refreshTabs() {
  openTabs = await chrome.tabs.query({});
  openTabContexts = openTabs.map(buildTabMatchContext);
  renderRules();
  updateLivePreview();
}

function applyHashPrefill() {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#add')) return;
  resetEditor(true);
  const queryIdx = hash.indexOf('?');
  if (queryIdx !== -1) {
    const params = new URLSearchParams(hash.slice(queryIdx + 1));
    const domain = params.get('domain');
    if (domain) {
      const normalized = normalizeDomainToken(domain);
      els.rulePattern.value = normalized;
      els.ruleName.value = normalized.split('.')[0].charAt(0).toUpperCase() + normalized.split('.')[0].slice(1);
      updateLivePreview();
    }
  }
}

// Event bindings
for (const btn of els.segButtons) {
  btn.addEventListener('click', () => setEditorType(btn.dataset.type));
}

[els.ruleName, els.rulePattern, els.exactDomain, els.regexTarget, ...els.flagCheckboxes].forEach(
  (input) => {
    input.addEventListener('input', scheduleLivePreview);
    input.addEventListener('change', scheduleLivePreview);
  }
);

els.ruleForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const draft = readDraftRule();
  draft.enabled = els.ruleEnabled.checked;

  const check = validateRule(draft);
  if (!check.valid) {
    els.validationError.textContent = check.error;
    els.validationError.classList.remove('hidden');
    els.rulePattern.focus();
    return;
  }

  const normalized = normalizeRule(draft);
  if (editingRuleId) {
    rules = rules.map((r) => (r.id === editingRuleId ? normalized : r));
    showBanner(`Updated rule "${normalized.name || normalized.pattern}".`);
  } else {
    rules = [...rules, normalized];
    showBanner(`Added rule "${normalized.name || normalized.pattern}".`);
  }

  rules = await saveRules(rules);
  resetEditor();
});

els.cancelEditBtn.addEventListener('click', () => resetEditor());
els.resetFormBtn.addEventListener('click', () => resetEditor(true));
els.newRuleBtn.addEventListener('click', () => resetEditor(true));
els.emptyCreateBtn.addEventListener('click', () => resetEditor(true));
els.searchInput.addEventListener('input', renderRules);
els.refreshTabsBtn.addEventListener('click', refreshTabs);

els.loadSamplesBtn.addEventListener('click', async () => {
  const samples = SAMPLE_RULES.map((r) => normalizeRule({ ...r, id: generateId() }));
  rules = await saveRules([...rules, ...samples]);
  renderRules();
  showBanner(`Loaded ${samples.length} sample rules.`);
});

[
  els.settingAutoGroup,
  els.settingAutoMode,
  els.settingScope,
  els.settingMinTabs,
  els.settingSkipGrouped,
  els.settingIgnoreInternal,
  els.settingAutoUngroupLast,
].forEach((el) => el.addEventListener('change', persistSettingsFromUI));

els.applyAllBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'APPLY_RULES' });
  if (!res?.ok) {
    showBanner(res?.error || 'Could not apply rules.', true);
    return;
  }
  showBanner(
    res.groupedTabs > 0
      ? `Grouped ${res.groupedTabs} tab${res.groupedTabs === 1 ? '' : 's'} into ${res.groupsTouched} group${res.groupsTouched === 1 ? '' : 's'}.`
      : 'All matching tabs are already grouped.'
  );
  await refreshTabs();
});

els.groupDomainBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'GROUP_BY_DOMAIN' });
  if (!res?.ok) {
    showBanner(res?.error || 'Could not group by domain.', true);
    return;
  }
  showBanner(
    res.groupedTabs > 0
      ? `Grouped ${res.groupedTabs} tab${res.groupedTabs === 1 ? '' : 's'} across ${res.groupsTouched} domain${res.groupsTouched === 1 ? '' : 's'}.`
      : `No domains had ${settings.minTabsForDomain}+ ungrouped tabs.`
  );
  await refreshTabs();
});

els.exportBtn.addEventListener('click', () => {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    rules,
    settings,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tabrule-config.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showBanner('Exported rules and settings to tabrule-config.json.');
});

els.importBtn.addEventListener('click', () => {
  els.importFileInput.value = '';
  els.importFileInput.click();
});

els.importFileInput.addEventListener('change', async () => {
  const file = els.importFileInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const incomingRules = Array.isArray(data) ? data : data?.rules;
    if (!Array.isArray(incomingRules)) {
      throw new Error('JSON must be an array of rules or an exported { rules, settings } object.');
    }
    const validRules = [];
    let skipped = 0;
    for (const raw of incomingRules) {
      const normalized = normalizeRule(raw);
      if (validateRule(normalized).valid) validRules.push(normalized);
      else skipped += 1;
    }
    rules = await saveRules(validRules);
    if (data && !Array.isArray(data) && data.settings && typeof data.settings === 'object') {
      settings = await saveSettings(data.settings);
      renderSettings();
    }
    renderRules();
    updateLivePreview();
    showBanner(
      `Imported ${validRules.length} rule${validRules.length === 1 ? '' : 's'}${skipped ? ` (${skipped} invalid skipped)` : ''}.`
    );
  } catch (err) {
    showBanner(`Import failed: ${err?.message || err}`, true);
  }
});

async function init() {
  const [state, tabs] = await Promise.all([
    loadState(),
    chrome.tabs.query({}),
  ]);
  rules = state.rules;
  settings = state.settings;
  openTabs = tabs;
  openTabContexts = tabs.map(buildTabMatchContext);
  renderSettings();
  renderColorPicker();
  setEditorType('domain');
  renderRules();
  updateLivePreview();
  applyHashPrefill();
}

init();
