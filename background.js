import {
  buildTabMatchContext,
  colorForDomain,
  compileRules,
  extractHostname,
  findMatchingRule,
  getBaseDomain,
  getTabUrl,
  isInternalUrl,
  planWindowGrouping,
} from './lib/matcher.js';
import { loadState } from './lib/storage.js';

const pendingTabTimers = new Map();
const windowAutoGroupQueues = new Map();
const tabGroupCache = new Map();
const AUTO_GROUP_DEBOUNCE_MS = 60;

function trackTabGroup(tabId, groupId) {
  if (typeof tabId !== 'number') return;
  if (typeof groupId === 'number' && groupId !== -1) {
    tabGroupCache.set(tabId, groupId);
  } else {
    tabGroupCache.delete(tabId);
  }
}

async function seedTabGroupCache() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      trackTabGroup(tab.id, tab.groupId);
    }
  } catch {
    // Ignore transient startup errors
  }
}

seedTabGroupCache();

function runInWindowQueue(windowId, task) {
  const prev = windowAutoGroupQueues.get(windowId) || Promise.resolve();
  const next = prev.then(task, task).finally(() => {
    if (windowAutoGroupQueues.get(windowId) === next) {
      windowAutoGroupQueues.delete(windowId);
    }
  });
  windowAutoGroupQueues.set(windowId, next);
  return next;
}

let cachedState = null;
let loadStatePromise = null;

async function getState() {
  if (cachedState) return cachedState;
  if (!loadStatePromise) {
    loadStatePromise = loadState()
      .then((state) => {
        const compiledRules = compileRules(state.rules);
        const hasTitleRule = compiledRules.some(
          (c) => c.type === 'regex' && (c.target === 'title' || c.target === 'url_title')
        );
        cachedState = {
          rules: state.rules,
          settings: state.settings,
          compiledRules,
          hasTitleRule,
        };
        return cachedState;
      })
      .finally(() => {
        loadStatePromise = null;
      });
  }
  return loadStatePromise;
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && (changes.rules || changes.settings)) {
    cachedState = null;
  }
});

function isTransientTabEditError(err) {
  const msg = String(err?.message || err || '');
  return (
    msg.includes('cannot be edited right now') ||
    msg.includes('No tab with id') ||
    msg.includes('No group with id') ||
    msg.includes('No window with id')
  );
}

async function getTargetWindowIds(scope, explicitWindowId) {
  if (typeof explicitWindowId === 'number') {
    return [explicitWindowId];
  }
  if (scope === 'all') {
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    return windows.map((w) => w.id).filter((id) => typeof id === 'number');
  }
  try {
    const current = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (current && typeof current.id === 'number') return [current.id];
  } catch {
    // Fallback below
  }
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  return windows.length ? [windows[0].id] : [];
}

async function applyBucketToWindow(windowId, bucket, existingGroupsByTitle, tabGroupMap) {
  const normalizedTitle = bucket.groupName.trim().toLowerCase();
  const existing = existingGroupsByTitle.get(normalizedTitle);

  const targetGroupId = existing ? existing.id : null;
  const tabIdsToMove = bucket.tabIds.filter((tabId) => {
    if (targetGroupId === null) return true;
    return tabGroupMap.get(tabId) !== targetGroupId;
  });

  if (tabIdsToMove.length === 0) {
    if (existing && bucket.source === 'rule') {
      const needsUpdate =
        existing.title !== bucket.groupName ||
        existing.color !== bucket.color ||
        existing.collapsed !== bucket.collapsed;
      if (needsUpdate) {
        try {
          await chrome.tabGroups.update(existing.id, {
            title: bucket.groupName,
            color: bucket.color,
            collapsed: bucket.collapsed,
          });
          existing.title = bucket.groupName;
          existing.color = bucket.color;
          existing.collapsed = bucket.collapsed;
        } catch (err) {
          if (!isTransientTabEditError(err)) console.warn('tabGroups.update failed:', err);
        }
      }
    }
    return { groupedTabs: 0, groupId: existing?.id ?? null, created: false };
  }

  try {
    if (existing) {
      await chrome.tabs.group({
        groupId: existing.id,
        tabIds: tabIdsToMove,
      });
      for (const tabId of tabIdsToMove) {
        trackTabGroup(tabId, existing.id);
      }
      if (bucket.source === 'rule') {
        const needsUpdate =
          existing.title !== bucket.groupName ||
          existing.color !== bucket.color ||
          existing.collapsed !== bucket.collapsed;
        if (needsUpdate) {
          await chrome.tabGroups.update(existing.id, {
            title: bucket.groupName,
            color: bucket.color,
            collapsed: bucket.collapsed,
          });
          existing.title = bucket.groupName;
          existing.color = bucket.color;
          existing.collapsed = bucket.collapsed;
        }
      }
      return { groupedTabs: tabIdsToMove.length, groupId: existing.id, created: false };
    }

    const groupId = await chrome.tabs.group({
      createProperties: { windowId },
      tabIds: tabIdsToMove,
    });
    for (const tabId of tabIdsToMove) {
      trackTabGroup(tabId, groupId);
    }
    const updated = await chrome.tabGroups.update(groupId, {
      title: bucket.groupName,
      color: bucket.color,
      collapsed: bucket.collapsed,
    });
    existingGroupsByTitle.set(normalizedTitle, updated);
    return { groupedTabs: tabIdsToMove.length, groupId, created: true };
  } catch (err) {
    if (!isTransientTabEditError(err)) {
      console.warn('Grouping bucket failed:', bucket.groupName, err);
    }
    return { groupedTabs: 0, groupId: null, created: false };
  }
}

