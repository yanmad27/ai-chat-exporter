# AI Chat Exporter

Chrome/Chromium Manifest V3 extension that exports the open ChatGPT conversation
(`chatgpt.com`, `chat.openai.com`) to a local **Markdown** or **JSON** file.
Everything runs in your browser: no network calls, no analytics, no remote code,
no backend API, no tokens read. Extraction reads the already-rendered page DOM.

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

Open a conversation (`https://chatgpt.com/c/<id>`), click the toolbar icon, then
**Export Markdown** or **Export JSON**. The file is named
`<sanitized-title>-<YYYY-MM-DD>.md|json`. On any other tab the popup says to open a
supported conversation. Only `user` and `assistant` messages are exported
(system/tool roles are skipped). Code blocks become fenced blocks with the language
when known (content preserved exactly), KaTeX becomes `$…$` / `$$…$$`.

**Escaping:** assistant text is converted from HTML, so Markdown metacharacters in it are
escaped (never inside code). **User messages are exported verbatim and unescaped**, because
users often type Markdown or code. In the Markdown export each message sits under a
`## User` / `## Assistant` heading; unclosed code fences are closed and fake role headings
outside fences are escaped so turn boundaries stay unambiguous. Link URLs are limited to
http(s)/mailto.

## Permissions rationale

`activeTab` + `scripting` only; **no host permissions** and no always-on content
script. The extractor is injected into the current tab only after you click the
toolbar button, and only if the tab URL matches a registered provider. This is
narrower than a matched content script, which would run on every ChatGPT page load.

## Project layout

```
src/manifest.json          MV3 manifest (copied to dist/)
src/core/registry.js       provider list + findProvider(url); typedefs for the contract
src/core/formatters.js     toMarkdown, toJSON, makeFilename (DOM-agnostic)
src/core/html-to-markdown.js  generic DOM -> Markdown converter
src/providers/chatgpt.js   ChatGPT adapter (all selectors isolated here)
src/content/content.js     injected script; exposes globalThis.__aiChatExporter.run()
src/popup/                 popup UI + download logic
scripts/build.mjs          esbuild bundling + manifest file check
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

- Turn detection uses ordered fallbacks (`[data-message-author-role]`, `[data-turn]`,
  `article[data-testid^=conversation-turn]`, sr-only "You said:"/"ChatGPT said:" headings) and is
  **not verified against live chatgpt.com**; it may break when ChatGPT changes its markup.
  Update `STRATEGIES` in `src/providers/chatgpt.js` (see "Updating selectors").
- If ChatGPT lazy-renders/virtualizes turns of very long conversations, only rendered turns are exported.
- Images, attachments, canvas, citations widgets and tool/system messages are not exported.
- Single conversation only. No toolbar icon is bundled (Chrome shows a default).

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
