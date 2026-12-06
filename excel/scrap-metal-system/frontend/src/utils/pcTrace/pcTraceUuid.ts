/**
 * 軌跡用の UUID。crypto.randomUUID が無い環境（非セキュアな文脈の古いブラウザ等）でも、
 * 後端が受け付ける v4 形の UUID を返す。ここは例外を投げない（記録は営業を止めない）。
 */
export function pcTraceUuid(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  } catch { /* 下へ */ }
  const b = new Uint8Array(16);
  let filled = false;
  try {
    const c = globalThis.crypto;
    if (c && typeof c.getRandomValues === 'function') { c.getRandomValues(b); filled = true; }
  } catch { /* 下へ */ }
  if (!filled) for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
