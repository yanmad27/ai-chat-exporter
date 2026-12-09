# Export format, schema v1

AI Chat Exporter writes three formats from one canonical conversation model: **Markdown**, **JSON** and **JSONL**. The same conversation and the same `exportedAt` always produce byte-identical output, whether exported singly or inside a bulk zip. Examples: [`docs/examples/`](examples/) (regenerate with `npm run examples`).

| Format | Extension | MIME | Intended reader |
| --- | --- | --- | --- |
| `markdown` | `.md` | `text/markdown` | people and agents; machine-splittable |
| `json` | `.json` | `application/json` | pipelines; the complete model |
| `jsonl` | `.jsonl` | `application/x-ndjson` | chat-style streaming, one message per line |

## Conversation model

```
Conversation {
  schemaVersion: 1,
  provider: "chatgpt",
  source: "backend" | "dom",     // dom = reduced fidelity (no ids, times, models, typed parts)
  id: string|null, title: string, url: string,
  model: string|null,            // model of the LAST assistant message with a known model
  models: string[],              // distinct models, first-appearance order
  createdAt: string|null, updatedAt: string|null,   // ISO 8601 UTC
  exportedAt: string,
  messages: Message[]
}
Message {
  index: number,                 // 0-based position in the exported list
  id: string|null,
  role: "system" | "user" | "assistant" | "tool",
  type: "message" | "context" | "tool_call" | "tool_result" | "reasoning",
  author: { role: string, name: string|null },   // raw author role; name e.g. the tool
  recipient: string|null,        // null when addressed to the user
  channel: string|null,
  hidden: boolean,               // not shown in the original conversation view
  createdAt: string|null, model: string|null,
  parts: Part[],
  content: string                // plain-text rendering of parts (see below)
}
```

Messages are never merged: consecutive assistant messages stay separate. Hidden, system, tool and reasoning messages are included and flagged; **consumers decide what to feed to a model** (filter on `type` and `hidden`).

### Parts

| `type` | Fields |
| --- | --- |
| `text` | `text` |
| `code` | `language` (string\|null), `text` |
| `execution_output` | `text` |
| `reasoning` | `summary` (string\|null), `text`; full reasoning entry |
| `reasoning_summary` | `text`; a recap, **not** the full reasoning |
| `context` | `name` (`user_profile`, `user_instructions`, `model_context`, `system`), `text` |
| `image` | `id`, `mimeType`, `width`, `height` (each nullable); no URL is ever stored |
| `attachment` | `id`, `name`, `mimeType`, `size` (each nullable); no URL is ever stored |
| `unsupported` | `contentType` (`/^[a-z0-9_]{1,40}$/` or `unknown`); name only, no raw data |

`content` joins the parts with blank lines: text, reasoning and context as their text; code and execution output fenced; `[image]`; `[attachment: name]`; `[unsupported: type]`.

### Type and role mapping (backend)

- user/assistant text, multimodal_text, code → `message`; an assistant message with a recipient other than `all` → `tool_call`.
- author role `tool` → role `tool`, type `tool_result` (author name kept).
- `thoughts` → `reasoning` (one `reasoning` part per entry); `reasoning_recap` → `reasoning` with a `reasoning_summary` part.
- `user_editable_context` / `model_editable_context` and non-empty system text → role `system`, type `context`.
- A message with zero parts after normalization (for example the empty root system message) is dropped.

## JSON

The model above, pretty-printed (2 spaces), trailing newline. Keys are in a fixed order with `schemaVersion` first. Output is built from an explicit allowlist: unknown fields never appear, and `diagnostics` is never emitted. U+007F–U+009F, U+2028, U+2029 and U+FEFF are written as `\uXXXX` escapes.

## JSONL

One JSON object per message, one per line, each ending in `\n`. No metadata line. Keys, in order:

`role`, `content`, `type`, `schemaVersion`, `conversationId`, `index`, `id`, `name` (author name), `recipient`, `channel`, `hidden`, `createdAt`, `model`, `parts`.

`role` is mapped: context/system messages → `system`; tool results → `tool`; reasoning → `assistant` (with `type: "reasoning"`); otherwise the model role. This is **chat-style, not directly submittable to any specific API**. Filter by `type` and `hidden`, and decide yourself whether system, context or reasoning lines go to another model. U+2028, U+2029 and U+0085 are escaped, so splitting on any line terminator is safe.

## Markdown

```
---
schema: "ai-chat-exporter/conversation"
schemaVersion: 1
id: ... title: ... url: ... provider: ... source: ... model: ... models: [...]
created: ... updated: ... exported: ... messages: <count>
---

# Title

<!-- ace:message {...} -->
## User

body
```

**Frontmatter** is YAML. Every string is a double-quoted JSON-escaped scalar (U+007F–U+009F, U+2028, U+2029 and U+FEFF are `\u` escapes); unknown values are `null`; `models` is a flow sequence of such strings; `messages` is the count.

**Message marker.** Every message starts with one single-line marker followed by a human heading:

```
^<!-- ace:message (\{.*\}) -->$        (multiline; group 1 is JSON)
```

