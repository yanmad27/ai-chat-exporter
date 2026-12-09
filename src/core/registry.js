import { chatgpt } from '../providers/chatgpt.js';

/**
 * Provider contract:
 * Conversation model v1:
 * @typedef {{type:'text', text:string}|{type:'code', language:string|null, text:string}|{type:'execution_output', text:string}
 *   |{type:'reasoning', summary:string|null, text:string}|{type:'reasoning_summary', text:string}|{type:'context', name:string, text:string}
 *   |{type:'image', id:string|null, mimeType:string|null, width:number|null, height:number|null}
 *   |{type:'attachment', id:string|null, name:string|null, mimeType:string|null, size:number|null}
 *   |{type:'unsupported', contentType:string}} Part
 * @typedef {{index:number, id:string|null, role:'system'|'user'|'assistant'|'tool', type:'message'|'context'|'tool_call'|'tool_result'|'reasoning',
 *   author:{role:string, name:string|null}, recipient:string|null, channel:string|null, hidden:boolean, createdAt:string|null,
 *   model:string|null, parts:Part[], content:string}} Message  `content` is a plain-text compatibility rendering of `parts`.
 * @typedef {{schemaVersion:1, provider:string, source:'backend'|'dom', id:string|null, title:string, url:string, model:string|null,
 *   models:string[], createdAt:string|null, updatedAt:string|null, exportedAt:string, messages:Message[]}} Conversation
 * @typedef {{id:string, title:string, createTime:string|null, updateTime:string|null}} ConversationSummary
 * @typedef {{list:(o:{offset?:number, limit?:number, signal?:AbortSignal})=>Promise<{items:ConversationSummary[], nextOffset:number|null}>,
 *   load:(id:string, o?:{signal?:AbortSignal})=>Promise<Conversation>, close:()=>void}} BulkSession
 * Errors thrown by a session carry a string `code` (e.g. 'auth', 'http-429', 'list-bad-payload');
 * HTTP errors also carry `status` and `retryAfter` (raw header). Sessions never retry 429/5xx.
 * @typedef {{matchesOrigin:(url:string)=>boolean, createSession:(location:{href:string}, o:{fetch?:typeof fetch, signal?:AbortSignal})=>BulkSession}} BulkCapability
 * @typedef {{id:string, displayName:string, matches:(url:string)=>boolean,
 *   extract:(document:Document, location:{href:string})=>Conversation, bulk?:BulkCapability}} Provider
 */

/** Register new adapters here. @type {Provider[]} */
export const providers = [chatgpt];

/** @param {string} url @returns {Provider|null} */
export function findProvider(url, list = providers) {
  return list.find((p) => { try { return p.matches(url); } catch { return false; } }) || null;
}

/** First provider with a bulk capability whose origin matches `url` (any path on the site). */
export function findBulkProvider(url, list = providers) {
  return list.find((p) => { try { return !!(p.bulk && p.bulk.matchesOrigin(url)); } catch { return false; } }) || null;
}
