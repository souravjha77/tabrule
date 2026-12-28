import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyTemplate,
  colorForDomain,
  compileRegex,
  extractHostname,
  findMatchingRule,
  getBaseDomain,
  isInternalUrl,
  matchRule,
  normalizeDomainToken,
  parseDomainPatterns,
  planWindowGrouping,
  sanitizeRegexFlags,
  validateRule,
} from '../lib/matcher.js';

test('isInternalUrl identifies browser internal and empty URLs', () => {
  assert.equal(isInternalUrl('chrome://extensions'), true);
  assert.equal(isInternalUrl('chrome-extension://abc/options.html'), true);
  assert.equal(isInternalUrl('edge://settings'), true);
  assert.equal(isInternalUrl('about:blank'), true);
  assert.equal(isInternalUrl(''), true);
  assert.equal(isInternalUrl('https://github.com/openai'), false);
  assert.equal(isInternalUrl('http://localhost:3000/app'), false);
});

test('extractHostname and getBaseDomain handle subdomains and multi-part TLDs', () => {
  assert.equal(extractHostname('https://Docs.GitHub.com/en/actions'), 'docs.github.com');
  assert.equal(getBaseDomain('docs.github.com'), 'github.com');
  assert.equal(getBaseDomain('www.example.com'), 'example.com');
  assert.equal(getBaseDomain('news.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(getBaseDomain('www.amazon.co.in'), 'amazon.co.in');
  assert.equal(getBaseDomain('localhost'), 'localhost');
  assert.equal(getBaseDomain('127.0.0.1'), '127.0.0.1');
});

test('normalizeDomainToken cleans pasted URLs, wildcards, ports, and paths', () => {
  assert.equal(normalizeDomainToken('https://docs.github.com/en/rest'), 'docs.github.com');
  assert.equal(normalizeDomainToken('*.example.com'), 'example.com');
  assert.equal(normalizeDomainToken('localhost:5173/dashboard'), 'localhost');
  assert.deepEqual(
    parseDomainPatterns('github.com, https://gist.github.com/user\n*.gitlab.com'),
    ['github.com', 'gist.github.com', 'gitlab.com']
  );
});

test('compileRegex strips stateful flags and reports syntax errors', () => {
  assert.equal(sanitizeRegexFlags('igmyus'), 'imsu');
  const valid = compileRegex('github\\.com', 'gi');
  assert.equal(valid.error, null);
  assert.equal(valid.regex.flags, 'i');

  const invalid = compileRegex('[unclosed', 'i');
  assert.equal(invalid.regex, null);
  assert.ok(invalid.error);
});

test('matchRule handles domain matching (subdomain vs exact)', () => {
  const tab = { id: 1, url: 'https://docs.github.com/en', title: 'GitHub Docs' };

  const subRule = {
    id: 'r1',
    name: 'GitHub',
    type: 'domain',
    pattern: 'github.com',
    exactDomain: false,
    color: 'purple',
    enabled: true,
  };
  assert.equal(matchRule(tab, subRule)?.groupName, 'GitHub');

  const exactRule = { ...subRule, exactDomain: true };
  assert.equal(matchRule(tab, exactRule), null);

  const rootTab = { id: 2, url: 'https://github.com/explore', title: 'Explore' };
  assert.equal(matchRule(rootTab, exactRule)?.groupName, 'GitHub');

  const multiDomainRule = { ...subRule, pattern: 'gitlab.com, docs.github.com' };
  assert.equal(matchRule(tab, multiDomainRule)?.groupName, 'GitHub');
});

test('matchRule handles regex against url, host, title, and url_title with capture templates', () => {
  const tab = {
    id: 1,
    url: 'https://github.com/acme/webapp/pull/42',
    title: 'Fix login bug · PR #42',
  };

  const repoRule = {
    id: 'rx1',
    name: 'Repo: $1',
    type: 'regex',
    pattern: '^https?://github\\.com/[^/]+/([^/]+)',
    target: 'url',
    flags: 'i',
    color: 'blue',
    enabled: true,
  };
  assert.equal(matchRule(tab, repoRule)?.groupName, 'Repo: webapp');

  const titleRule = {
    id: 'rx2',
    name: 'PRs',
    type: 'regex',
    pattern: 'PR #\\d+',
    target: 'title',
    flags: 'i',
    color: 'green',
    enabled: true,
  };
  assert.equal(matchRule(tab, titleRule)?.groupName, 'PRs');

  const namedRule = {
    id: 'rx3',
    name: 'Ticket $<ticket>',
    type: 'regex',
    pattern: '(?<ticket>PR #\\d+)',
    target: 'url_title',
    flags: 'i',
    color: 'orange',
    enabled: true,
  };
  assert.equal(matchRule(tab, namedRule)?.groupName, 'Ticket PR #42');

  const hostRule = {
    id: 'rx4',
    name: 'GH',
    type: 'regex',
    pattern: '^github\\.com$',
    target: 'host',
    flags: 'i',
    color: 'cyan',
    enabled: true,
  };
  assert.equal(matchRule(tab, hostRule)?.groupName, 'GH');
});

test('applyTemplate collapses spaces and omits missing capture groups', () => {
  const regex = /(foo)(bar)?/;
  const match = regex.exec('foo');
  assert.equal(applyTemplate('Group $1 $2', match), 'Group foo');
});

test('findMatchingRule respects rule priority and skips disabled rules and internal URLs', () => {
  const rules = [
    { id: '1', name: 'Disabled', type: 'domain', pattern: 'github.com', enabled: false, color: 'red' },
    { id: '2', name: 'Docs', type: 'domain', pattern: 'docs.github.com', enabled: true, color: 'blue' },
    { id: '3', name: 'GitHub', type: 'domain', pattern: 'github.com', enabled: true, color: 'purple' },
  ];

  const docsTab = { id: 1, url: 'https://docs.github.com/en' };
  assert.equal(findMatchingRule(docsTab, rules)?.groupName, 'Docs');

  const chromeTab = { id: 2, url: 'chrome://settings' };
  assert.equal(findMatchingRule(chromeTab, rules, true), null);
});

test('planWindowGrouping supports rules, domain, and rules_then_domain modes', () => {
  const tabs = [
    { id: 1, url: 'https://github.com/a/b', title: 'A', groupId: -1, pinned: false },
    { id: 2, url: 'https://gist.github.com/x', title: 'Gist', groupId: -1, pinned: false },
    { id: 3, url: 'https://news.bbc.co.uk/1', title: 'BBC 1', groupId: -1, pinned: false },
    { id: 4, url: 'https://sport.bbc.co.uk/2', title: 'BBC 2', groupId: -1, pinned: false },
    { id: 5, url: 'https://solo.example.org/', title: 'Solo', groupId: -1, pinned: false },
    { id: 6, url: 'https://github.com/pinned', title: 'Pinned', groupId: -1, pinned: true },
    { id: 7, url: 'chrome://newtab', title: 'New Tab', groupId: -1, pinned: false },
    { id: 8, url: 'https://already.bbc.co.uk/', title: 'Grouped', groupId: 99, pinned: false },
  ];

  const rules = [
    { id: 'r1', name: 'GitHub', type: 'domain', pattern: 'github.com', color: 'purple', enabled: true },
  ];

  const ruleBuckets = planWindowGrouping(tabs, rules, { skipGrouped: true, minTabsForDomain: 2 }, 'rules');
  assert.equal(ruleBuckets.length, 1);
  assert.equal(ruleBuckets[0].groupName, 'GitHub');
  assert.deepEqual(ruleBuckets[0].tabIds, [1, 2]);

  const domainBuckets = planWindowGrouping(tabs, rules, { skipGrouped: true, minTabsForDomain: 2 }, 'domain');
  assert.equal(domainBuckets.length, 2);
  const byName = new Map(domainBuckets.map((b) => [b.groupName, b.tabIds]));
  assert.deepEqual(byName.get('github.com'), [1, 2]);
  assert.deepEqual(byName.get('bbc.co.uk'), [3, 4]);

  const hybridBuckets = planWindowGrouping(
    tabs,
    rules,
    { skipGrouped: false, minTabsForDomain: 2 },
    'rules_then_domain'
  );
  const hybridMap = new Map(hybridBuckets.map((b) => [b.groupName, b.tabIds]));
  assert.deepEqual(hybridMap.get('GitHub'), [1, 2]);
  assert.deepEqual(hybridMap.get('bbc.co.uk'), [3, 4, 8]);
  assert.equal(hybridMap.has('example.org'), false);
});

test('validateRule and colorForDomain behave deterministically', () => {
  assert.equal(validateRule({ type: 'domain', pattern: '' }).valid, false);
  assert.equal(validateRule({ type: 'domain', pattern: 'https://example.com' }).valid, true);
  assert.equal(validateRule({ type: 'regex', pattern: '(abc', flags: 'i' }).valid, false);
  assert.equal(validateRule({ type: 'regex', pattern: '^foo', flags: 'i' }).valid, true);
  assert.equal(colorForDomain('github.com'), colorForDomain('github.com'));
});
