/**
 * OCR 端末の画面中継（大王 2026-10-16）で送る rrweb の束を詰める／ほどく。
 *
 * <p>JSON のままだと全体スナップショットが数百 KB になるので gzip する（約 1/10）。
 * {@code CompressionStream} の無い古い Safari では素のまま送り、encoding で名乗る。
 * 後端は中身を見ずに保存し、観る側が同じ encoding でほどく。</p>
 */
export type ScreenEncoding = 'gzip' | 'identity';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: TransformStream<Uint8Array, Uint8Array>): Promise<Uint8Array> {
  const buf = await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream)).arrayBuffer();
  return new Uint8Array(buf);
}

export function canGzip(): boolean {
  return typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
}

export async function encodeScreenEvents(events: unknown[], useGzip = canGzip())
  : Promise<{ encoding: ScreenEncoding; payload: string }> {
  const raw = new TextEncoder().encode(JSON.stringify(events));
  if (!useGzip) return { encoding: 'identity', payload: toBase64(raw) };
  const gz = await pipe(raw, new CompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>);
  return { encoding: 'gzip', payload: toBase64(gz) };
}

export async function decodeScreenEvents<T = unknown>(encoding: string, payload: string): Promise<T[]> {
  let bytes = fromBase64(payload);
  if (encoding === 'gzip') {
    bytes = await pipe(bytes, new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>);
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as T[];
}
