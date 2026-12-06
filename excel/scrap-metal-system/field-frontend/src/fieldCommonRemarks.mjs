import { parseFieldReplyJson } from './fieldReplyJson.mjs';

// 備考の「よく使う備考」（GET /field-agent/remarks・field-common-remarks/1・大王 11-01 改動清单 第二版 第 6 条）.
// The same list as the PC slip remark ▼ (common_remarks, most used first): texts only, at most 12. Any other key fails the reply.
const fail = () => { throw new TypeError('field common remarks: invalid reply'); };
const LIMIT = 12;
const MAX_LENGTH = 255;

/** Decodes a parsed reply: remark texts in the server's order (trimmed, non-empty, unique). */
export function decodeCommonRemarksReply(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== 2 || ['wireVersion', 'remarks'].some(name => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    })) fail();
  if (value.wireVersion !== 'field-common-remarks/1') fail();
  const items = value.remarks;
  if (!Array.isArray(items) || Object.getPrototypeOf(items) !== Array.prototype || items.length > LIMIT ||
    Reflect.ownKeys(items).length !== items.length + 1) fail();
  const seen = new Set();
  return Object.freeze(items.map(text => {
    if (typeof text !== 'string' || !text || text.length > MAX_LENGTH || text !== text.trim() || seen.has(text)) fail();
    seen.add(text);
    return text;
  }));
}

/**
 * Asks the backend for the common remarks. deps: { apiBaseUrl, fetchImpl, credential: () => string | null }.
 * Resolves (never rejects) to { ok: true, remarks } | { ok: false, status } | { aborted: true }.
 * status 0 = no credential / network failure / unreadable reply.
 */
export async function fetchCommonRemarks(deps, { signal } = {}) {
  if (signal?.aborted) return { aborted: true };
  const credential = deps.credential();
  if (typeof credential !== 'string' || !credential) return { ok: false, status: 0 };
  const api = new URL(deps.apiBaseUrl).origin;
  let response;
  try {
    response = await deps.fetchImpl(`${api}/api/field-agent/remarks`, {
      method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json', 'X-Field-Key': credential },
      ...(signal ? { signal } : {}),
    });
  } catch {
    return signal?.aborted ? { aborted: true } : { ok: false, status: 0 };
  }
  if (response.status !== 200) {
    try { await response.body?.cancel(); } catch { /* status is the answer */ }
    return signal?.aborted ? { aborted: true } : { ok: false, status: response.status };
  }
  try {
    const remarks = decodeCommonRemarksReply(parseFieldReplyJson(await response.text()));
    return signal?.aborted ? { aborted: true } : { ok: true, remarks };
  } catch {
    return signal?.aborted ? { aborted: true } : { ok: false, status: 0 };
  }
}
