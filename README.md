<p align="center"><img src="assets/icon.svg" width="96" alt="AI Chat Exporter logo"></p>

# AI Chat Exporter

Chrome/Chromium Manifest V3 extension that exports the open ChatGPT conversation
(`chatgpt.com`, `chat.openai.com`) to local **Markdown**, **JSON** or **JSONL** files: the open conversation, or several you select, together in a **ZIP**.
Everything runs in your browser: no analytics, no remote code, no third-party hosts.
See "How it works" and "Permissions & privacy" for the same-origin requests it makes.

## How it works

On click, the popup injects the bundled script into the active chatgpt.com tab (isolated
world). The script first loads the conversation from ChatGPT's own backend, the same two
same-origin requests the web app makes, using your existing session:

1. `GET /api/auth/session` (same-origin credentials) to obtain the session `accessToken`.
2. `GET /backend-api/conversation/<id>` with `Authorization: Bearer <token>`, where `<id>` is the
   path segment after `/c/` of the open tab.

Only the branch ending at `current_node` is exported, in order and without merging messages.
Messages on that branch with a supported author role are normalized into typed parts (text, code,
execution output, reasoning, reasoning summary, context, image, attachment, unsupported). This can
include context the site returns (custom instructions, memory, system text, tool results,
reasoning summaries); each message is labelled by type, and messages the site marks as hidden are
flagged `hidden`. Nothing extra is fetched to get it. Unsupported content keeps only its type
name, unknown fields are omitted, and empty messages are dropped. Images and files are metadata only (no URLs
or bytes), and ChatGPT's private-use citation markers (U+E200...U+E201, U+E202 field separators)
are removed from text. Unsupported content types are exported by type name only. If the backend path fails, the page-DOM
extractor runs as a fallback. The popup shows a short message (for example that the page was
read because the full history was unavailable). On failure it explains in plain language and
keeps the technical code, such as `conversation-http-403`, and counts under **Details**
(status codes and counts only, never message text).

## Multi-select export

Multi-select export works from any page on `https://chatgpt.com` or `https://chat.openai.com`, not only
conversation pages (single export still needs an open conversation). On the ChatGPT home page or any
other non-conversation page the popup shows a full-width **Select conversations…** button; on a
conversation page it shows a **Select conversations…** link under the single-export buttons. The
button opens a searchable list of your conversations with checkboxes, **select all loaded** and
**load more**. On other sites the button is not shown.

Opening the popup on a supported page injects the exporter and asks it whether an export is already
running or finished, so the popup can reattach to it. That check makes no network request; requests
happen only when you open the list or start an export.

1. Click the toolbar icon on a chatgpt.com page and choose **Select conversations…**.
2. Tick the conversations you want (search, select all loaded, load more as needed).
3. Choose **Markdown**, **JSON** or **JSONL**, then **Export as .zip**.
4. Watch the progress; **Cancel** interrupts the current request at once; conversations that already
   finished are kept in a partial ZIP. A summary shows exported, skipped and failed counts.
5. The ZIP downloads like a normal file. **Download again** is available for up to 10 minutes.

The export runs in the open tab, so it continues if you close the popup. Reloading, closing or leaving
the tab stops it. Conversations are fetched one at a time with about a 500 ms pause, and with back-off
(honouring `Retry-After`) on rate limits and server errors.

The ZIP contains one file per conversation (byte-identical to a single export of that conversation, with unique filenames),
plus `index.md` and `index.json` listing every selected conversation, its date, the file it was
written to, and the reason for any that were skipped, failed or cancelled. It is named
`ai-chat-exporter-<YYYY-MM-DD>-<N>-conversations.zip`.

Limits:

- Up to 500 conversations per export, and a 200 MiB archive cap (when reached, the export stops and
  the ZIP contains what fit; the rest are marked in the index).
- The list shows the conversations ChatGPT's history endpoint returns. It may not include Project or
  GPT conversations, archived conversations, or other workspaces.
- Empty conversations are skipped.

## Build

```sh
npm ci
npm run build   # bundles to dist/ and verifies every file referenced by manifest.json exists
npm test
```

## Load the extension

1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → choose the `dist/` folder.

## Usage

Open a conversation (`https://chatgpt.com/c/<id>`) and click the toolbar icon. The popup shows
the provider and the conversation title; choose **Export Markdown** (primary), **Export JSON** or
**Export JSONL**. While exporting it shows progress, then a result such as "Exported N messages as
Markdown" (with a note if some parts became placeholders or the page fallback was used). The file
is named `<sanitized-title>-<YYYY-MM-DD>.md|json|jsonl`. A note under the buttons says exports may
include hidden context when the site provides it. For several conversations use **Select
conversations…**, tick them, pick Markdown, JSON or JSONL, and export a ZIP. On any other tab the
popup says to open a conversation on a supported site and lists the supported sites. The popup
follows your light/dark system setting.

## Output formats

All three come from one canonical conversation model (schema v1). The same conversation exports to
the same bytes whether you export it singly or inside a bulk ZIP.

