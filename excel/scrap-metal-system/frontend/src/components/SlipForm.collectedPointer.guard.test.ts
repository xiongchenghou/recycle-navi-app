import { describe, expect, it } from 'vitest';

const sources = import.meta.glob('./SlipForm.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const form = Object.values(sources)[0] ?? '';

/**
 * 🔴 P0（2026-10-07）: 収下済みなのに覚え（collectedCounterSessionIdRef）が空だと、伝票↔受付の結び付けが走らず
 * 署名の無い紙が出る。判断は純関数 `counterCollectedPointerRecoverable`（テスト済み）。ここは接線を固定する:
 * ①受付条の巡回（handleCounterSessionRead）②保存の門、の 2 か所で覚えを取り戻す。
 */
describe('SlipForm: 収下済みの覚えを取り戻す接線', () => {
  it('母数: 画面のソースを読めている', () => {
    expect(form.length).toBeGreaterThan(100_000);
    expect(form).toContain('collectedCounterSessionIdRef');
  });

  it('①巡回: 覚えが空・取り戻せる受付なら覚えを置き、収下の後処理（結び付け）をもう一度流す', () => {
    const at = form.indexOf('} else if (collectedCounterSessionIdRef.current !== s.id');
    expect(at).toBeGreaterThan(0);
    const body = form.slice(at, at + 1400);
    expect(body).toContain('counterCollectedPointerRecoverable(s, current, counterSessionDiscarded(s.id), collectedCounterSessionIdRef.current)');
    expect(body).toContain('collectedCounterSessionIdRef.current = s.id');
    expect(body).toContain('counterCollectedHandlerRef.current?.(s)');
  });

  it('②保存の門: 受付を読んだ直後、覚えが空なら取り戻せる受付の覚えを置く（身元の検査・結び付けの前）', () => {
    const at = form.indexOf('!collectedCounterSessionIdRef.current && currentTab');
    expect(at).toBeGreaterThan(0);
    expect(form.slice(at, at + 400)).toContain('counterCollectedPointerRecoverable(fresh, currentTab, counterSessionDiscarded(fresh.id), collectedCounterSessionIdRef.current)');
    const identityCheck = form.indexOf('const savedProfileId = savedProfileCurrent(savedProfileSessionRef.current,currentTab)');
    expect(at).toBeGreaterThan(identityCheck);
  });

  it('🔴 発布の照合用: 2 か所の復元に、打包後も残る breadcrumb の文字列リテラルが在る（関数名は圧縮され注釈は消える）', () => {
    expect(form).toContain("crumb('counter.pointer.recovered.poll'");
    expect(form).toContain("crumb('counter.pointer.recovered.save'");
    // それぞれ復元の分岐の中（覚えを置いた直後）にある
    const poll = form.indexOf("crumb('counter.pointer.recovered.poll'");
    expect(form.slice(poll - 200, poll)).toContain('collectedCounterSessionIdRef.current = s.id');
    const save = form.indexOf("crumb('counter.pointer.recovered.save'");
    expect(form.slice(save - 200, save)).toContain('collectedCounterSessionIdRef.current = fresh.id');
  });
});
