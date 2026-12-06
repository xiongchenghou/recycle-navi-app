import { parseFieldReplyJson } from './fieldReplyJson.mjs';

// Catalog page shape only. No token authentication, editing permission, financial
// interpretation, or guarantee that multiple pages share a database snapshot.
const fail = () => { throw new TypeError('field catalog: invalid reply'); };
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    })) fail();
}
function scalar(value) {
  if (typeof value !== 'string') fail();
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const low = value.charCodeAt(++i); if (!(low >= 0xdc00 && low <= 0xdfff)) fail();
    } else if (c >= 0xdc00 && c <= 0xdfff) fail();
  }
}
function nullableText(value) { if (value !== null) scalar(value); }
function positiveLong(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || value.length > 19 ||
    (value.length === 19 && value > '9223372036854775807')) fail();
  return BigInt(value);
}
function denseItems(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > 100 ||
    Reflect.ownKeys(value).length !== value.length + 1) fail();
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) fail();
  }
}
// Translated names (backend 1.3, V150 provisional): nameEn / nameVi / nameZh (null = show the Japanese name) and namesRevision,
// a hash of those three only (null when there are none). Kept out of masterRevision on purpose: a name change must not make a
// recorded reading dirty or send anything again.
const nameKeys = ['nameEn', 'nameVi', 'nameZh', 'namesRevision'];
const itemKeys = ['productId', 'name', 'categoryId', 'category', 'unitCode', 'unitState', 'defaultWeightDeductionRaw', 'masterRevision'];
export function decodeFieldCatalogReply(value) {
  exact(value, ['wireVersion', 'kind', 'result']);
  if (value.wireVersion !== 'field-catalog/1' || value.kind !== 'catalog') fail();
  const result = value.result; exact(result, ['items', 'nextToken']); denseItems(result.items);
  if (result.nextToken !== null) {
    scalar(result.nextToken);
    if (result.nextToken.length > 1024 || result.items.length === 0) fail();
  }
  let previous = 0n;
  const items = result.items.map(item => {
    // Optional translated names (absent until the backend ships them): display only.
    const keys = [...itemKeys, ...['defaultDustRateRaw', ...nameKeys].filter(key => item && Object.hasOwn(item, key))];
    exact(item, keys);
    if (Object.hasOwn(item, 'defaultDustRateRaw')) nullableText(item.defaultDustRateRaw);
    // Strict, as the backend writes them (#782): a name is null or 1–200 characters (code points; blanks come as null);
    // namesRevision is null (no names) or a SHA-256 hex. Any other key still refuses the whole reply.
    for (const key of ['nameEn', 'nameVi', 'nameZh']) if (Object.hasOwn(item, key) && item[key] !== null) {
      scalar(item[key]); const length = [...item[key]].length; if (length < 1 || length > 200) fail();
    }
    if (Object.hasOwn(item, 'namesRevision') && item.namesRevision !== null && (typeof item.namesRevision !== 'string' || !/^[0-9a-f]{64}$/.test(item.namesRevision))) fail();
    const id = positiveLong(item.productId); if (id <= previous) fail(); previous = id;
    for (const name of ['name', 'categoryId', 'category', 'unitCode', 'defaultWeightDeductionRaw']) nullableText(item[name]);
    if (item.unitState !== (item.unitCode === null ? 'UNRESOLVED' : 'RESOLVED') ||
      typeof item.masterRevision !== 'string' || !/^[0-9a-f]{64}$/.test(item.masterRevision)) fail();
    return Object.freeze(Object.fromEntries(keys.map(name => [name, item[name]])));
  });
  return Object.freeze({ items: Object.freeze(items), nextToken: result.nextToken });
}
export function decodeFieldCatalogReplyJson(text) {
  return decodeFieldCatalogReply(parseFieldReplyJson(text));
}
