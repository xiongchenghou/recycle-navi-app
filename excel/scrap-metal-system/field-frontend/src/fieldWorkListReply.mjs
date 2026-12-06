import { parseFieldReplyJson } from './fieldReplyJson.mjs';

// Fixed3fa list only: no lease authority, token authentication, cross-page
// snapshot guarantee, call-number merging or business completion inference.
const encoder = new TextEncoder();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail = () => { throw new TypeError('field work list: invalid reply'); };
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    })) fail();
}
function text(value, max, required = false) {
  if (typeof value !== 'string' || (required && value === '')) fail();
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const low = value.charCodeAt(++i); if (!(low >= 0xdc00 && low <= 0xdfff)) fail();
    } else if (c >= 0xdc00 && c <= 0xdfff) fail();
  }
  if (encoder.encode(value).length > max) fail();
}
function opaque(value) {
  text(value, 1024, true);
  // Java Character.isWhitespace || isSpaceChar plus ISO-control exclusion.
  if (/^[\u0009-\u000d\u001c-\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/u.test(value) ||
    /[\u0000-\u001f\u007f-\u009f]/u.test(value) || ['__proto__', 'constructor', 'prototype'].includes(value)) fail();
}
function n(value) { if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) fail(); }
function date(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) fail();
  const [year, month, day] = value.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (month < 1 || month > 12 || day < 1 ||
    day > [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]) fail();
}
function dense(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > 100 ||
    Reflect.ownKeys(value).length !== value.length + 1) fail();
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) fail();
  }
}
function compare(a, b) {
  if (a.callDate !== b.callDate) return a.callDate < b.callDate ? -1 : 1;
  if (a.callNumber !== b.callNumber) return a.callNumber < b.callNumber ? -1 : 1;
  return a.workId < b.workId ? -1 : a.workId > b.workId ? 1 : 0;
}
const summaryKeys = ['workId', 'callDate', 'callNumber', 'plate', 'vehicleHint', 'lifecycle', 'epoch', 'seq'];
export function decodeFieldWorkListReply(value) {
  exact(value, ['wireVersion', 'kind', 'result']);
  if (value.wireVersion !== 'sw-wire/1' || value.kind !== 'list') fail();
  const r = value.result; exact(r, ['items', 'nextToken']); dense(r.items);
  if (r.nextToken !== null) { opaque(r.nextToken); if (!r.items.length) fail(); }
  const ids = new Set(); let previous = null;
  const items = r.items.map(item => {
    exact(item, summaryKeys);
    if (typeof item.workId !== 'string' || !uuid.test(item.workId) || ids.has(item.workId)) fail();
    ids.add(item.workId); date(item.callDate);
    for (const key of ['callNumber', 'epoch', 'seq']) n(item[key]);
    if (!['open', 'reviewing', 'final'].includes(item.lifecycle)) fail();
    exact(item.plate, ['number', 'region', 'class', 'kana']); text(item.plate.number, 32); // 空＝車番未入力（10-26 裁定 140）
    for (const key of ['region', 'class', 'kana']) if (item.plate[key] !== null) text(item.plate[key], 64, true);
    if (item.vehicleHint !== null) text(item.vehicleHint, 256);
    if (previous && compare(previous, item) >= 0) fail(); previous = item;
    const plate = Object.freeze({ number: item.plate.number, region: item.plate.region, class: item.plate.class, kana: item.plate.kana });
    return Object.freeze({ workId: item.workId, callDate: item.callDate, callNumber: item.callNumber,
      plate, vehicleHint: item.vehicleHint, lifecycle: item.lifecycle, epoch: item.epoch, seq: item.seq });
  });
  return Object.freeze({ items: Object.freeze(items), nextToken: r.nextToken });
}
export function decodeFieldWorkListReplyJson(text) {
  return decodeFieldWorkListReply(parseFieldReplyJson(text));
}
export function decodeFieldWorkListReplyBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > 262144) fail();
  // Retain BOM as text so the existing strict JSON parser decides it.
  return decodeFieldWorkListReplyJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
}
