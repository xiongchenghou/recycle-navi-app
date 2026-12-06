import { parseFieldReplyJson } from './fieldReplyJson.mjs';

// 車番候補（GET /field-agent/plate-candidates・field-plate-candidates/1・大王 2026-10-26 草稿 TgFsvkK2GsAzGiNu3hQWVG）.
// Plate parts only: number / region / class / kana. Any other key (a customer name, address, phone, id) fails the reply
// rather than being shown — the field tablet never shows customer data.
const fail = () => { throw new TypeError('field plate candidates: invalid reply'); };
const ITEM_KEYS = ['number', 'region', 'class', 'kana'];
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    })) fail();
}
function text(value, max) { if (typeof value !== 'string' || value.length > max) fail(); return value; }

/** Decodes a parsed reply for {@code number}. Every item must carry that same number (a stale or crossed reply fails). */
export function decodePlateCandidatesReply(value, number) {
  exact(value, ['wireVersion', 'items']);
  if (value.wireVersion !== 'field-plate-candidates/1') fail();
  const items = value.items;
  if (!Array.isArray(items) || Object.getPrototypeOf(items) !== Array.prototype || items.length > 8 ||
    Reflect.ownKeys(items).length !== items.length + 1) fail();
  const seen = new Set();
  return items.map(item => {
    exact(item, ITEM_KEYS);
    if (item.number !== number) fail();
    // Blank parts become null (the shape FieldPort.plateCandidates hands to the page, #1143).
    const out = { number, region: text(item.region, 32) || null, class: text(item.class, 8) || null, kana: text(item.kana, 4) || null };
    if (!out.region && !out.class && !out.kana) fail();
    const key = `${out.region}\u0000${out.class}\u0000${out.kana}`;
    if (seen.has(key)) fail();
    seen.add(key);
    return Object.freeze(out);
  });
}

/**
 * Asks the backend for the plate candidates of a settled number (1-4 digits; "" and "0" never ask).
 * deps: { apiBaseUrl, fetchImpl, credential: () => string | null }.
 * Resolves (never rejects) to { ok: true, items, number } | { ok: false, status } | { aborted: true }.
 * status 0 = no credential / network failure / unreadable reply.
 */
export async function fetchPlateCandidates(deps, number, { signal } = {}) {
  if (typeof number !== 'string' || !/^[0-9]{1,4}$/.test(number) || number === '0') return { ok: true, items: [], number };
  if (signal?.aborted) return { aborted: true };
  const credential = deps.credential();
  if (typeof credential !== 'string' || !credential) return { ok: false, status: 0 };
  const api = new URL(deps.apiBaseUrl).origin;
  let response;
  try {
    response = await deps.fetchImpl(`${api}/api/field-agent/plate-candidates?${new URLSearchParams({ number })}`, {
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
    const items = decodePlateCandidatesReply(parseFieldReplyJson(await response.text()), number);
    return signal?.aborted ? { aborted: true } : { ok: true, items, number };
  } catch {
    return signal?.aborted ? { aborted: true } : { ok: false, status: 0 };
  }
}
