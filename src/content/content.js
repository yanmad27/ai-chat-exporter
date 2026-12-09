import { findProvider } from '../core/registry.js';

// Injected on demand by the popup (activeTab + scripting). Exposes one entry point (async).
globalThis.__aiChatExporter = {
  async run() {
    const provider = findProvider(location.href);
    if (!provider) return { ok: false, error: 'This page is not a supported conversation.' };
    const conversation = provider.load
      ? await provider.load(document, location, { fetch: globalThis.fetch.bind(globalThis) })
      : provider.extract(document, location);
    const diagnostics = conversation.diagnostics;
    if (!conversation.messages.length) {
      return { ok: false, error: 'No messages found. See README "Updating selectors" for the DOM probe.', diagnostics };
    }
    return { ok: true, conversation, diagnostics };
  },
};