async function groupSingleWindow(windowId, compiledRules, effectiveSettings, mode) {
  let tabs;
  let groups;
  try {
    [tabs, groups] = await Promise.all([
      chrome.tabs.query({ windowId }),
      chrome.tabGroups.query({ windowId }),
    ]);
  } catch (err) {
    if (!isTransientTabEditError(err)) console.warn('Query failed:', err);
    return { groupedTabs: 0, groupsCreated: 0, groupsTouched: 0 };
  }

  const buckets = planWindowGrouping(tabs, compiledRules, effectiveSettings, mode);
  if (buckets.length === 0) {
    return { groupedTabs: 0, groupsCreated: 0, groupsTouched: 0 };
  }

  const existingGroupsByTitle = new Map();
  for (const group of groups) {
    if (group.title && group.title.trim()) {
      existingGroupsByTitle.set(group.title.trim().toLowerCase(), { ...group });
    }
  }

  const tabGroupMap = new Map();
  for (const tab of tabs) {
    if (typeof tab.id === 'number') {
      tabGroupMap.set(tab.id, tab.groupId);
    }
  }

  let groupedTabs = 0;
  let groupsCreated = 0;
  let groupsTouched = 0;

  for (const bucket of buckets) {
    const result = await applyBucketToWindow(
      windowId,
      bucket,
      existingGroupsByTitle,
      tabGroupMap
    );
    groupedTabs += result.groupedTabs;
    if (result.created) groupsCreated += 1;
    if (result.groupedTabs > 0) groupsTouched += 1;
  }

  return { groupedTabs, groupsCreated, groupsTouched };
}

async function groupWindows(mode, explicitWindowId, overrideSettings = null) {
  const { compiledRules, settings } = await getState();
  const effectiveSettings = overrideSettings ? { ...settings, ...overrideSettings } : settings;
  const windowIds = await getTargetWindowIds(effectiveSettings.scope, explicitWindowId);

  const results = await Promise.all(
    windowIds.map((windowId) =>
      groupSingleWindow(windowId, compiledRules, effectiveSettings, mode)
    )
  );

  let groupedTabs = 0;
  let groupsCreated = 0;
  let groupsTouched = 0;
  for (const r of results) {
    groupedTabs += r.groupedTabs;
    groupsCreated += r.groupsCreated;
    groupsTouched += r.groupsTouched;
  }
  return { groupedTabs, groupsCreated, groupsTouched };
}