- **Markdown** (`.md`): YAML frontmatter (schema, id, title, url, provider, model, dates, message
  count), then one section per message: an `<!-- ace:message {...} -->` marker with its metadata,
  a `## User` / `## Assistant` / `## System (context)` / `## Tool ...` heading, and typed, labelled
  parts (fenced code, `**Execution output**`, `<details>` for reasoning, image/attachment
  metadata lines). The `ace:message` markers are the machine-readable message boundaries and content cannot forge one; ATX role headings (`## User` etc.) in message text outside code fences are escaped. Split on markers, not on headings.
- **JSON** (`.json`): `schemaVersion: 1`, the conversation fields and every message with its typed
  `parts` and a flattened `content` string.
- **JSONL** (`.jsonl`): one chat-style line per message (`role`, `content`, plus `type`, `index`,
  `hidden`, `parts`, ...), ready for tooling that expects chat transcripts.

Context such as custom instructions, memory, system text, tool results and reasoning summaries is
included when it is present in the conversation data ChatGPT already returned; nothing extra is
requested. Each message carries its type, and messages the site marks as hidden are flagged
(`hidden: true`; `[hidden]` in the Markdown heading). User
text is trimmed but otherwise kept as written. Markdown output additionally normalizes line endings,
neutralizes marker openers, escapes role headings and balances code fences; JSON and JSONL keep the
(trimmed) text without those Markdown-only changes. Reasoning summaries are labelled as summaries, not full reasoning.

Full specification: [docs/FORMAT.md](docs/FORMAT.md). Samples: [docs/examples/](docs/examples/).

## Permissions & privacy

`activeTab` + `scripting` only; **no host permissions** and no always-on content
script. The extractor is injected into the current tab only after you click the
toolbar button (opening the popup on a supported page injects it, with no network request), and only if
the tab URL matches a registered provider (any page on the supported origins for multi-select; an open
conversation for single export). This is
narrower than a matched content script, which would run on every ChatGPT page load.

The backend requests go only to the tab's own origin (`chatgpt.com` / `chat.openai.com`), using
`credentials: 'same-origin'` and `redirect: 'error'`; a same-origin fetch from the injected script
needs no host permission. A single export makes the two requests above. Multi-select export also
requests `GET /backend-api/conversations?offset=…&limit=28&order=updated` (the list of ids, titles
and dates, so you can choose) and `GET /backend-api/conversation/<id>` for each selected conversation.
The session access token is held in memory inside the tab: for one load in a single export, per page
when listing, and for the duration of a bulk export run, then dropped when it finishes, is cancelled or
fails. It is never returned to the popup, logged, stored (no `chrome.storage`/`localStorage`), or sent
anywhere else. Progress messages from the tab to the popup carry only counts, conversation ids, status metadata (job id,
revision, state, archive filename, whether re-download is available) and error codes, never titles,
content or tokens. Conversation data is never persisted or transmitted
beyond the ChatGPT origin you are signed into; it only goes into the file you download. A finished
ZIP is kept in tab memory for up to 10 minutes for **Download again** (until dismissed, a new export
starts, or the tab reloads or navigates), and each download uses a short-lived object URL revoked
after about 5 seconds. Nothing is written to extension storage. No polling, no background script, no
`downloads` permission: the export runs in the open tab and the ZIP downloads like a normal page download.

## Releases & store

Releases are made with [release-please](https://github.com/googleapis/release-please) and
conventional commits (`feat:`, `fix:`, ...). Merging the release PR tags a release, attaches the
store zip and, when configured, submits it to the Chrome Web Store.

- [Privacy policy](PRIVACY.md)
- [Store listing text](docs/store/listing.md)
- [Store screenshots guide](docs/store/screenshots.md)
- [Publishing guide](docs/PUBLISHING.md)

## Project layout

```
src/manifest.json          MV3 manifest (copied to dist/)
src/core/registry.js       provider list + findProvider(url); typedefs for the contract
src/core/formatters.js     serialize (markdown/json/jsonl), makeFilename (DOM-agnostic)
src/core/zip.js            dependency-free ZIP writer, unique filenames, size cap
src/core/bulk-export.js    sequential bulk runner: pacing, retries, cancel, partial ZIP, index files
src/core/html-to-markdown.js  generic DOM -> Markdown converter
src/providers/chatgpt.js   ChatGPT adapter: load() = backend, then DOM extract() (selectors isolated here)
src/providers/chatgpt-backend.js  backend loader + bulk session (token, list, load), payload -> Conversation, diagnostics
src/content/content.js     injected script; exposes globalThis.__aiChatExporter (run, list, bulk export, download)
src/popup/                 popup UI + download logic (view.js: pure view-model logic)
scripts/build.mjs          esbuild bundling + manifest file check
scripts/package.mjs        zips dist/ for the store and releases
scripts/cws-publish.mjs    Chrome Web Store upload + submit (API v2)
tools/popup-preview/       dev-only popup state previews (not shipped)
test/                      vitest + jsdom; synthesized fixtures in test/fixtures/
```

## Adding a provider

1. Create `src/providers/<name>.js` exporting `{ id, displayName, matches(url), extract(document, location) }`;
   `extract` returns `{ provider, title, url, exportedAt, messages: [{ index, role: 'user'|'assistant', content }] }`
   with `content` as Markdown (reuse `htmlToMarkdown`). Keep selectors in that file.
2. Import it in `src/core/registry.js` and add it to `providers`.
3. Add the site's host pattern handling in `matches` (and, if the site is not
   chatgpt.com, nothing else is needed for `activeTab` to work).
