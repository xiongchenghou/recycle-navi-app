import { parseFieldReplyJson } from './fieldReplyJson.mjs';

// 品目選びの大分類（GET /field-agent/product-categories・field-product-categories/1・大王 11-01・裁定 162〔仮番〕を一部覆す）.
// The PC product board's categories, in its order: name + color only. Any other key fails the reply.
const fail = () => { throw new TypeError('field product categories: invalid reply'); };
const LIMIT = 64;
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    })) fail();
}

/** Decodes a parsed reply: categories in the server's order, each { name, color } (color '' or #rrggbb, lower case). */
export function decodeProductCategoriesReply(value) {
  exact(value, ['wireVersion', 'categories']);
  if (value.wireVersion !== 'field-product-categories/1') fail();
  const items = value.categories;
  if (!Array.isArray(items) || Object.getPrototypeOf(items) !== Array.prototype || items.length > LIMIT ||
    Reflect.ownKeys(items).length !== items.length + 1) fail();
  const seen = new Set();
  return Object.freeze(items.map(item => {
    exact(item, ['name', 'color']);
    const { name, color } = item;
    if (typeof name !== 'string' || !name || name.length > 50 || name !== name.trim() || seen.has(name)) fail();
    if (typeof color !== 'string' || !(color === '' || /^#[0-9a-f]{6}$/.test(color))) fail();
    seen.add(name);
    return Object.freeze({ name, color });
  }));
}

/**
 * Asks the backend for the product categories. deps: { apiBaseUrl, fetchImpl, credential: () => string | null }.
 * Resolves (never rejects) to { ok: true, categories } | { ok: false, status } | { aborted: true }.
 * status 0 = no credential / network failure / unreadable reply.
 */
export async function fetchProductCategories(deps, { signal } = {}) {
  if (signal?.aborted) return { aborted: true };
  const credential = deps.credential();
  if (typeof credential !== 'string' || !credential) return { ok: false, status: 0 };
  const api = new URL(deps.apiBaseUrl).origin;
  let response;
  try {
    response = await deps.fetchImpl(`${api}/api/field-agent/product-categories`, {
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
    const categories = decodeProductCategoriesReply(parseFieldReplyJson(await response.text()));
    return signal?.aborted ? { aborted: true } : { ok: true, categories };
  } catch {
    return signal?.aborted ? { aborted: true } : { ok: false, status: 0 };
  }
}
