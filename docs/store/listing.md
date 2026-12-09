# Chrome Web Store listing — AI Chat Exporter

Copy these into the Developer Dashboard (Store listing and Privacy tabs).

## Name
AI Chat Exporter

## Short description (max 132 characters)
```
Export the open ChatGPT conversation to Markdown or JSON. Runs locally in your browser; nothing is sent to us.
```
(110 characters.)

## Long description
```
AI Chat Exporter saves the conversation you have open to a Markdown or JSON file on your computer.

How it works
• Open a conversation on chatgpt.com (or chat.openai.com).
• Click the extension icon.
• Choose Markdown or JSON. A file downloads.

Why you may like it
• Private by design: no accounts, no analytics, no servers. Nothing is sent to the developer.
• Local: the conversation is converted inside your browser and saved as a normal download.
• Minimal permissions: it only runs when you click the icon, on the tab you are using.
• Open source (MIT): https://github.com/yanmad27/ai-chat-exporter

Works with ChatGPT (chatgpt.com, chat.openai.com). To read the conversation, it makes requests to the same site you are already on, using your existing signed-in session, and sends nothing anywhere else.

AI Chat Exporter is an independent project and is not affiliated with, endorsed by, or sponsored by OpenAI or ChatGPT.

Privacy policy: https://github.com/yanmad27/ai-chat-exporter/blob/main/PRIVACY.md
```

## Category
Productivity (alternative: Tools).

## Language
English.

## Single purpose
Export the conversation open in the current tab to a Markdown or JSON file that the user downloads.

## Permission justifications

**activeTab** — Grants temporary access to the tab the user is on, only after they click the extension icon, so the exporter can run in that tab. Nothing runs in the background or on other tabs.

**scripting** — Used with `chrome.scripting.executeScript` to inject the bundled exporter script (`content.js`) into the active tab after the user clicks an export button, and to call its single entry point. Only packaged code is injected.

**Host / remote access** — The extension requests no host permissions. The injected script runs in the page and makes same-origin requests to the site the user is on, `https://chatgpt.com` or `https://chat.openai.com` (`/api/auth/session` and `/backend-api/conversation/<id>`), using the user's existing session, to read the conversation they asked to export. The access token is held in a local variable, sent only back to that same origin, and discarded. Requests use `credentials: 'same-origin'` and `redirect: 'error'`. No other host is contacted.

**Remote code** — Not used. All JavaScript is bundled in the package; nothing is fetched and executed, and there is no `eval`.

## Privacy practices tab (data-use disclosures)

Baseline: disclose the data types the extension handles, even though handling is purely local. Per Chrome's user-data FAQ (https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), reading page content and fetching it from a service counts as handling.

Tick these three:
- **Website content** — the conversation text is read from the page and from the site's own backend, processed locally, and written only to the file the user downloads.
- **Personal communications** — the conversation consists of the user's messages and the assistant's replies, handled the same way.
- **Authentication information** — the session access token is obtained from the site's `/api/auth/session`, kept in a local variable for one request, sent only back to the same first-party origin (chatgpt.com or chat.openai.com) to fetch the conversation, then discarded. Never stored, never sent to the developer.

Leave unticked, with the reasoning:
- **Personally identifiable information** — the extension does not look for or extract identity data. A conversation can contain arbitrary user text, but it is handled only as part of "Personal communications" above, and the exported file also contains the conversation URL (a page address on the same site, covered by Website content). Nothing is separately collected.
- **Health information, Financial and payment information** — not targeted; any such content a user typed is only handled as part of the conversation above.
- **Location** — not accessed.
- **Web history** — no history or tab list is read; only the single active tab the user clicked on. The URL of that tab appears in the export as noted above.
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
