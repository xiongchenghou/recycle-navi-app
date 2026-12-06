import { describe, expect, it } from 'vitest';
import {
  SIGN_BOX_DEMO_DELAY_MS, SIGN_BOX_DEMO_TOTAL_MS, SIGN_BOX_DEMO_WRITE_MS, SIGN_GUIDE_ENTER, SIGN_LINE_KEY, SIGN_MINI_BASELINE_Y, SIGN_MINI_GLYPH_H,
  SIGN_MINI_TOTAL_MS, SIGN_MINI_W, SIGN_MINI_WRITE, SIGN_NUDGE_MS,
  signDemoTotalMs, signGuideEnter, signGuideReduce, signLinePhase, signMiniFit, signMiniPlace, type SignGuideEvent, type SignGuideState,
} from './counterSignMiniDemo';
import { buildSignNameGeometry, signNameSchedule } from './counterSignNameDemo';

/* 署名頁の案内 A（D 草稿 AHmg1BUZx5oQRxmDovgBJu・大王 2026-10-30）。ペンの小窓は 2026-10-27 の形のまま */
describe('counterSignMiniDemo', () => {
  const geo = buildSignNameGeometry();
  const run = (...events: SignGuideEvent[]) => events.reduce<SignGuideState>(signGuideReduce, SIGN_GUIDE_ENTER);

  it('🔴 ペンの小窓は一回 4.0 秒・枠の中の指のお手本は 0.3 秒で書き始め 1.8 秒で書き、2.9 秒で消える（A v2）・8 秒で案内を強める', () => {
    expect(SIGN_MINI_TOTAL_MS).toBe(4000);
    expect([SIGN_BOX_DEMO_DELAY_MS, SIGN_BOX_DEMO_WRITE_MS, SIGN_BOX_DEMO_TOTAL_MS]).toEqual([300, 1800, 2900]);
    expect(SIGN_BOX_DEMO_DELAY_MS + SIGN_BOX_DEMO_WRITE_MS).toBeLessThan(SIGN_BOX_DEMO_TOTAL_MS);
    expect(signDemoTotalMs('finger')).toBe(SIGN_BOX_DEMO_TOTAL_MS);
    expect(signDemoTotalMs('pen')).toBe(SIGN_MINI_TOTAL_MS);
    expect(SIGN_NUDGE_MS).toBe(8000);
  });

  it('書く 3.1 秒に 45 画が収まり、どの画も一画の最短より長い', () => {
    const sch = signNameSchedule(geo, SIGN_MINI_WRITE);
    const last = sch[sch.length - 1];
    expect(last.startMs + last.durMs).toBeCloseTo(SIGN_MINI_WRITE.writeMs, 6);
    sch.forEach(s => expect(s.durMs).toBeGreaterThan(SIGN_MINI_WRITE.strokeBaseMs));
  });

  it('字は高さ 52・左右中央・下端は小窓の下線', () => {
    const { k, ox, oy } = signMiniFit(geo);
    const xs = geo.flatMap(s => s.pts.map(p => ox + p[0] * k));
    const ys = geo.flatMap(s => s.pts.map(p => oy + p[1] * k));
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(SIGN_MINI_GLYPH_H, 6);
    expect(Math.max(...ys)).toBeCloseTo(SIGN_MINI_BASELINE_Y, 6);
    expect(Math.min(...xs)).toBeCloseTo(SIGN_MINI_W - Math.max(...xs), 6);
    expect(Math.min(...xs)).toBeGreaterThan(16);
  });

  it('🔴 熟客（familiarQuiet）は入場でお手本を流さない。押せば今までどおり流れる', () => {
    expect(signGuideEnter(false)).toEqual(SIGN_GUIDE_ENTER);
    const quiet = signGuideEnter(true);
    expect(quiet.demo).toBeNull();
    expect(signGuideReduce(quiet, { type: 'REPLAY', kind: 'pen' }).demo).toEqual({ kind: 'pen', seq: 2 });
  });

  it('🔴 入場で指のお手本が 1 回流れ、終われば外れる。次は自動で流れない', () => {
    expect(SIGN_GUIDE_ENTER.demo).toEqual({ kind: 'finger', seq: 1 });
    expect(SIGN_GUIDE_ENTER.inked).toBe(false);
    expect(SIGN_GUIDE_ENTER.nudge).toBe(false);
    expect(run({ type: 'DEMO_DONE', seq: 1 }).demo).toBeNull();
  });

  it('🔴 触れた瞬間: 枠の中の指のお手本は淡く消える途中（fading）へ、ペンの小窓はすぐ外す', () => {
    expect(run({ type: 'TOUCH' }).demo).toEqual({ kind: 'finger', seq: 1, fading: true });
    const fading = run({ type: 'TOUCH' });
    expect(signGuideReduce(fading, { type: 'DEMO_DONE', seq: 1 }).demo).toBeNull();
    const pen = run({ type: 'DEMO_DONE', seq: 1 }, { type: 'REPLAY', kind: 'pen' }, { type: 'TOUCH' });
    expect(pen.demo).toBeNull();
    expect(pen.inked).toBe(true);
  });

  it('🔴 8 秒は一画も無い間だけ: 書けば消え、書いている間は来ても無視、書き直して 0 画なら数え直す', () => {
    const nudged = run({ type: 'NUDGE' });
    expect(nudged.nudge).toBe(true);
    const touched = signGuideReduce(nudged, { type: 'TOUCH' });
    expect(touched.nudge).toBe(false);
    expect(signGuideReduce(touched, { type: 'NUDGE' }).nudge).toBe(false);
    const cleared = signGuideReduce(touched, { type: 'CLEAR' });
    expect(cleared).toMatchObject({ inked: false, nudge: false });
    // 書き直しでお手本を流し直さない（消えかけの物はそのまま時刻で外れる）
    expect(cleared.demo).toBe(touched.demo);
    // 合図が出ている最中に書き直しても、合図は消して 8 秒を数え直す（#1221 A 意見）
    expect(signGuideReduce(nudged, { type: 'CLEAR' }).nudge).toBe(false);
  });

  it('「お手本を見る」は指・「ペンでも書けます」はペンで頭から。前の回の終わりは今の回を閉じない', () => {
    const s = run({ type: 'DEMO_DONE', seq: 1 }, { type: 'REPLAY', kind: 'pen' });
    expect(s.demo).toEqual({ kind: 'pen', seq: 2 });
    const again = signGuideReduce(s, { type: 'REPLAY', kind: 'finger' });
    expect(again.demo).toEqual({ kind: 'finger', seq: 3 });
    expect(signGuideReduce(again, { type: 'DEMO_DONE', seq: 2 }).demo).toEqual({ kind: 'finger', seq: 3 });
    // 書いてある間に押しても流れる（淡く消える途中ではない）
    const inkedReplay = run({ type: 'TOUCH' }, { type: 'DEMO_DONE', seq: 1 }, { type: 'REPLAY', kind: 'finger' });
    expect(inkedReplay.demo).toEqual({ kind: 'finger', seq: 2 });
  });

  it('🔴 大字の段: 入った→8 秒書かない→書いている→手が止まった。0 画へ戻れば入った段へ', () => {
    expect(signLinePhase({ inked: false, nudge: false }, false)).toBe('enter');
    expect(signLinePhase({ inked: false, nudge: true }, false)).toBe('nudge');
    expect(signLinePhase({ inked: true, nudge: false }, false)).toBe('writing');
    expect(signLinePhase({ inked: true, nudge: false }, true)).toBe('done');
    // 合図が点いたまま 0 画へ戻っても「書き終えた」段は出さない
    expect(signLinePhase({ inked: false, nudge: false }, true)).toBe('enter');
    expect(Object.values(SIGN_LINE_KEY)).toEqual([
      'counterTablet.sign.lineEnter', 'counterTablet.sign.lineNudge', 'counterTablet.sign.lineWriting', 'counterTablet.sign.lineDone',
    ]);
  });

  it('🔴 小窓は枠の上辺の中央の上・矢印の 10px を空ける・画面の外へはみ出さない（iPad 1180×820 の実寸 2026-10-27）', () => {
    // 実測: 枠 x=140 y=248 幅 900 → 小窓 425,122（内容域 overflow:auto の上端 138 より上 —— 画面の座標で置く）
    expect(signMiniPlace({ left: 140, top: 248, width: 900 }, 1180)).toEqual({ left: 425, top: 122 });
    // 上が詰まっていても画面の上端から 8px
    expect(signMiniPlace({ left: 140, top: 60, width: 900 }, 1180).top).toBe(8);
    // 左右も画面の内側
    expect(signMiniPlace({ left: -400, top: 248, width: 300 }, 1180).left).toBe(8);
    expect(signMiniPlace({ left: 1000, top: 248, width: 600 }, 1180).left).toBe(1180 - 330 - 8);
  });
});
