import { agentError } from '../jobs/errors';

/**
 * JPEG の寸法だけを読む（純関数・依存ゼロ）。
 * 使い道は2つ:
 *   1. スキャン結果が本当に JPEG か（WIA ドライバが BMP を返す既知の事象を掴む）
 *   2. 寸法が要求した領域と ±20% 以内か（機器が ScanRegion を無視した事象を掴む）
 * 2 を持たないと、この不具合は「OCR の精度が悪い」という形で本番に届く。
 */
export interface JpegInfo {
  width: number;
  height: number;
  components: number;
  progressive: boolean;
}

/** ペイロードを持たないマーカー。 */
const STANDALONE = new Set([0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9]);

/** SOFn。0xC4(DHT) / 0xC8(JPG) / 0xCC(DAC) は SOF ではない。 */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const PROGRESSIVE = new Set([0xc2, 0xc6, 0xca, 0xce]);

export function isJpeg(buf: Buffer): boolean {
  return buf.length >= 2 && buf.readUInt8(0) === 0xff && buf.readUInt8(1) === 0xd8;
}

export function parseJpegInfo(buf: Buffer): JpegInfo {
  if (!isJpeg(buf)) {
    throw agentError('invalid_image', `not a jpeg (first bytes ${hexHead(buf)})`);
  }

  let i = 2;
  while (i < buf.length) {
    // マーカーの前には 0xFF の詰め物が任意個入りうる。
    if (buf.readUInt8(i) !== 0xff) {
      i++;
      continue;
    }
    while (i < buf.length && buf.readUInt8(i) === 0xff) i++;
    if (i >= buf.length) break;
    const marker = buf.readUInt8(i);
    i++;

    if (STANDALONE.has(marker)) continue;
    if (i + 2 > buf.length) {
      throw agentError('invalid_image', `truncated at marker 0x${marker.toString(16)}`);
    }
    const segLength = buf.readUInt16BE(i);
    if (segLength < 2 || i + segLength > buf.length) {
      throw agentError('invalid_image', `truncated segment 0x${marker.toString(16)} len=${segLength}`);
    }

    if (SOF.has(marker)) {
      // length(2) precision(1) height(2) width(2) components(1)
      if (segLength < 8) throw agentError('invalid_image', 'short SOF segment');
      const height = buf.readUInt16BE(i + 3);
      const width = buf.readUInt16BE(i + 5);
      const components = buf.readUInt8(i + 7);
      if (width === 0 || height === 0) throw agentError('invalid_image', 'zero-sized SOF');
      return { width, height, components, progressive: PROGRESSIVE.has(marker) };
    }

    // 0xDA(SOS) まで来たら以降は圧縮データ。SOF が無いまま来たら異常。
    if (marker === 0xda) break;
    i += segLength;
  }

  throw agentError('invalid_image', 'no SOF segment found');
}

function hexHead(buf: Buffer): string {
  return buf.subarray(0, 4).toString('hex');
}
