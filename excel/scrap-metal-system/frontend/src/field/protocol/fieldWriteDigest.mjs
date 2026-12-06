import { fieldKernelDigestBytes } from './fieldKernelDigestBytes.mjs';
import { fieldProducerDigestBytes } from './fieldProducerDigestBytes.mjs';

// Byte source validates shape/binding; authentication remains the caller's responsibility.
// Native WebCrypto only: no retries, fallback hash, HTTP, storage or STAFF digest changes.
async function sha256(bytes, subtle) {
  if (!subtle || typeof subtle.digest !== 'function') throw new TypeError('field digest: provider unavailable');
  const result = await subtle.digest('SHA-256', bytes);
  if (!(result instanceof ArrayBuffer) || result.byteLength !== 32) throw new TypeError('field digest: invalid result');
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function fieldKernelDigest(kind, request, scope, { subtle = globalThis.crypto?.subtle } = {}) {
  const bytes = fieldKernelDigestBytes(kind, request, scope);
  return sha256(bytes, subtle);
}
export async function fieldProducerDigest(envelope, scope, { subtle = globalThis.crypto?.subtle } = {}) {
  const bytes = fieldProducerDigestBytes(envelope, scope);
  return sha256(bytes, subtle);
}