async function groupWithAdhocRule(rawRule, explicitWindowId) {
  const { settings } = await getState();
  const compiled = compileRules([{ ...rawRule, enabled: true }]);
  if (compiled.length === 0) {
    return { groupedTabs: 0, groupName: null, error: 'Enter a valid domain or regex pattern.' };
  }

  const windowIds = await getTargetWindowIds(settings.scope, explicitWindowId);
  if (windowIds.length === 0) {
    return { groupedTabs: 0, groupName: null, error: 'No active window found.' };
  }

  let groupedTabs = 0;
  let groupsCreated = 0;
  let groupsTouched = 0;
  let lastGroupName = rawRule?.name?.trim() || '';

  const results = await Promise.all(
    windowIds.map(async (windowId) => {
      let tabs;
      let groups;
      try {
        [tabs, groups] = await Promise.all([
          chrome.tabs.query({ windowId }),
          chrome.tabGroups.query({ windowId }),
        ]);
      } catch (err) {
        if (!isTransientTabEditError(err)) console.warn('Query failed:', err);
        return { groupedTabs: 0, groupsCreated: 0, groupsTouched: 0, groupName: '' };
      }

      const buckets = planWindowGrouping(
        tabs,
        compiled,
        { ...settings, skipGrouped: false },
        'rules'
      );
      if (buckets.length === 0) {
        return { groupedTabs: 0, groupsCreated: 0, groupsTouched: 0, groupName: '' };
      }

      const existingGroupsByTitle = new Map();
      for (const group of groups) {
        if (group.title && group.title.trim()) {
          existingGroupsByTitle.set(group.title.trim().toLowerCase(), { ...group });
        }
      }
      const tabGroupMap = new Map(tabs.map((t) => [t.id, t.groupId]));

      let winGrouped = 0;
      let winCreated = 0;
      let winTouched = 0;
      let winName = buckets[0].groupName;

      for (const bucket of buckets) {
        const res = await applyBucketToWindow(
          windowId,
          bucket,
          existingGroupsByTitle,
          tabGroupMap
        );
        winGrouped += res.groupedTabs;
        if (res.created) winCreated += 1;
        if (res.groupedTabs > 0) winTouched += 1;
        winName = bucket.groupName;
      }

      return {
        groupedTabs: winGrouped,
        groupsCreated: winCreated,
        groupsTouched: winTouched,
        groupName: winName,
      };
    })
  );

  for (const r of results) {
    groupedTabs += r.groupedTabs;
    groupsCreated += r.groupsCreated;
    groupsTouched += r.groupsTouched;
    if (r.groupName) lastGroupName = r.groupName;
  }

  return { groupedTabs, groupsCreated, groupsTouched, groupName: lastGroupName };
}

async function groupActiveTabDomain(explicitWindowId, customName = '') {
  const { settings } = await getState();
  const windowIds = await getTargetWindowIds('current', explicitWindowId);
  if (windowIds.length === 0) {
    return { groupedTabs: 0, domain: null, error: 'No active window found.' };
  }
  const windowId = windowIds[0];
  const [tabs, groups] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId }),
  ]);

  const activeTab = tabs.find((t) => t.active);
  if (!activeTab) {
    return { groupedTabs: 0, domain: null, error: 'No active tab found.' };
  }

  const url = getTabUrl(activeTab);
  if (isInternalUrl(url)) {
    return { groupedTabs: 0, domain: null, error: 'Cannot group browser internal pages.' };
  }

  const domain = getBaseDomain(extractHostname(url));
  if (!domain) {
    return { groupedTabs: 0, domain: null, error: 'Active tab has no valid domain.' };
  }

  const matchingTabIds = [];
  for (const t of tabs) {
    if (t.pinned || typeof t.id !== 'number') continue;
    const tabUrl = getTabUrl(t);
    if (settings.ignoreInternal && isInternalUrl(tabUrl)) continue;
    if (getBaseDomain(extractHostname(tabUrl)) === domain) {
      matchingTabIds.push(t.id);
    }
  }

  if (matchingTabIds.length === 0) {
    return { groupedTabs: 0, domain, error: 'No unpinned tabs match this domain.' };
  }

  const existingGroupsByTitle = new Map();
  for (const group of groups) {
    if (group.title && group.title.trim()) {
      existingGroupsByTitle.set(group.title.trim().toLowerCase(), { ...group });
    }
  }
  const tabGroupMap = new Map(tabs.map((t) => [t.id, t.groupId]));

  const groupName = (typeof customName === 'string' && customName.trim()) || domain;
  const bucket = {
    key: `domain::${groupName.toLowerCase()}`,
    groupName,
    color: colorForDomain(domain),
    collapsed: false,
    tabIds: matchingTabIds,
    source: 'rule',
  };

  const result = await applyBucketToWindow(windowId, bucket, existingGroupsByTitle, tabGroupMap);
  return { groupedTabs: result.groupedTabs, domain, groupName, created: result.created };
}

