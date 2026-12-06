import { describe, it, expect, beforeEach } from 'vitest';
import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import { useSlipActionStore, createSlipActionSlice, slipActionPersistOptions } from './useSlipActionStore';

/**
 * 実行オプションのフラグ store の回帰テスト。
 *
 * <b>守りたいのは「チャネルを増やした日に、既存端末が黙って送らなくなる」形。</b>
 * 5 つ目のフラグ doSlack を足したので、toggle / setAll / reset の
 * どれか一箇所でも取りこぼすと、画面のトグルと実際に送る内容がずれる。
 * ずれてもエラーは出ないので、テストで固定しておかないと気づけない。
 *
 * <b>persist（localStorage への永続化）の再水和はここでは検証していない。</b>
 * このリポジトリの Vitest は node 環境で、localStorage の最小実装を差しても
 * zustand persist は水和せず（保存した doEmail:false が true のまま返る）、
 * store.persist API も生えない。確かめるには jsdom を足すことになるので、
 * 依存を増やさない方針を採った。
 * 代わりに<b>実ブラウザで確認済み</b> — doSlack を持たない 4 キーだけの
 * 古い localStorage が残った状態で伝票入力を開き、実行オプションに
 * Slack が ON で出ることを目視した（zustand persist の既定マージが
 * 浅い {...初期値, ...保存値} なので、保存に無いキーは初期値が残る）。
 */

const flags = () => useSlipActionStore.getState();

beforeEach(() => {
  useSlipActionStore.getState().reset();
});

describe('useSlipActionStore', () => {
  it('既定は全チャネル ON（Slack を含む）・伝票ごとのメールだけ OFF（10-18）', () => {
    expect(flags().doPrint).toBe(true);
    expect(flags().doEmail).toBe(false);
    expect(flags().doLine).toBe(true);
    expect(flags().doSlack).toBe(true);
    expect(flags().doLedger).toBe(true);
  });

  it('toggle は対象キーだけを反転する', () => {
    useSlipActionStore.getState().toggle('doSlack');

    expect(flags().doSlack).toBe(false);
    expect(flags().doLine).toBe(true);
    expect(flags().doEmail).toBe(false);
    expect(flags().doPrint).toBe(true);
    expect(flags().doLedger).toBe(true);
  });

  it('全OFF は Slack も巻き込む（送信し忘れではなく明示的な OFF）', () => {
    useSlipActionStore.getState().setAll({
      doPrint: false, doEmail: false, doLine: false, doSlack: false, doLedger: false,
    });

    expect(flags().doSlack).toBe(false);
    expect(Object.values({
      p: flags().doPrint, e: flags().doEmail, l: flags().doLine,
      s: flags().doSlack, g: flags().doLedger,
    })).toEqual([false, false, false, false, false]);
  });

  it('全ON は Slack も戻す', () => {
    useSlipActionStore.getState().setAll({
      doPrint: false, doEmail: false, doLine: false, doSlack: false, doLedger: false,
    });
    useSlipActionStore.getState().setAll({
      doPrint: true, doEmail: true, doLine: true, doSlack: true, doLedger: true,
    });

    expect(flags().doSlack).toBe(true);
  });

  it('reset は Slack を含めて既定へ戻す（実行後に既定へ戻る導線）', () => {
    useSlipActionStore.getState().toggle('doSlack');
    useSlipActionStore.getState().toggle('doEmail');

    useSlipActionStore.getState().reset();

    expect(flags().doSlack).toBe(true);
    expect(flags().doEmail).toBe(false);
  });
});

/**
 * 端末に残った旧版（version 0・旧既定 doEmail=true）の保存値を再水和する。
 * node 環境には localStorage が無いので、本番と同じ persist 設定に記憶域だけ差して確かめる。
 */
describe('useSlipActionStore persist の移行（v0 → v1）', () => {
  const memoryStorage = (seed: Record<string, string>): StateStorage => {
    const box = { ...seed };
    return {
      getItem: (k) => box[k] ?? null,
      setItem: (k, v) => { box[k] = v; },
      removeItem: (k) => { delete box[k]; },
    };
  };

  it('version 0 の doEmail=true は再水和で false になり、他のフラグは保存値のまま', async () => {
    const saved = JSON.stringify({
      state: { doPrint: false, doEmail: true, doLine: false, doSlack: true, doLedger: true, doSaleRecord: true },
      version: 0,
    });
    const store = create<ReturnType<typeof useSlipActionStore.getState>>()(
      persist(createSlipActionSlice, {
        ...slipActionPersistOptions,
        storage: createJSONStorage(() => memoryStorage({ [slipActionPersistOptions.name]: saved })),
        skipHydration: true,
      })
    );

    await store.persist.rehydrate();

    expect(store.getState().doEmail).toBe(false);
    expect(store.getState().doPrint).toBe(false);
    expect(store.getState().doLine).toBe(false);
  });

  it('version 1 の保存値は移行を通らず、明示的に入れた doEmail=true を残す', async () => {
    const saved = JSON.stringify({ state: { doEmail: true }, version: 1 });
    const store = create<ReturnType<typeof useSlipActionStore.getState>>()(
      persist(createSlipActionSlice, {
        ...slipActionPersistOptions,
        storage: createJSONStorage(() => memoryStorage({ [slipActionPersistOptions.name]: saved })),
        skipHydration: true,
      })
    );

    await store.persist.rehydrate();

    expect(store.getState().doEmail).toBe(true);
  });
});
