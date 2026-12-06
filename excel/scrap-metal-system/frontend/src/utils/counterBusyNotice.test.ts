import { describe, it, expect } from 'vitest';
import { resolveCounterBusyNotice, describeCounterBusyNotice } from './counterBusyNotice';
import { jaJP } from '../i18n/locales/ja-JP';

/**
 * 「その iPad は別の客の接客中」と断られたとき、操作員に<b>出口</b>を渡す判断（大王 2026-09-20）。
 *
 * <p>大王の原話:「我知道现在就只有一个iPad他这个单进程的单线程的……我可能我光看标签我就不知道
 * 是哪个标签现在之内利用这个摄像头利用这个客户 OCR 系统……是不是应该加一个这样的连接按钮
 * 一点就到那个正在利用这个摄像头 OCR 系统的页面去了」</p>
 */
describe('resolveCounterBusyNotice', () => {
  const now = new Date('2026-09-20T15:30:00+09:00');

  it('占めているタブがこの画面に在れば、そこへ跳べると答える', () => {
    const notice = resolveCounterBusyNotice({
      live: { pcTabKey: 'tab-A', plateNo: '123', operatorName: '真',
              since: '2026-09-20T15:25:00' },
      openTabIds: ['tab-A', 'tab-B'],
      currentTabId: 'tab-B',
      now,
    });

    expect(notice).toEqual({ kind: 'JUMP', tabKey: 'tab-A', plateNo: '123', sinceMinutes: 5 });
  });

  /**
   * 🔴 押しても何も起きない釦を出さない（memory: `guard-must-offer-an-exit`）。
   * 別の PC・別の窓から起こされた受付は、こちらの手元にタブとして存在しない。
   */
  it('占めているタブが手元に無ければ、跳ばせずに「誰が・どの車号で・いつから」を答える', () => {
    const notice = resolveCounterBusyNotice({
      live: { pcTabKey: 'tab-他PC', plateNo: '123', operatorName: '花子',
              since: '2026-09-20T15:12:00' },
      openTabIds: ['tab-A', 'tab-B'],
      currentTabId: 'tab-B',
      now,
    });

    expect(notice).toEqual({ kind: 'ELSEWHERE', operatorName: '花子', plateNo: '123',
                             sinceMinutes: 18 });
  });

  /**
   * 🔴 自分自身へ跳ばせない。この伝票タブが既に iPad を持っているのに釦が押せてしまった便
   * （受付の拾い直しが落ちた・{@code SlipForm} の useEffect は catch で黙る）。
   * 「車号 123 の接客中」とだけ言うと、123 は<b>目の前のこの伝票</b>なので意味が通らない。
   */
  it('占めているのがこのタブ自身なら、跳ばずに「この伝票が使っている」と答える', () => {
    const notice = resolveCounterBusyNotice({
      live: { pcTabKey: 'tab-B', plateNo: '123', operatorName: '真',
              since: '2026-09-20T15:29:00' },
      openTabIds: ['tab-A', 'tab-B'],
      currentTabId: 'tab-B',
      now,
    });

    expect(notice).toEqual({ kind: 'SELF', plateNo: '123', sinceMinutes: 1 });
  });

  /**
   * 🔴 断る理由が「人が使っている」でないときは、何も足さない（後端の一文をそのまま出す）。
   * 離線した iPad を前に「○○さんが使用中」と出すと、電源を入れるべき人が他人を探しに行く。
   */
  it('占用者が判らなければ何も足さない（後端の断り文をそのまま出す）', () => {
    for (const live of [null, undefined]) {
      expect(resolveCounterBusyNotice({ live, openTabIds: ['tab-A'], currentTabId: 'tab-A', now }))
        .toEqual({ kind: 'PLAIN' });
    }
  });

  it('古い受付で pc_tab_key が空なら、跳ばせずに誰が使っているかだけ答える', () => {
    const notice = resolveCounterBusyNotice({
      live: { pcTabKey: null, plateNo: '123', operatorName: '真', since: null },
      openTabIds: ['tab-A'],
      currentTabId: 'tab-A',
      now,
    });

    expect(notice).toEqual({ kind: 'ELSEWHERE', operatorName: '真', plateNo: '123',
                             sinceMinutes: null });
  });

  /** 時刻に時間帯が付いていない（後端は JST の naive な値を返す）。UTC と読み違えると 9 時間ずれる */
  it('時間帯の無い時刻を JST として読む —— UTC と読むと「540 分前」になる', () => {
    const notice = resolveCounterBusyNotice({
      live: { pcTabKey: 'tab-A', plateNo: null, operatorName: null,
              since: '2026-09-20T15:00:00' },
      openTabIds: ['tab-A'],
      currentTabId: 'tab-B',
      now,
    });

    expect(notice).toEqual({ kind: 'JUMP', tabKey: 'tab-A', plateNo: null, sinceMinutes: 30 });
  });
});

describe('describeCounterBusyNotice', () => {
  /** 本物の文言表で確かめる —— 鍵の綴り違いをここで捕まえる */
  const t = (key: string, params?: Record<string, string | number>) => {
    const table = jaJP as Record<string, string>;
    const raw = table[key];
    if (raw == null) throw new Error(`未定義の文言キー: ${key}`);
    return raw.replace(/\{(\w+)\}/g, (_, k) => String(params?.[k] ?? `{${k}}`));
  };
  const REFUSAL = 'この受付端末は 車号 123 のお客様 の接客中です。先に「一時中断」を押すか、完了させてください';

  it('跳べるときは釦の文字に車号が入る。後端の断り文は捨てない', () => {
    const face = describeCounterBusyNotice(
      { kind: 'JUMP', tabKey: 'tab-A', plateNo: '123', sinceMinutes: 5 }, REFUSAL, t as never);

    expect(face.jumpTo).toBe('tab-A');
    expect(face.actionLabel).toBe('車号 123 のタブへ');
    expect(face.message).toContain('一時中断');   // 後端の出口を消していない
    expect(face.message).toContain('5 分前から');
  });

  it('手元に無いときは釦を出さず、誰が使っているかを足す', () => {
    const face = describeCounterBusyNotice(
      { kind: 'ELSEWHERE', operatorName: '花子', plateNo: '123', sinceMinutes: 18 },
      REFUSAL, t as never);

    expect(face.jumpTo).toBeNull();
    expect(face.actionLabel).toBeNull();
    expect(face.message).toContain('花子');
    expect(face.message).toContain('18 分前から');
  });

  /** 🔴 「車号 123 の接客中」と言われても、その 123 は目の前のこの伝票 */
  it('自分自身のときは後端の断り文を使わず、出口を言い直す', () => {
    const face = describeCounterBusyNotice(
      { kind: 'SELF', plateNo: '123', sinceMinutes: 1 }, REFUSAL, t as never);

    expect(face.message).not.toContain('車号 123 のお客様 の接客中');
    expect(face.message).toContain('一時中断');   // 出口は必ず在る
    expect(face.jumpTo).toBeNull();
  });

  it('占用者が判らなければ後端の一文をそのまま出す（何も足さない）', () => {
    const face = describeCounterBusyNotice({ kind: 'PLAIN' }, REFUSAL, t as never);

    expect(face).toEqual({ message: REFUSAL, jumpTo: null, actionLabel: null });
  });
});
