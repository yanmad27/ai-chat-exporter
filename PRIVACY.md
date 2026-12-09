# Privacy Policy — AI Chat Exporter

Effective date: 2026-12-09 (updated 2026-12-09 to describe multi-select export and hidden context in exports)

AI Chat Exporter is a Chrome extension that exports ChatGPT conversations you choose, the one open in your browser or several you select, to Markdown, JSON or JSONL files. This policy describes exactly what it does with data.

## Summary

- The developer collects **nothing**. There are no servers, no analytics, no telemetry, no accounts and no advertising.
- Conversation content, conversation titles and your session token are processed **locally in your browser**. They never leave your device except in requests to the ChatGPT origin you are signed into.
- The only network requests the extension makes go **back to the same ChatGPT site the page is already on** (`https://chatgpt.com` or `https://chat.openai.com`), using your existing signed-in session. Nothing is sent to any other host.
- The export is a **file you download** to your own computer (one Markdown, JSON or JSONL file, or a ZIP).

## What the extension does

When you click the extension icon on a ChatGPT page (any page on `https://chatgpt.com` or `https://chat.openai.com`, not only a conversation), the extension injects its script into the active tab (using the `activeTab` and `scripting` permissions, only after your click) and asks it whether a bulk export is already running, so the popup can reattach to it. That check makes no network request, and on other sites nothing is injected. Requests are made only when you open the conversation list or choose an export. The script makes read-only `GET` requests to the origin of the tab you are on, using your existing session (`credentials: 'same-origin'`, as the page itself would send). Redirects are refused (`redirect: 'error'`).

**Single export** (the open conversation):

1. `/api/auth/session` to obtain a short-lived access token.
2. `/backend-api/conversation/<id>` for the open conversation, sending that token back to the same origin.
3. If that fails, the extension falls back to reading the conversation text from the page's DOM.
4. The result is converted to Markdown, JSON or JSONL in the popup and saved through a normal browser download.

**Multi-select (bulk) export** (conversations you select in a list):

1. `/api/auth/session` to obtain the access token.
2. `/backend-api/conversations?offset=…&limit=28&order=updated` to list your conversations (ids, titles and dates) so you can choose which to export. A page of the list is fetched when you open the select view and each time you ask for more.
3. `/backend-api/conversation/<id>` once for each conversation you selected, one at a time, with a pause of about 500 ms between conversations and a back-off (honouring `Retry-After`) when ChatGPT answers with a rate-limit or server error.
4. The selected conversations are converted in the tab and packed into a single ZIP (one file per conversation plus `index.md` and `index.json`), which is saved through a normal browser download.

A bulk export runs inside the tab (in the extension's isolated content-script environment), so it keeps going if you close the popup. Reloading, closing or leaving the tab (a full page navigation) destroys the job and its data, and no ZIP is produced. While the page stays open, a partial ZIP of what was already exported is produced if you cancel or the export stops early (for example on an authentication or size-limit error), provided at least one conversation was exported. A single export is converted and downloaded in the popup.

Progress messages from the tab to the popup contain only counts, conversation ids, status metadata (job id, revision, state, archive filename, whether a re-download is available) and error codes. They never contain titles, conversation content or tokens. The conversation list (including titles) is returned to the popup only so it can show it to you.

## Data handling

| Data | Where it goes | Stored? |
|---|---|---|
| Conversation content (messages, title, URL, export time) | Processed in your browser; written only to the file or ZIP you download | Not stored by the extension (see "Temporary memory" below) |
| Conversation list (ids, titles, dates) | Fetched from the ChatGPT origin you are on, shown in the popup, used to build the ZIP index | Not stored |
| Session access token | Single export: held in a local variable for that one load. Listing: fetched for each list page, then dropped. Bulk export: held in memory in the tab only while the export runs (if ChatGPT rejects it with a 401, each list or conversation request is retried once with a refreshed token; a single export has no such refresh), then dropped when the export finishes, is cancelled or fails. Sent only to the same ChatGPT origin | Never stored, logged, shown, returned to the popup or sent anywhere else |
| Settings / preferences | The extension has none | Nothing is saved in `chrome.storage`, cookies, localStorage or elsewhere |

### Temporary memory

After a bulk export, the finished ZIP is kept in the tab's memory for up to 10 minutes so you can use "Download again". It is discarded sooner if you dismiss the result, start a new export, or reload or navigate away from the tab. Each download uses a short-lived object URL that is revoked after about 5 seconds. The download link is briefly present in the page's DOM, so scripts of the ChatGPT page itself could in principle observe it; the extension cannot prevent that. Nothing is written to extension storage or to disk other than the file you download.

### Limits

A bulk export covers up to 500 conversations and a 200 MiB archive. The list shows what ChatGPT's history endpoint returns; it may not include Project or GPT conversations, archived conversations or other workspaces.

The extension does not sell, share, transfer or transmit your data to the developer or any third party. It does not use remote code; all code ships inside the extension package.

The downloaded file contains your conversation text. It may also include context that is present in the conversation data the site already returns for that conversation (custom instructions, memory, system text, tool results, reasoning summaries). Each message is labelled by type, and messages the site marks as hidden are flagged `hidden`. The extension makes no additional request to obtain it, and this does not change where data goes: it is written only to the local file you download. Once saved, it is yours to handle; protect it as you would any sensitive document.

## Permissions

- `activeTab` and `scripting`: run the exporter (including a multi-select export) in the tab you are using, only after you click the icon.
- No host permissions are requested. No `downloads` permission: the file downloads like any normal page download.

## Not affiliated

AI Chat Exporter is an independent project and is not affiliated with, endorsed by, or sponsored by OpenAI or ChatGPT. Names are used only to describe compatibility.

## Changes

Changes to this policy will be committed to this file in the public repository; the effective date above will be updated.

## Contact

Questions or concerns: open an issue at https://github.com/yanmad27/ai-chat-exporter/issues