async function ungroupAll(explicitWindowId, scopeOverride) {
  const { settings } = await getState();
  const windowIds = await getTargetWindowIds(scopeOverride || settings.scope, explicitWindowId);

  const counts = await Promise.all(
    windowIds.map(async (windowId) => {
      try {
        const tabs = await chrome.tabs.query({ windowId });
        const groupedIds = tabs
          .filter((t) => typeof t.id === 'number' && typeof t.groupId === 'number' && t.groupId !== -1)
          .map((t) => t.id);
        if (groupedIds.length > 0) {
          await chrome.tabs.ungroup(groupedIds);
          for (const tabId of groupedIds) {
            trackTabGroup(tabId, -1);
          }
          return groupedIds.length;
        }
      } catch (err) {
        if (!isTransientTabEditError(err)) console.warn('Ungroup failed:', err);
      }
      return 0;
    })
  );

  return { ungroupedTabs: counts.reduce((sum, n) => sum + n, 0) };
}

async function handleAutoGroupTab(tabId) {
  const { compiledRules, settings } = await getState();
  if (!settings.autoGroup) return;
  if (compiledRules.length === 0 && settings.autoGroupMode !== 'rules_then_domain') return;

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return;
  }

  if (!tab || tab.pinned) return;
  if (settings.skipGrouped && tab.groupId !== -1) return;

  const ctx = buildTabMatchContext(tab);
  if (!ctx.url) return;
  if (settings.ignoreInternal && ctx.internal) return;

  await runInWindowQueue(tab.windowId, async () => {
    // Re-fetch tab inside the window queue so concurrent opens see fresh group state
    let freshTab;
    try {
      freshTab = await chrome.tabs.get(tab.id);
    } catch {
      return;
    }
    if (!freshTab || freshTab.pinned) return;
    if (settings.skipGrouped && freshTab.groupId !== -1) return;

    const freshCtx = buildTabMatchContext(freshTab);
    if (!freshCtx.url) return;
    if (settings.ignoreInternal && freshCtx.internal) return;

    // 1. Check custom rules first (fast path: only query tabGroups, not all window tabs)
    const ruleHit = findMatchingRule(freshTab, compiledRules, settings.ignoreInternal, freshCtx);
    if (ruleHit) {
      let windowGroups;
      try {
        windowGroups = await chrome.tabGroups.query({ windowId: freshTab.windowId });
      } catch {
        return;
      }

      const existingGroupsByTitle = new Map();
      for (const group of windowGroups) {
        if (group.title && group.title.trim()) {
          existingGroupsByTitle.set(group.title.trim().toLowerCase(), { ...group });
        }
      }
      const tabGroupMap = new Map([[freshTab.id, freshTab.groupId]]);

      const bucket = {
        key: `rule::${ruleHit.groupName.toLowerCase()}`,
        groupName: ruleHit.groupName,
        color: ruleHit.color,
        collapsed: ruleHit.collapsed,
        tabIds: [freshTab.id],
        source: 'rule',
      };
      await applyBucketToWindow(freshTab.windowId, bucket, existingGroupsByTitle, tabGroupMap);
      return;
    }

    // 2. Fallback to domain grouping only when enabled
    if (settings.autoGroupMode === 'rules_then_domain') {
      const domain = getBaseDomain(freshCtx.hostname);
      if (!domain) return;

      let windowTabs;
      let windowGroups;
      try {
        [windowTabs, windowGroups] = await Promise.all([
          chrome.tabs.query({ windowId: freshTab.windowId }),
          chrome.tabGroups.query({ windowId: freshTab.windowId }),
        ]);
      } catch {
        return;
      }

      const matchingDomainTabs = [];
      for (const t of windowTabs) {
        if (t.pinned || typeof t.id !== 'number') continue;
        if (settings.skipGrouped && t.groupId !== -1 && t.id !== freshTab.id) continue;
        const tCtx = buildTabMatchContext(t);
        if (!tCtx.url || (settings.ignoreInternal && tCtx.internal)) continue;
        if (getBaseDomain(tCtx.hostname) !== domain) continue;
        if (findMatchingRule(t, compiledRules, settings.ignoreInternal, tCtx)) continue;
        matchingDomainTabs.push(t.id);
      }

      const threshold = Math.max(1, Number(settings.minTabsForDomain) || 2);
      if (matchingDomainTabs.length >= threshold) {
        const existingGroupsByTitle = new Map();
        for (const group of windowGroups) {
          if (group.title && group.title.trim()) {
            existingGroupsByTitle.set(group.title.trim().toLowerCase(), { ...group });
          }
        }
        const tabGroupMap = new Map(windowTabs.map((t) => [t.id, t.groupId]));
        const bucket = {
          key: `domain::${domain.toLowerCase()}`,
          groupName: domain,
          color: colorForDomain(domain),
          collapsed: false,
          tabIds: matchingDomainTabs,
          source: 'domain',
        };
        await applyBucketToWindow(freshTab.windowId, bucket, existingGroupsByTitle, tabGroupMap);
      }
    }
  });
}

