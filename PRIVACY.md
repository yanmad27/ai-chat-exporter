# Privacy Policy — AI Chat Exporter

Effective date: 2026-12-09

AI Chat Exporter is a Chrome extension that exports the conversation you have open in your browser to a Markdown or JSON file. This policy describes exactly what it does with data.

## Summary

- The developer collects **nothing**. There are no servers, no analytics, no telemetry, no accounts and no advertising.
- Conversation content and your session token are processed **locally in your browser**.
- The only network requests the extension makes go **back to the same ChatGPT site the page is already on** (`https://chatgpt.com` or `https://chat.openai.com`), using your existing signed-in session. Nothing is sent to any other host.
- The export is a **file you download** to your own computer.

## What the extension does

When you click the extension icon and choose Markdown or JSON, the extension runs a script in the active tab (using the `activeTab` and `scripting` permissions, only after your click). The script:

1. Makes two read-only requests to the origin of the tab you are on, `https://chatgpt.com` or `https://chat.openai.com`, using your existing session (same-origin, cookies as the page itself would send): one to `/api/auth/session` to obtain a short-lived access token, and one to `/backend-api/conversation/<id>` for the open conversation, sending that token back to the same origin. Redirects are refused.
2. If that fails, falls back to reading the conversation text from the page's DOM.
3. Converts the result to Markdown or JSON inside the popup and saves it through a normal browser download.

## Data handling

| Data | Where it goes | Stored? |
|---|---|---|
| Conversation content (messages, title, URL, export time) | Processed in your browser; written only to the file you download | Not stored by the extension |
| Session access token | Held in a local variable for one request, sent only to the same ChatGPT origin, then discarded | Never stored, logged or shown |
| Settings / preferences | The extension has none | Nothing is saved in `chrome.storage`, cookies, localStorage or elsewhere |

The extension does not sell, share, transfer or transmit your data to the developer or any third party. It does not use remote code; all code ships inside the extension package.

The downloaded file contains your conversation text. Once saved, it is yours to handle; protect it as you would any sensitive document.

## Permissions

- `activeTab` and `scripting`: run the exporter in the tab you are using, only after you click the icon.
- No host permissions are requested.

## Not affiliated

AI Chat Exporter is an independent project and is not affiliated with, endorsed by, or sponsored by OpenAI or ChatGPT. Names are used only to describe compatibility.

## Changes

Changes to this policy will be committed to this file in the public repository; the effective date above will be updated.

## Contact

Questions or concerns: open an issue at https://github.com/yanmad27/ai-chat-exporter/issues
