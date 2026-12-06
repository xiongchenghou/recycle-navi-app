import { describe, expect, it } from 'vitest';
import { decodeScreenEvents, encodeScreenEvents } from './counterScreenCodec';

describe('OCR 画面中継の束の詰め替え', () => {
  const events = [{ type: 2, timestamp: 1, data: { text: '日本語の氏名 山田太郎' } }, { type: 3, timestamp: 2, data: {} }];

  it('gzip で詰めて同じ物に戻る（日本語も壊れない）', async () => {
    const enc = await encodeScreenEvents(events, true);
    expect(enc.encoding).toBe('gzip');
    expect(await decodeScreenEvents(enc.encoding, enc.payload)).toEqual(events);
  });

  it('CompressionStream が無い端末では素のまま送り identity と名乗る', async () => {
    const enc = await encodeScreenEvents(events, false);
    expect(enc.encoding).toBe('identity');
    expect(await decodeScreenEvents(enc.encoding, enc.payload)).toEqual(events);
  });

  it('大きな束（全体スナップショット相当）でも base64 の分割で落ちない', async () => {
    const big = [{ type: 2, timestamp: 1, data: { html: 'x'.repeat(500_000) } }];
    const enc = await encodeScreenEvents(big, true);
    expect(enc.payload.length).toBeLessThan(50_000);
    expect(await decodeScreenEvents(enc.encoding, enc.payload)).toEqual(big);
  });
});
