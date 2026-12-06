import { describe, expect, it } from 'vitest';
import { AgentError } from '../jobs/errors';
import { isJpeg, parseJpegInfo } from './jpegInfo';

/** 最小限の JPEG を組み立てる（画素データは要らない。マーカー構造だけ見る）。 */
function jpeg(opts: { sofMarker: number; width: number; height: number; components: number; lead?: Buffer }) {
  const sof = Buffer.alloc(2 + 2 + 1 + 2 + 2 + 1 + opts.components * 3);
  let o = 0;
  sof.writeUInt8(0xff, o++);
  sof.writeUInt8(opts.sofMarker, o++);
  sof.writeUInt16BE(sof.length - 2, o);
  o += 2;
  sof.writeUInt8(8, o++); // precision
  sof.writeUInt16BE(opts.height, o);
  o += 2;
  sof.writeUInt16BE(opts.width, o);
  o += 2;
  sof.writeUInt8(opts.components, o++);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), // SOI
    opts.lead ?? Buffer.alloc(0),
    sof,
    Buffer.from([0xff, 0xda, 0x00, 0x02]), // SOS
  ]);
}

/** APP0/JFIF セグメント: 実機の JPEG は必ず SOF より前に何か挟んでいる。 */
const app0 = Buffer.concat([
  Buffer.from([0xff, 0xe0, 0x00, 0x10]),
  Buffer.from('JFIF\0', 'latin1'),
  Buffer.alloc(9),
]);

describe('parseJpegInfo', () => {
  it('reads a baseline SOF0 image', () => {
    const info = parseJpegInfo(
      jpeg({ sofMarker: 0xc0, width: 1181, height: 827, components: 3, lead: app0 })
    );
    expect(info).toEqual({ width: 1181, height: 827, components: 3, progressive: false });
  });

  it('reads a progressive SOF2 image', () => {
    const info = parseJpegInfo(jpeg({ sofMarker: 0xc2, width: 640, height: 480, components: 3 }));
    expect(info).toEqual({ width: 640, height: 480, components: 3, progressive: true });
  });

  it('reads a greyscale image (1 component)', () => {
    const info = parseJpegInfo(jpeg({ sofMarker: 0xc1, width: 100, height: 50, components: 1 }));
    expect(info.components).toBe(1);
  });

  it('skips 0xFF fill bytes between markers', () => {
    const padded = jpeg({
      sofMarker: 0xc0,
      width: 10,
      height: 20,
      components: 3,
      lead: Buffer.from([0xff, 0xff, 0xff]),
    });
    expect(parseJpegInfo(padded).width).toBe(10);
  });

  // 「ドライバが BMP を返した」を掴むための門。wia-scan.ps1 側の検査を素通りしても、ここで止まる。
  it('rejects a BMP with invalid_image', () => {
    const bmp = Buffer.concat([Buffer.from('BM', 'latin1'), Buffer.alloc(100)]);
    expect(isJpeg(bmp)).toBe(false);
    try {
      parseJpegInfo(bmp);
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(AgentError);
      expect((e as AgentError).code).toBe('invalid_image');
    }
  });

  it('rejects truncated data', () => {
    const full = jpeg({ sofMarker: 0xc0, width: 100, height: 100, components: 3 });
    expect(() => parseJpegInfo(full.subarray(0, 6))).toThrowError(AgentError);
  });

  it('rejects an empty buffer', () => {
    expect(() => parseJpegInfo(Buffer.alloc(0))).toThrowError(AgentError);
  });

  it('rejects a JPEG with no SOF segment at all', () => {
    const noSof = Buffer.concat([Buffer.from([0xff, 0xd8]), app0, Buffer.from([0xff, 0xd9])]);
    expect(() => parseJpegInfo(noSof)).toThrowError(AgentError);
  });

  it('isJpeg only checks the SOI magic', () => {
    expect(isJpeg(Buffer.from([0xff, 0xd8, 0x00]))).toBe(true);
    expect(isJpeg(Buffer.from([0xff]))).toBe(false);
  });
});