function scheduleAutoGroup(tabId) {
  const existing = pendingTabTimers.get(tabId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(async () => {
    pendingTabTimers.delete(tabId);
    try {
      await handleAutoGroupTab(tabId);
    } catch (err) {
      if (!isTransientTabEditError(err)) console.warn('Auto-group error:', err);
    }
  }, AUTO_GROUP_DEBOUNCE_MS);

  pendingTabTimers.set(tabId, timer);
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (tab && typeof tab.groupId === 'number') {
    trackTabGroup(tabId, tab.groupId);
  } else if (typeof changeInfo.groupId === 'number') {
    trackTabGroup(tabId, changeInfo.groupId);
  }
  const hasUrlSignal = Boolean(changeInfo.url || (changeInfo.status === 'loading' && (tab?.pendingUrl || tab?.url)));
  if (!hasUrlSignal && changeInfo.status !== 'complete' && !changeInfo.title) {
    return;
  }
  const state = await getState();
  if (!state.settings.autoGroup) return;
  // Avoid hammering auto-group on noisy SPA title updates unless a title rule exists
  if (changeInfo.title && !hasUrlSignal && changeInfo.status !== 'complete' && !state.hasTitleRule) {
    return;
  }
  scheduleAutoGroup(tabId);
});

chrome.tabs.onCreated.addListener(async (tab) => {
  if (!tab || typeof tab.id !== 'number') return;
  trackTabGroup(tab.id, tab.groupId);
  if (!tab.pendingUrl && !tab.url) return;
  const state = await getState();
  if (!state.settings.autoGroup) return;
  scheduleAutoGroup(tab.id);
});

chrome.tabs.onRemoved.addListener(async (tabId, removeInfo) => {
  const timer = pendingTabTimers.get(tabId);
  if (timer) {
    clearTimeout(timer);
    pendingTabTimers.delete(tabId);
  }

  const prevGroupId = tabGroupCache.get(tabId);
  tabGroupCache.delete(tabId);
  if (typeof prevGroupId !== 'number' || prevGroupId === -1 || removeInfo?.isWindowClosing) {
    return;
  }

  const state = await getState();
  if (!state.settings.autoUngroupLast) return;

  try {
    const remaining = await chrome.tabs.query({ groupId: prevGroupId });
    if (remaining.length === 1 && typeof remaining[0].id === 'number' && !remaining[0].pinned) {
      await chrome.tabs.ungroup(remaining[0].id);
      trackTabGroup(remaining[0].id, -1);
    }
  } catch (err) {
    if (!isTransientTabEditError(err)) console.warn('Auto-ungroup last tab failed:', err);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'close-tab-no-prompt') return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab || typeof tab.id !== 'number') return;
    if (typeof tab.groupId === 'number' && tab.groupId !== -1) {
      await chrome.tabs.ungroup(tab.id);
      trackTabGroup(tab.id, -1);
    }
    await chrome.tabs.remove(tab.id);
  } catch (err) {
    if (!isTransientTabEditError(err)) console.warn('close-tab-no-prompt failed:', err);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handle = async () => {
    switch (message?.type) {
      case 'APPLY_RULES': {
        const res = await groupWindows('rules', message.windowId, message.settings);
        return { ok: true, ...res };
      }
      case 'APPLY_RULES_THEN_DOMAIN': {
        const res = await groupWindows('rules_then_domain', message.windowId, message.settings);
        return { ok: true, ...res };
      }
      case 'GROUP_BY_DOMAIN': {
        const res = await groupWindows('domain', message.windowId, message.settings);
        return { ok: true, ...res };
      }
      case 'GROUP_ACTIVE_DOMAIN': {
        const res = await groupActiveTabDomain(message.windowId, message.groupName);
        return { ok: !res.error, ...res };
      }
      case 'GROUP_WITH_RULE': {
        const res = await groupWithAdhocRule(message.rule, message.windowId);
        return { ok: !res.error, ...res };
      }
      case 'UNGROUP_ALL': {
        const res = await ungroupAll(message.windowId, message.scope);
        return { ok: true, ...res };
      }
      default:
        return { ok: false, error: `Unknown message type: ${message?.type}` };
    }
  };

  handle()
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
  return true;
});