4. Add a synthesized fixture in `test/fixtures/` and tests for extraction and URL matching.
5. `npm test && npm run build`.

## Known limitations

- The backend path relies on undocumented endpoints (`/api/auth/session`,
  `/backend-api/conversations`, `/backend-api/conversation/<id>`) that may change; ChatGPT may in future require extra headers or
  sentinel/anti-bot tokens, in which case the request fails (e.g. `conversation-http-403`) and the
  DOM fallback is used. Such headers are not imitated. Failure codes: `no-conversation-id`,
  `session-http-<status>`, `no-token`, `conversation-http-<status>`, `bad-payload`, `empty`, `network`,
  `session-redirect`/`conversation-redirect` (redirects are refused; a failed fetch also reports this).
- The newer ChatGPT app shell exposes no recognizable turns to the DOM fallback (0 turns found).
- Turn detection (DOM fallback) uses ordered fallbacks (`[data-message-author-role]`, `[data-turn]`,
  `article[data-testid^=conversation-turn]`, sr-only "You said:"/"ChatGPT said:" headings) and is
  **not verified against live chatgpt.com**; it may break when ChatGPT changes its markup.
  Update `STRATEGIES` in `src/providers/chatgpt.js` (see "Updating selectors").
- If ChatGPT lazy-renders/virtualizes turns of very long conversations, only rendered turns are exported.
- Images, attachments, canvas, citations widgets and tool/system messages are not exported.
- Bulk export covers what ChatGPT's list endpoint returns (see "Multi-select export"); that endpoint is undocumented and may change.

## Updating selectors

If export says `No messages found (roleAttrs: 0, dataTurn: 0, …)`, the counts show which strategies
matched nothing. `tools/dom-probe.js` (v2) locates where the turns live and prints a structural
description of them, without your chat text:

1. Open the raw URL: <https://raw.githubusercontent.com/yanmad27/ai-chat-exporter/main/tools/dom-probe.js>
2. Cmd/Ctrl+A, Cmd/Ctrl+C
3. On the chatgpt.com conversation tab open DevTools → Console (if the console warns about pasting,
   type `allow pasting` and press Enter first)
4. Paste, Enter
5. The output is copied to the clipboard or printed; review it, then share it (e.g. in an issue)

The probe walks the whole document including open shadow roots and same-origin iframes (cross-origin
iframes: count and origin only), ranks repeated text-bearing sibling groups (the likely turn list), and
prints each group's path, child signature, child count, per-child text-length buckets and a shallow
skeleton, plus where `pre`/`code` and lists sit. Text is only measured, never printed.

Privacy rules (the probe never prints text, `aria-label`, `title`, `alt`, `href`, `src`,
`placeholder` or `value`):

- Names are printed only when repeated: `data-*` / `aria-*` attribute names on at least 3 elements, class
  tokens on at least 5, `data-testid` values (kebab-case, digits stripped) on at least 2, custom element
  tags at least twice. Everything else becomes an opaque per-run id such as `cls#7~2`, `data-#3~1`,
  `testid#2~2`, `custom#1~2` (same name, same id; `~N` is a length bucket).
- Identifier-shape filter on every printed name: at most 40 chars, no `@`, whitespace or `.` (except between
  digits), no run of 6+ digits or 8+ hex chars. This blocks emails, file names and uuid/hash-like ids.
- **Repeated app-like names (lowercase slugs) are printed by design**, so the turn path stays readable.
  Read the output before pasting it anywhere.
- Values: `role` only if a standard ARIA role; `data-*` / `aria-*` only if exactly one of user, assistant,
  system, tool, true, false; anything else is a shape (`uuid`, `num`, `word`, `text(length bucket)`).
- Text is only measured, as length buckets (no exact counts). The URL path is a shape (`/g/:seg/c/:seg`).
  Iframes: counts only; a cross-origin host is shown only for chatgpt.com, openai.com,
  oaiusercontent.com, oaistatic.com (registrable domain), otherwise `other`.

The exact live ChatGPT Project URL shape is unconfirmed; URL matching accepts `/c/<id>` with up to two
prefix segments (`/g/<gizmo-or-project>/c/<id>`, `/project/<x>/c/<id>`) and rejects `settings`, `gpts`,
`share`, `auth`, `admin` prefixes.

## License

MIT — see [LICENSE](LICENSE).

## Icon

The source art is `assets/icon.svg` (plus a simplified `assets/icon-16.svg` for the 16px
size). The committed PNGs in `assets/icons/` are generated once; to regenerate them
(optional, macOS only, system Swift toolchain, no dependencies). The 128 size uses 96px art plus
16px transparent padding, per Chrome Web Store guidance:

```sh
swift scripts/make-icons.swift
```
