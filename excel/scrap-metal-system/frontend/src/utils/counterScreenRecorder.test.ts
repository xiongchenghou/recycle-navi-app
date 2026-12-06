import { describe, expect, it, vi } from 'vitest';
import { ScreenChunker, newPageId } from './counterScreenRecorder';
import { decodeScreenEvents } from './counterScreenCodec';
import type { ScreenChunkIn } from '../api/counterScreen';

describe('OCR 画面の束ね役', () => {
  it('溜めた事象を 1 束で送り、seq を 1 つ進め、全体スナップショットの有無を名乗る', async () => {
    const sent: ScreenChunkIn[] = [];
    const c = new ScreenChunker('p1', async (x) => { sent.push(x); }, () => {});
    c.push({ type: 4, timestamp: 10 });
    c.push({ type: 2, timestamp: 11 });
    await c.flush();
    c.push({ type: 3, timestamp: 12 });
    await c.flush();
    expect(sent.map((s) => [s.seq, s.hasFullSnapshot, s.firstTs, s.lastTs])).toEqual([[0, true, 10, 11], [1, false, 12, 12]]);
    expect(await decodeScreenEvents(sent[0].encoding, sent[0].payload)).toEqual([{ type: 4, timestamp: 10 }, { type: 2, timestamp: 11 }]);
  });

  it('空なら送らない', async () => {
    const send = vi.fn(async () => {});
    await new ScreenChunker('p', send, () => {}).flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('送れなかった束は捨てず、次回に順番を保って同じ seq で送り直す', async () => {
    const sent: ScreenChunkIn[] = [];
    let fail = true;
    const c = new ScreenChunker('p', async (x) => { if (fail) throw new Error('offline'); sent.push(x); }, () => {});
    c.push({ type: 2, timestamp: 1 });
    await c.flush();
    expect(c.pending).toBe(1);
    c.push({ type: 3, timestamp: 2 });
    fail = false;
    await c.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].seq).toBe(0);
    expect(await decodeScreenEvents(sent[0].encoding, sent[0].payload)).toEqual([{ type: 2, timestamp: 1 }, { type: 3, timestamp: 2 }]);
  });

  it('長い断線で溜まりすぎたら捨てて全体スナップショットを取り直させる', () => {
    const snap = vi.fn();
    const c = new ScreenChunker('p', async () => {}, snap, 3);
    for (let i = 0; i < 4; i++) c.push({ type: 3, timestamp: i });
    expect(c.pending).toBe(0);
    expect(snap).toHaveBeenCalledTimes(1);
  });

  it('送信中に重ねて flush しない（順番が入れ替わらない）', async () => {
    let release: () => void = () => {};
    const send = vi.fn(() => new Promise<void>((r) => { release = r; }));
    const c = new ScreenChunker('p', send, () => {});
    c.push({ type: 2, timestamp: 1 });
    const first = c.flush();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    c.push({ type: 3, timestamp: 2 });
    await c.flush();
    expect(send).toHaveBeenCalledTimes(1);
    release();
    await first;
    const second = c.flush();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    release();
    await second;
    expect((send.mock.calls[1] as unknown as [{ seq: number }])[0].seq).toBe(1);
  });

  it('pageId は UUID の形', () => {
    expect(newPageId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('後端が「録らなくてよい」と答えたら', () => {
  it('溜めを捨て、onStop を呼ぶ（送り直さない）', async () => {
    const onStop = vi.fn();
    const c = new ScreenChunker('p', async () => ({ record: false, state: 'FULL' as const }), () => {}, 5000, onStop);
    c.push({ type: 2, timestamp: 1 });
    await c.flush();
    c.push({ type: 3, timestamp: 2 });
    expect(onStop).toHaveBeenCalledWith({ record: false, state: 'FULL' });
  });
});
