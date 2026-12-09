import { chatgpt } from '../providers/chatgpt.js';

/**
 * Provider contract:
 * @typedef {{index:number, role:'user'|'assistant', content:string}} Message
 * @typedef {{provider:string, title:string, url:string, exportedAt:string, messages:Message[]}} Conversation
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
