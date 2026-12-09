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

The extension handles conversation content, but only locally and only to produce the file the user requests. Answers:

- **Does the extension collect or use any user data?** The form asks which categories you "collect". Since data is neither transmitted to the developer nor to third parties, the most accurate answers are below. If you prefer to be conservative, tick *Website content* and *Authentication information* as handled-locally-only; see the note.
  - Personally identifiable information: No
  - Health information: No
  - Financial and payment information: No
  - Authentication information: No (the session token is used transiently in-page and sent only back to the same site; never stored or sent to us). Conservative option: tick it.
  - Personal communications: No collection by the developer (conversation content is processed locally to create the user's file). Conservative option: tick it.
  - Location: No
  - Web history: No
  - User activity: No
  - Website content: No collection by the developer (page/conversation text is read locally to create the file). Conservative option: tick it.
- **Certifications (all three must be checked; all are true):**
  - I do not sell or transfer user data to third parties, outside of the approved use cases.
  - I do not use or transfer user data for purposes unrelated to the item's single purpose.
  - I do not use or transfer user data to determine creditworthiness or for lending purposes.
- **Privacy policy URL:** https://github.com/yanmad27/ai-chat-exporter/blob/main/PRIVACY.md
- **Remote code:** No.
