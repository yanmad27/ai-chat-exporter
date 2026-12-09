# Chrome Web Store listing — AI Chat Exporter

Copy these into the Developer Dashboard (Store listing and Privacy tabs).

## Name
AI Chat Exporter

## Short description (max 132 characters)
```
Export ChatGPT chats to Markdown, JSON or JSONL, one at a time or many in a ZIP. Runs locally; nothing is sent to us.
```
(117 characters.)

## Long description
```
AI Chat Exporter saves ChatGPT conversations to files on your computer, as Markdown, JSON or JSONL. Export the one you have open, or select several and download them together in a ZIP.

How it works
• Open a conversation on chatgpt.com (or chat.openai.com).
• Click the extension icon.
• Choose Export Markdown, Export JSON or Export JSONL. A file downloads.
• To export several: choose "Select conversations…", tick the ones you want (search, select all loaded, load more), and export them as a .zip. The ZIP has one file per conversation plus an index (index.md and index.json). You can cancel; while the tab stays open you get a ZIP of what was already exported.

Why you may like it
• Private by design: no accounts, no analytics, no servers. Nothing is sent to the developer.
• Local: conversations are converted inside your browser and saved as a normal download.
• Minimal permissions: it only runs when you click the icon, on the tab you are using.
• Open source (MIT): https://github.com/yanmad27/ai-chat-exporter

Exports may include context the site already returns in the conversation data (custom instructions, memory, system text, tool results, reasoning summaries). Messages are labelled by type, ones the site marks hidden are flagged, and nothing extra is fetched. Files stay on your computer.

Works with ChatGPT (chatgpt.com, chat.openai.com). To read your conversations (and, for multi-select, the list of your conversations), it makes requests to the same site you are already on, using your existing signed-in session, and sends nothing anywhere else. A multi-select export runs in the open tab while it works (keep the tab open; reloading or closing it stops the export). Limits: up to 500 conversations and 200 MiB per export; the list shows what ChatGPT's history returns, which may not include Project or GPT conversations, archived conversations or other workspaces.

AI Chat Exporter is an independent project and is not affiliated with, endorsed by, or sponsored by OpenAI or ChatGPT.

Privacy policy: https://github.com/yanmad27/ai-chat-exporter/blob/main/PRIVACY.md
```

## Category
Productivity (alternative: Tools).

## Language
English.

## Single purpose
Export user-selected ChatGPT conversations to local Markdown, JSON or JSONL files, individually or together in a ZIP.

## Permission justifications

**activeTab** — Grants temporary access to the tab the user is on, only after they click the extension icon, so the exporter can run in that tab. Opening the popup on a ChatGPT page injects the exporter and checks whether an export is already running (no network request); on other sites nothing is injected. The extension has no background process and does nothing on other tabs. A multi-select export runs inside the open tab (not in a background process) and stops if the tab is reloaded, navigated away from or closed.

**scripting** — Used with `chrome.scripting.executeScript` to inject the bundled exporter script (`content.js`) into the active tab after the user clicks the icon on a supported ChatGPT page, and to call its entry points: export the open conversation, list conversations, and run, cancel and report on a multi-select export in the tab. Only packaged code is injected.

**Host / remote access** — The extension requests no host permissions. The injected script runs in the page and makes same-origin `GET` requests to the site the user is on, `https://chatgpt.com` or `https://chat.openai.com`, using the user's existing session: `/api/auth/session` (access token), `/backend-api/conversations?offset=…&limit=28&order=updated` (the list of conversations: ids, titles, dates, so the user can choose) and `/backend-api/conversation/<id>` (each conversation the user asked to export). The access token is held in memory in the tab (for a single export, one load; for a multi-select export, only while it runs), sent only back to that same origin, and dropped when the export finishes, is cancelled or fails. Requests use `credentials: 'same-origin'` and `redirect: 'error'`. No other host is contacted. There is no `downloads` permission: the ZIP downloads like a normal page download.

**Remote code** — Not used. All JavaScript is bundled in the package; nothing is fetched and executed, and there is no `eval`.

## Privacy practices tab (data-use disclosures)

Baseline: disclose the data types the extension handles, even though handling is purely local. Per Chrome's user-data FAQ (https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), reading page content and fetching it from a service counts as handling.

Tick these four:
- **Website content** — conversation text and the conversation list (titles, dates) are read from the page and from the site's own backend, processed locally, and written only to the file or ZIP the user downloads. A finished ZIP is held in tab memory for up to 10 minutes for "Download again", never in extension storage.
- **Personal communications** — the conversation consists of the user's messages and the assistant's replies, handled the same way.
- **Authentication information** — the session access token is obtained from the site's `/api/auth/session`, kept in memory in the tab only for the single load or the duration of the export run, sent only back to the same first-party origin (chatgpt.com or chat.openai.com) to list and fetch conversations, then dropped when the export finishes, is cancelled or fails. Never stored, never returned to the popup, never sent to the developer.
- **Web history** — narrow scope: the extension reads the list of the user's own ChatGPT conversations (titles, dates, ids) and conversation URLs from the ChatGPT site, processes them locally only so the user can choose what to export, and includes them in the export. It does not read browser history or the tab list, and nothing is sent to the developer.

Leave unticked, with the reasoning:
- **Personally identifiable information** — the extension does not look for or extract identity data. A conversation can contain arbitrary user text, but it is handled only as part of "Personal communications" above, and the exported file also contains the conversation URL (a page address on the same site, covered by Website content). Nothing is separately collected.
- **Health information, Financial and payment information** — not targeted; any such content a user typed is only handled as part of the conversation above.
- **Location** — not accessed.
- **User activity** — no clicks, keystrokes or usage are monitored or logged.

Statements to make:
- Nothing is sent to the developer or to any third party; the only network requests go to the same first-party origin the page is on.
- Data is not sold or transferred to third parties.
- Data is not used or transferred for purposes unrelated to the single purpose.
- Data is not used or transferred to determine creditworthiness or for lending.

Certifications (check all three; all true) — these are the Limited Use statements:
  - I do not sell or transfer user data to third parties, outside of the approved use cases.
  - I do not use or transfer user data for purposes unrelated to the item's single purpose.
  - I do not use or transfer user data to determine creditworthiness or for lending purposes.

- **Privacy policy URL:** https://github.com/yanmad27/ai-chat-exporter/blob/main/PRIVACY.md
- **Remote code:** No.
