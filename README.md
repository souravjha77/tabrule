# TabRule — Regex & Domain Tab Grouper

A lightweight, zero-dependency Manifest V3 browser extension for Chrome, Brave, Edge, Arc, and other Chromium browsers that groups tabs using **domain rules**, **regular expressions**, or **one-click grouping by domain**.

## Features

- **Domain rules** — Match a domain and its subdomains by default (e.g. `github.com` matches `docs.github.com`), comma-separated lists (`youtube.com, vimeo.com`), pasted URLs, or toggle **Exact domain only**.
- **Regex rules** — Match against **Full URL**, **Hostname**, **Page title**, or **URL & Title** with configurable flags (`i`, `m`, `s`, `u`).
- **Dynamic group names** — Use capture groups like `$1` or `$<name>` in a regex rule's Group Name (e.g. pattern `^https?://github\.com/[^/]+/([^/]+)` + name `Repo: $1`).
- **One-click grouping** — Group by custom rules, group all tabs by base domain (handles multi-part TLDs like `co.uk` / `co.in`), combine **Rules + Domain**, group just the active tab's site, or **Ungroup All**.
- **Auto-grouping** — Optional toggle to automatically group new and navigated tabs (custom rules only, or rules then domain fallback) with debouncing.
- **Live match preview** — In the Rule Manager, see matching open tabs and resolved group names update live as you type, with inline regex validation.
- **Rule priority & management** — Reorder rules (first match wins), toggle on/off, duplicate, search, and **Import / Export JSON**.
- **Privacy-first** — Minimal permissions (`tabs`, `tabGroups`, `storage`). No `<all_urls>` host permissions, no network calls, all data stored locally via `chrome.storage.local`.

## Load Unpacked in Chrome / Chromium

1. Open `chrome://extensions` (or `brave://extensions`, `edge://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked**.
4. Select this folder: `/Users/sportnanat/Downloads/tab-grouper-extension`.
5. Pin **TabRule** from the extensions toolbar menu for quick access.

## Running Unit Tests

```bash
npm test
```

Runs Node's built-in test runner against `lib/matcher.js` (no dependencies required).

## Example Rules

| Name | Type | Pattern | Target |
| --- | --- | --- | --- |
| `GitHub` | Domain | `github.com` | — |
| `Repo: $1` | Regex | `^https?://github\.com/[^/]+/([^/]+)` | Full URL |
| `Localhost` | Regex | `^https?://(localhost\|127\.0\.0\.1)(:\d+)?/` | Full URL |
| `Docs` | Regex | `\b(docs\|documentation\|api reference)\b` | Page title |
| `Video` | Domain | `youtube.com, vimeo.com, twitch.tv` | — |
