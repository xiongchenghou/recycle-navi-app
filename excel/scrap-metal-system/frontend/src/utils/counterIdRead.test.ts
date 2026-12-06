import { describe, it, expect, vi } from 'vitest';
import { readForSession } from './counterIdRead';

/**
 * 🔴 iPad の換受付の競合（1.3 分診 e・1.7 の WIP 144a9beb を行為の試験で固める）。
 *
 * <p>読み取りは最長 48 秒待つ。その間に PC が取り消して次の客を同じ iPad へ送ると、
 * 画面は新しい客へ切り替わる。以前は遅れて戻った<b>前の客の読み取り</b>が、新しい客の確認頁へ
 * 氏名・住所を書き、{@code expectedIntakeId} を前の客の写しで上書きしていた（新しい客の読みが捨てられる）。
 * 客が「確認」を押すと、前の客の申告が新しい受付に載って台帳へ行く。</p>
 */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const FRAME = { cropped: true, imageBase64: 'AAAA', mime: 'image/jpeg' as const };

describe('readForSession —— 読み終えた時点で受付が替わっていたら何も渡さない', () => {
  it('🔴 A の読み取り中に B へ替わった → A の結果は STALE（B の画面へ書かない）・写しの番号も渡さない', async () => {
    let current = 'A';
    const read = deferred<{ status: string; name: string }>();
    const onUploaded = vi.fn();
    const pending = readForSession({
      isCurrent: () => current === 'A',
      fake: false,
      readFake: vi.fn(),
      capture: () => FRAME,
      readReal: async (_frame, uploaded) => {
        current = 'B';                 // 上げ終わった頃に PC が次の客を送った
        uploaded(101);                 // A の写しの番号が遅れて届く
        return read.promise;
      },
      onUploaded,
    });
    read.resolve({ status: 'DONE', name: '前の客' });

    await expect(pending).resolves.toEqual({ kind: 'STALE' });
    expect(onUploaded).not.toHaveBeenCalled();
  });

  it('🔴 読み取りが失敗して戻っても、替わっていれば STALE（B の画面を「置き直し」にしない）', async () => {
    let current = 'A';
    const pending = readForSession({
      isCurrent: () => current === 'A',
      fake: false,
      readFake: vi.fn(),
      capture: () => FRAME,
      readReal: async () => { current = 'B'; throw new Error('upload failed'); },
      onUploaded: vi.fn(),
    });
    await expect(pending).resolves.toEqual({ kind: 'STALE' });
  });

  it('🔴 模擬の読み取り（実機の無い机）でも同じ', async () => {
    let current = 'A';
    const pending = readForSession({
      isCurrent: () => current === 'A',
      fake: true,
      readFake: async () => { current = 'B'; return { name: '前の客' }; },
      capture: () => FRAME,
      readReal: vi.fn(),
      onUploaded: vi.fn(),
    });
    await expect(pending).resolves.toEqual({ kind: 'STALE' });
  });

  it('陽性対照: 替わっていなければ結果も写しの番号も渡す', async () => {
    const onUploaded = vi.fn();
    const out = await readForSession({
      isCurrent: () => true,
      fake: false,
      readFake: vi.fn(),
      capture: () => FRAME,
      readReal: async (_f, uploaded) => { uploaded(7); return { status: 'DONE', name: '今の客' }; },
      onUploaded,
    });
    expect(out).toEqual({ kind: 'READ', reading: { status: 'DONE', name: '今の客' } });
    expect(onUploaded).toHaveBeenCalledWith(7);
  });

  it('🔴 陽性対照: 映っていない（撮れない＝NO_IMAGE／切り抜けない＝NOT_CROPPED）なら NO_FRAME、上げる所で落ちたら FAILED', async () => {
    const base = { isCurrent: () => true, fake: false, readFake: vi.fn(), onUploaded: vi.fn() };
    await expect(readForSession({ ...base, capture: () => null, readReal: vi.fn() }))
      .resolves.toEqual({ kind: 'NO_FRAME', reason: 'NO_IMAGE' });
    await expect(readForSession({ ...base, capture: () => ({ ...FRAME, cropped: false }), readReal: vi.fn() }))
      .resolves.toEqual({ kind: 'NO_FRAME', reason: 'NOT_CROPPED' });
    await expect(readForSession({ ...base, capture: () => FRAME, readReal: async () => { throw new Error('x'); } }))
      .resolves.toEqual({ kind: 'FAILED' });
  });
});

describe('readForSession —— 撮影に時間がかかる便（光の間に探し直す）', () => {
  it('🔴 探している間に受付が替わったら上げない（STALE・readReal を呼ばない）', async () => {
    let current = 'A';
    const shot = deferred<typeof FRAME | null>();
    const readReal = vi.fn();
    const pending = readForSession({
      isCurrent: () => current === 'A',
      fake: false,
      readFake: vi.fn(),
      capture: () => shot.promise,
      readReal,
      onUploaded: vi.fn(),
    });
    current = 'B';
    shot.resolve(FRAME);
    await expect(pending).resolves.toEqual({ kind: 'STALE' });
    expect(readReal).not.toHaveBeenCalled();
  });

  it('🔴 撮影へ「まだこの受付か」を渡す（替わったら探すのを止めるため）', async () => {
    let current = 'A';
    // ⚠️ capture の中で expect しない —— 投げても readForSession の catch が飲み込んで緑になる
    const seen: boolean[] = [];
    const capture = vi.fn((keepGoing: () => boolean) => {
      seen.push(keepGoing());
      current = 'B';
      seen.push(keepGoing());
      return null;
    });
    await readForSession({
      isCurrent: () => current === 'A',
      fake: false,
      readFake: vi.fn(),
      capture,
      readReal: vi.fn(),
      onUploaded: vi.fn(),
    });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([true, false]);
  });
});
