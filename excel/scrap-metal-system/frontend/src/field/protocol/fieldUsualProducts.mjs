import { parseFieldReplyJson } from './fieldReplyJson.mjs';

// この車のいつもの（GET /field-agent/usual-products・field-usual-products/1・裁定 162〔仮番〕・#1229）.
// productId + count only. Any other key (a name, an amount, a customer) fails the reply rather than being shown.
// field-usual-products/2 (asked with v=2・手套版の 12 格・大王 2026-11-10 Q1): the same two keys; the shop list is the
// small-scale products of the last 8 weeks and may carry 24 so that 12 buttons can be filled after the vehicle's own.
const fail = () => { throw new TypeError('field usual products: invalid reply'); };
const LIMITS = new Map([
  ['field-usual-products/1', Object.freeze({ vehicle: 6, shop: 6 })],
  ['field-usual-products/2', Object.freeze({ vehicle: 6, shop: 24 })],
]);
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    })) fail();
}
function list(items, limit) {
  if (!Array.isArray(items) || Object.getPrototypeOf(items) !== Array.prototype || items.length > limit ||
    Reflect.ownKeys(items).length !== items.length + 1) fail();
  const seen = new Set();
  return Object.freeze(items.map(item => {
    exact(item, ['productId', 'count']);
    const { productId, count } = item;
    if (typeof productId !== 'string' || !/^[0-9]{1,19}$/.test(productId) || seen.has(productId)) fail();
    if (!Number.isSafeInteger(count) || count < 1) fail();
    seen.add(productId);
    return Object.freeze({ productId, count });
  }));
}

/**
 * Decodes a parsed reply: { vehicle, shop }, distinct products in the server's order.
 * /1: each at most 6. /2: vehicle at most 6, shop at most 24.
 */
export function decodeUsualProductsReply(value) {
  exact(value, ['wireVersion', 'vehicle', 'shop']);
  const limits = LIMITS.get(value.wireVersion);
  if (!limits) fail();
  return Object.freeze({ vehicle: list(value.vehicle, limits.vehicle), shop: list(value.shop, limits.shop) });
}

/**
 * Asks the backend for the usual products of a vehicle number (1-4 digits). Anything else ("", "0", "あとで") asks
 * with no number, and the server then returns vehicle: [] and the shop's top products.
 * deps: { apiBaseUrl, fetchImpl, credential: () => string | null }.
 * version: 2 asks with v=2 (the /2 reply). A backend from before v=2 ignores it and answers /1, which is still read.
 * Resolves (never rejects) to { ok: true, number, vehicle, shop } | { ok: false, status } | { aborted: true }.
 * status 0 = no credential / network failure / unreadable reply.
 */
export async function fetchUsualProducts(deps, number, { signal, version } = {}) {
  const n = typeof number === 'string' && /^[0-9]{1,4}$/.test(number) && !/^0+$/.test(number) ? number : '';
  if (signal?.aborted) return { aborted: true };
  const credential = deps.credential();
  if (typeof credential !== 'string' || !credential) return { ok: false, status: 0 };
  const api = new URL(deps.apiBaseUrl).origin;
  let response;
  try {
    response = await deps.fetchImpl(`${api}/api/field-agent/usual-products?${new URLSearchParams(version === 2 ? { number: n, v: '2' } : { number: n })}`, {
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
    const { vehicle, shop } = decodeUsualProductsReply(parseFieldReplyJson(await response.text()));
    return signal?.aborted ? { aborted: true } : { ok: true, number: n, vehicle, shop };
  } catch {
    return signal?.aborted ? { aborted: true } : { ok: false, status: 0 };
  }
}