The JSON has `index`, `role`, `type`, `id`, `createdAt`, `model`, `hidden`, and `name` / `recipient` / `channel` only when non-null. Inside the JSON payload every `-`, `<` and `>` is written as `\u002d`, `\u003c`, `\u003e`; the surrounding `<!--` and `-->` are the only delimiters, so the payload itself can never contain `--`, `-->` or `<!--`. To split a document, match the regex above with the `m` flag; the text between markers is that message's body.

**Neutralization rule.** In every message body, any line (fenced code and indented code included) containing `<!--` followed by optional whitespace and `ace:` (case-insensitive) has that `<!--` rewritten to `<\!--`. Content can therefore never produce a line that matches the marker pattern. The rewrite applies to the Markdown output only (inside prose, code and output blocks alike); JSON and JSONL keep the original text. Other HTML comments are left alone. Unclosed code fences are closed at the end of the part, and lines that look like role headings (`## User`, `## Assistant`, `## System`, `## Tool`) outside fences get their first `#` escaped.

**Headings** are for humans: `User`, `Assistant`, `System (context)`, `Assistant (reasoning)`, `Assistant (tool call to <recipient>)`, `Tool (<name>) (tool result)`; hidden messages add ` [hidden]` and a `> **Hidden message**` note.

**Part rendering.** code: fenced with its language. execution_output: `**Execution output**` then a fence. reasoning: `<details>` with summary `Reasoning[: summary]`. reasoning_summary: `<details>` with summary `Reasoning summary (not the full reasoning)`. context: `**Context: name**`. image / attachment: a single italic metadata line. unsupported: `*Unsupported content: type*`.

**Inline values.** Every untrusted inline value (attachment names, context names, tool/author names, recipients, ids, MIME types, the title heading) is rendered as an inline code span, using a backtick fence longer than any backtick run inside it and padded with spaces when it starts or ends with a backtick. Control characters, line separators and bidi controls (U+202A to U+202E, U+2066 to U+2069, U+200E/F, U+061C) are stripped and whitespace is collapsed first, so a crafted name cannot become a link, autolink or heading, or reorder text. Reasoning summaries inside `<summary>` are HTML-escaped (`&`, `<`, `>`), and `<details`, `</details`, `<summary`, `</summary` inside reasoning bodies are rewritten to `&lt;...` so they cannot close or open the block.

**Normalization.** In Markdown, CRLF and lone CR become LF in every string before rendering (so heading and fence guards see real lines); JSON and JSONL keep the original text. In all three formats unpaired UTF-16 surrogates are replaced by U+FFFD. The role-heading guard is case-insensitive (`## user` is escaped too). Non-string values in text fields become `null` and non-finite numbers become `null`. A message whose `content` is not a string gets `content` synthesized by rendering its parts in order (text, context, reasoning summary and reasoning (its text, else its summary) as text, code and execution output as fenced blocks, `[image]`, `[attachment: name]`, `[unsupported: type]`) joined by blank lines; with no parts it is `''`.

`source: dom` conversations use the same structure: the conversation `id` comes from the URL, message `id`s, times and models are null, and each message has a single text part.

## Bulk export

Zip entries are the same bytes as a single export of that conversation, named `<title>-<local date>.<ext>`. `index.json` has `generated`, `format`, `schemaVersion` and a `conversations` list; `index.md` repeats `Format` and `Schema version`.

## Versioning

`schemaVersion` is an integer. Within a version, fields and part types may be **added** (consumers must ignore unknown keys and treat unknown part types like `unsupported`); fields are never renamed, removed or re-typed. Any breaking change increments `schemaVersion`, which appears in the JSON, every JSONL line, the Markdown frontmatter and the bulk index.

## Fields not verified against the live ChatGPT payload

Only `text`, `multimodal_text` and `code` messages, titles, ids and the branch walk are verified. Everything else is parsed **tolerantly** (a missing or mistyped field is skipped or null, never an error) from these assumed shapes:

- Payload: `conversation_id` (string), `title`, `create_time` / `update_time` (epoch seconds), `current_node`, `mapping[id].parent` and `.message`.
- Message: `id`, `create_time` (epoch seconds), `author.role` (system/user/assistant/tool), `author.name`, `recipient` (`all` or absent = none), `channel`, `metadata.model_slug`, `metadata.is_visually_hidden_from_conversation` (any truthy value hides), `metadata.attachments[]` with `id`, `name`, `mime_type`, `size`.
- Content: `image_asset_pointer` parts (`asset_pointer` using `file-service://` or `sediment://`, `width`, `height`, `metadata.mime_type`); `code` (`text`, `language`); `execution_output` (`text`); `thoughts` (`thoughts[]` of `{summary, content}`); `reasoning_recap` (`content`); `user_editable_context` (`user_profile`, `user_instructions`); `model_editable_context` (`model_set_context`); `tether_quote` and `tether_browsing_display` under a tool author (`text`).
- Any other content type becomes an `unsupported` part with its name only.

Free-form strings are sanitized: names (`author.name`, `recipient`, `channel`, `model`) must match `/^[\w.:-]{1,64}$/`, MIME types `/^[\w.+-]{1,64}\/[\w.+-]{1,128}$/`, asset ids `/^[\w.-]{1,128}$/`; attachment names have control characters stripped and are capped at 255 characters; failures become `null`.
