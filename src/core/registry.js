import { chatgpt } from '../providers/chatgpt.js';

/**
 * Provider contract:
 * @typedef {{index:number, role:'user'|'assistant', content:string}} Message
 * @typedef {{provider:string, title:string, url:string, exportedAt:string, messages:Message[]}} Conversation
 * @typedef {{id:string, displayName:string, matches:(url:string)=>boolean,
 *   extract:(document:Document, location:{href:string})=>Conversation}} Provider
 */

/** Register new adapters here. @type {Provider[]} */
export const providers = [chatgpt];

/** @param {string} url @returns {Provider|null} */
export function findProvider(url, list = providers) {
  return list.find((p) => { try { return p.matches(url); } catch { return false; } }) || null;
}
