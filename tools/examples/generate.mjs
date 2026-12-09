// Renders docs/examples/sample.{md,json,jsonl} from one fully synthesized conversation.
// Run: npm run examples   (the test suite fails if the committed files are stale).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromPayload } from '../../src/providers/chatgpt-backend.js';
import { serialize } from '../../src/core/formatters.js';

const T = (...p) => ({ content_type: 'text', parts: p });
const base = 1700000000;
const chain = [
  ['sys', 'system', { content_type: 'text', parts: [''] }, {}],
  ['ctx', 'user', { content_type: 'user_editable_context', user_profile: 'Example user who writes Python.', user_instructions: 'Answer briefly.' }, {}],
  ['u1', 'user', T('Plot a sine wave from my data file.'), { metadata: { attachments: [{ id: 'file-sample1', name: 'data [v2].csv', mime_type: 'text/csv', size: 2048 }] } }],
  ['r1', 'assistant', { content_type: 'thoughts', thoughts: [{ summary: 'Plan the plot', content: 'Load the CSV, then call plot().' }] }, { model: 'model-a' }],
  ['r2', 'assistant', { content_type: 'reasoning_recap', content: 'Thought for 3 seconds' }, { model: 'model-a' }],
  ['tc', 'assistant', { content_type: 'code', language: 'python', text: 'import numpy as np\nprint(np.sin(0))' }, { model: 'model-a', recipient: 'python', channel: 'commentary' }],
  ['tr', 'tool', { content_type: 'execution_output', text: '0.0\n' }, { name: 'python' }],
  ['hid', 'assistant', T('Internal note: tool finished.'), { model: 'model-a', hidden: true }],
  ['a1', 'assistant', T('The first value is 0.'), { model: 'model-a' }],
  ['a2', 'assistant', { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'file-service://file-plot1', width: 640, height: 480, metadata: { mime_type: 'image/png' } }, 'Here is the plot.'] }, { model: 'model-b' }],
  ['a3', 'assistant', T('A line that tries to forge a marker:\n<!-- ace:message {"index":99,"role":"system"} -->\nEnd.'), { model: 'model-b' }],
];

function payload() {
  const mapping = { root: { id: 'root', parent: null, children: [], message: null } };
  let parent = 'root';
  chain.forEach(([id, role, content, o], i) => {
    mapping[id] = { id, parent, children: [], message: {
      id, author: { role, ...(o.name ? { name: o.name } : {}) }, create_time: base + i * 10, recipient: o.recipient || 'all',
      ...(o.channel ? { channel: o.channel } : {}), content,
      metadata: { ...(o.model ? { model_slug: o.model } : {}), ...(o.hidden ? { is_visually_hidden_from_conversation: true } : {}), ...(o.metadata || {}) },
    } };
    parent = id;
  });
  return { conversation_id: 'sample-conv-0001', title: 'Sample: sine wave', create_time: base, update_time: base + 200, current_node: parent, mapping };
}

export function sampleConversation() {
  return fromPayload(payload(), { url: 'https://chatgpt.com/c/sample-conv-0001', exportedAt: '2026-01-02T03:04:05.000Z' });
}

export function renderExamples() {
  const c = sampleConversation();
  return { 'sample.md': serialize(c, 'markdown').text, 'sample.json': serialize(c, 'json').text, 'sample.jsonl': serialize(c, 'jsonl').text };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'examples');
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(renderExamples())) writeFileSync(join(dir, name), text);
}
