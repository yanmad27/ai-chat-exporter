import { findProvider } from '../core/registry.js';

// Injected on demand by the popup (activeTab + scripting). Exposes one entry point.
globalThis.__aiChatExporter = {
  run() {
    const provider = findProvider(location.href);
    if (!provider) return { ok: false, error: 'This page is not a supported conversation.' };
    const conversation = provider.extract(document, location);
    if (!conversation.messages.length) return { ok: false, error: 'No messages found on this page.' };
    return { ok: true, conversation };
  },
};
