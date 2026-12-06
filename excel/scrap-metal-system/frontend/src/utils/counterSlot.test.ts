// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetCounterVoiceSwitchesForTest, setCounterVoiceDisabledCues } from './counterVoiceSwitches';
import {
  perkLotteryOnOf,
  slotDetailsCueDue, slotWaitActive,
  SLOT_CUE_EVENT, SLOT_NEAR_MISS_RATE, SLOT_SYMBOLS, emitSlotCue, markSlotPlayed, resetSlotPlayedForTest, slotDraftTotalToSend, slotFromDraw, slotPcNotice, slotPendingToPrize,
  slotAlreadyPlayed, slotEase, slotIsReach, slotPlayable, slotResultCue, slotResultText, slotCueOn, slotSfxCue, slotStopPosition,
  slotSymbolAt, slotTargets, slotTimeline,
  slotVisitRecordView,
} from './counterSlot';
import { jaJP } from '../i18n/locales/ja-JP';
import { enUS } from '../i18n/locales/en-US';
import { zhCN } from '../i18n/locales/zh-CN';

/** 決まった順に値を返す rand（使い切ったら最後の値） */
const seq = (...xs: number[]) => { let i = 0; return () => xs[Math.min(i++, xs.length - 1)]; };

/** 線形合同法（再現できる疑似乱数） */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

afterEach(() => resetSlotPlayedForTest());

describe('slotPlayable / slotFromDraw（抽選の応答だけを読む・display.waitSlot は来ない）', () => {
  it('OFF・欠け・知らない値は遊ばない（骨格の表のまま）', () => {
    expect(slotPlayable('OFF', 'NONE')).toBe(false);
    expect(slotPlayable(null, 'NONE')).toBe(false);
    expect(slotPlayable('MID', null)).toBe(false);
    expect(slotPlayable('UNDER_5K', 'NONE')).toBe(true);
    expect(slotFromDraw(null)).toBeNull();
    expect(slotFromDraw('MID')).toBeNull();
    expect(slotFromDraw({ drawId: null, tier: 'OFF', result: null })).toBeNull();
    expect(slotFromDraw({ tier: 'MID', result: 'JACKPOT' })).toBeNull();
    expect(slotFromDraw({ tier: 'HUGE', result: 'COLA' })).toBeNull();
    expect(slotFromDraw({})).toBeNull();
  });
  it('段と結果をそのまま渡す（外れも遊ぶ）', () => {
    expect(slotFromDraw({ drawId: 7, tier: 'MID', result: 'COLA', visitRecord: null })).toEqual({ tier: 'MID', result: 'COLA' });
    expect(slotFromDraw({ drawId: 8, tier: 'OVER_100K', result: 'NONE' })).toEqual({ tier: 'OVER_100K', result: 'NONE' });
    expect(slotFromDraw({ drawId: 9, tier: 'UNDER_5K', result: 'NORMAL' })).toEqual({ tier: 'UNDER_5K', result: 'NORMAL' });
  });
});

describe('slotVisitRecordView（裁定 150 の来店記録）', () => {
  const raw = { visitCount: 12, totalNetKg: 1890.4, truckCount: 5.4, kgPerTruck: 350, badges: ['VISIT_10', 'TRUCK_5'] };
  it('読めない形は null（欄を出さず機械だけ）', () => {
    for (const bad of [null, undefined, 'x', {}, { ...raw, visitCount: 0 }, { ...raw, visitCount: 1.5 },
      { ...raw, totalNetKg: '1890' }, { ...raw, truckCount: -1 }, { ...raw, truckCount: Number.NaN }]) {
      expect(slotVisitRecordView(bad)).toBeNull();
    }
  });
  it('端数は薄い 1 台・バッジは全 6 個で取った物だけ earned・次の回数バッジまで', () => {
    const v = slotVisitRecordView(raw)!;
    expect([v.visits, v.kg, v.trucks, v.fullTrucks, v.partTruck, v.moreTrucks]).toEqual([12, 1890.4, 5.4, 5, true, false]);
    expect(v.badges.map((b) => `${b.kind}${b.n}:${b.earned}`)).toEqual([
      'VISIT10:true', 'VISIT20:false', 'VISIT50:false', 'TRUCK5:true', 'TRUCK10:false', 'TRUCK30:false',
    ]);
    expect(v.nextVisitBadgeIn).toBe(8);
  });
  it('ちょうど N 台は薄い絵なし・0 台は絵なし', () => {
    expect(slotVisitRecordView({ ...raw, truckCount: 2 })).toMatchObject({ fullTrucks: 2, partTruck: false });
    expect(slotVisitRecordView({ ...raw, truckCount: 0 })).toMatchObject({ fullTrucks: 0, partTruck: false, moreTrucks: false });
  });
  it('絵は 16 席まで（ちょうど 16 は「…」なし・超えたら 15 台＋「…」で薄い絵なし）', () => {
    expect(slotVisitRecordView({ ...raw, truckCount: 16 })).toMatchObject({ fullTrucks: 16, partTruck: false, moreTrucks: false });
    expect(slotVisitRecordView({ ...raw, truckCount: 16.1 })).toMatchObject({ fullTrucks: 15, partTruck: false, moreTrucks: true });
    expect(slotVisitRecordView({ ...raw, truckCount: 45.3 })).toMatchObject({ fullTrucks: 15, partTruck: false, moreTrucks: true });
  });
  it('回数バッジを全部取ったら「次」は無い・ちょうどの回は次のバッジまで', () => {
    expect(slotVisitRecordView({ ...raw, visitCount: 50 })!.nextVisitBadgeIn).toBeNull();
    expect(slotVisitRecordView({ ...raw, visitCount: 10 })!.nextVisitBadgeIn).toBe(10);
    expect(slotVisitRecordView({ ...raw, visitCount: 1 })!.nextVisitBadgeIn).toBe(9);
  });
  it('🔴 金額の欄を持たない', () => {
    expect(Object.keys(slotVisitRecordView({ ...raw, totalYen: 99_000 })!).join()).not.toMatch(/yen|amount|price/i);
  });
});

describe('slotDraftTotalToSend（PC が抽く前の合計を送るか）', () => {
  it('変わったときだけ送る・円未満は切り捨て', () => {
    expect(slotDraftTotalToSend(70_000, null)).toBe(70_000);
    expect(slotDraftTotalToSend(70_000, 70_000)).toBeNull();
    expect(slotDraftTotalToSend(70_000.9, 69_000)).toBe(70_000);
  });
  it('最初の 0 は送らない・送った後の 0 は送る（全部消したのに前の大きい合計で抽かせない）', () => {
    expect(slotDraftTotalToSend(0, null)).toBeNull();
    expect(slotDraftTotalToSend(0, 70_000)).toBe(0);
  });
  it('控除で負になった合計も送る（後端が 0 に寄せる）・読めない値は送らない', () => {
    expect(slotDraftTotalToSend(-1_200, 3_000)).toBe(-1_200);
    expect(slotDraftTotalToSend(Number.NaN, 3_000)).toBeNull();
    expect(slotDraftTotalToSend(undefined, 3_000)).toBeNull();
  });
});

describe('slotPendingToPrize（PC 右上の札）', () => {
  it('名前 → 車番 → 空の順', () => {
    expect(slotPendingToPrize({ drawId: 1, customerName: ' 山田 ', plateNo: '1234', result: 'COLA' })).toEqual({ id: 1, name: '山田', result: 'COLA' });
    expect(slotPendingToPrize({ drawId: 2, customerName: null, plateNo: '1234', result: 'NORMAL' })).toEqual({ id: 2, name: '1234', result: 'NORMAL' });
    expect(slotPendingToPrize({ drawId: 3, result: 'NORMAL' })).toEqual({ id: 3, name: '', result: 'NORMAL' });
  });
});

describe('slotPcNotice（名前の無い客）', () => {
  it('名前があれば今までの文・空か空白だけなら「様」の無い文', () => {
    expect(slotPcNotice({ id: 1, name: '山田', result: 'COLA' })?.key).toBe('counterSlot.pc.cola');
    expect(slotPcNotice({ id: 2, name: '山田', result: 'NORMAL' })?.key).toBe('counterSlot.pc.normal');
    expect(slotPcNotice({ id: 3, name: '', result: 'COLA' })).toEqual({ key: 'counterSlot.pc.colaNoName', gold: true });
    expect(slotPcNotice({ id: 4, name: '  ', result: 'NORMAL' })).toEqual({ key: 'counterSlot.pc.normalNoName', gold: false });
    expect(slotPcNotice({ id: 5, name: '', result: 'NONE' })).toBeNull();
  });

  it('三言語とも {name} も「様」も持たない', () => {
    for (const dict of [jaJP, enUS, zhCN]) {
      for (const key of ['counterSlot.pc.normalNoName', 'counterSlot.pc.colaNoName'] as const) {
        expect(dict[key].length).toBeGreaterThan(0);
        expect(dict[key]).not.toMatch(/\{name\}|様/);
      }
    }
  });
});

describe('slotTargets（サーバの結果をどう見せるか・前端は抽かない）', () => {
  it('COLA は 3 列ともコーラ', () => {
    expect(slotTargets('COLA', seq(0.9))).toEqual(['cola', 'cola', 'cola']);
  });
  it('NORMAL は普通の 1 種で揃い、コーラにはならない', () => {
    for (const r of [0, 0.3, 0.6, 0.99]) {
      const t = slotTargets('NORMAL', seq(r));
      expect(t[0]).toBe(t[1]);
      expect(t[1]).toBe(t[2]);
      expect(t[0]).not.toBe('cola');
    }
  });
  it('外れは決して 3 つ揃わない・リーチは帯の隣で止まる', () => {
    const rand = lcg(7);
    for (let i = 0; i < 2000; i++) {
      const [a, b, c] = slotTargets('NONE', rand);
      expect(a === b && b === c).toBe(false);
      if (a === b) {
        const d = Math.abs(SLOT_SYMBOLS.indexOf(c) - SLOT_SYMBOLS.indexOf(a));
        expect([1, SLOT_SYMBOLS.length - 1]).toContain(d);
      }
    }
  });
  it('外れのリーチはおよそ 4 割（試玩頁 v5）', () => {
    const rand = lcg(42);
    let reach = 0;
    const n = 5000;
    for (let i = 0; i < n; i++) if (slotIsReach(slotTargets('NONE', rand))) reach++;
    expect(reach / n).toBeGreaterThan(SLOT_NEAR_MISS_RATE - 0.03);
    expect(reach / n).toBeLessThan(SLOT_NEAR_MISS_RATE + 0.03);
  });
  it('リーチを演じない外れは前 2 列も揃えない', () => {
    const t = slotTargets('NONE', seq(0.5, 0, 0, 0));
    expect(t[0]).not.toBe(t[1]);
  });
});

describe('slotTimeline（試玩頁 v5 の時刻）', () => {
  const at = (ev: ReturnType<typeof slotTimeline>, type: string) => ev.find((e) => e.type === type)?.at;
  it('リーチ無しの外れ: 0.55 秒で回り 1.85／2.45／3.05 秒で止まり、0.5 秒後に声', () => {
    const ev = slotTimeline(['tea', 'water', 'cola'], 'NONE');
    expect(at(ev, 'lever')).toBe(0);
    expect(at(ev, 'go')).toBe(550);
    expect(at(ev, 'stop0')).toBe(1850);
    expect(at(ev, 'stop1')).toBe(2450);
    expect(at(ev, 'reach')).toBeUndefined();
    expect(at(ev, 'stop2')).toBe(3050);
    expect(at(ev, 'result')).toBe(3050);
    expect(at(ev, 'resultCue')).toBe(3550);
    expect(at(ev, 'rest')).toBe(3650);
  });
  it('リーチ: 第 2 列と同時にリーチ、第 3 列は 2.6 秒かけて止まる・当たりの声は 0.8 秒後', () => {
    const ev = slotTimeline(['cola', 'cola', 'cola'], 'COLA');
    expect(at(ev, 'reach')).toBe(2450);
    expect(at(ev, 'stop2')).toBe(5050);
    expect(at(ev, 'resultCue')).toBe(5850);
    expect(at(ev, 'rest')).toBe(7450);
  });
  it('時刻順に並ぶ', () => {
    const ev = slotTimeline(['tea', 'tea', 'water'], 'NONE');
    expect(ev.map((e) => e.at)).toEqual([...ev.map((e) => e.at)].sort((a, b) => a - b));
  });
});

describe('slotResultCue / slotResultText（v8: 5,000 以下と以上で言い分ける）', () => {
  it('句', () => {
    expect(slotResultCue('UNDER_5K', 'COLA')).toBe('slot_cola_under');
    expect(slotResultCue('MID', 'COLA')).toBe('slot_cola_over');
    expect(slotResultCue('OVER_100K', 'COLA')).toBe('slot_cola_over');
    expect(slotResultCue('UNDER_5K', 'NORMAL')).toBe('slot_normal');
    expect(slotResultCue('UNDER_5K', 'NONE')).toBe('slot_miss_under');
    expect(slotResultCue('MID', 'NONE')).toBe('slot_miss_over');
  });
  it('看板の文言の鍵は 3 言語に全部在る（英中は英語・裁定 93）', () => {
    const tiers = ['UNDER_5K', 'MID'] as const;
    const results = ['NONE', 'NORMAL', 'COLA'] as const;
    const keys = ['counterTablet.slot.start', 'counterTablet.slot.tap', 'counterTablet.slot.reach', 'counterTablet.slot.aria'];
    for (const ti of tiers) for (const r of results) { const x = slotResultText(ti, r); keys.push(x.title, x.sub); }
    for (const dict of [jaJP, enUS, zhCN] as Record<string, string>[]) for (const k of keys) expect(dict[k], k).toBeTruthy();
    expect((zhCN as Record<string, string>)['counterTablet.slot.miss.under.title']).toBe((enUS as Record<string, string>)['counterTablet.slot.miss.under.title']);
    expect((jaJP as Record<string, string>)[slotResultText('MID', 'NONE').title]).toBe('お飲み物は棚からどうぞ');
    expect((jaJP as Record<string, string>)[slotResultText('UNDER_5K', 'NONE').title]).toBe('ざんねん');
  });

  it('10 万以上の外れは特典の自選へ案内する・5,000〜10 万の外れは棚のまま（大王 11-01）', () => {
    const ja = jaJP as Record<string, string>;
    const top = slotResultText('OVER_100K', 'NONE');
    expect(`${ja[top.title]}${ja[top.sub]}`).toBe('残念！特典のお飲み物をお選びください');
    expect((enUS as Record<string, string>)[top.sub]).toBe('Please choose your special drink');
    expect(ja[slotResultText('MID', 'NONE').title]).toBe('お飲み物は棚からどうぞ');
    expect(ja[slotResultText('OVER_100K', 'COLA').title]).toBe(ja[slotResultText('MID', 'COLA').title]);   // 当たりは変えない
    expect(slotResultCue('OVER_100K', 'NONE')).toBe('slot_miss_perk');   // 声も特典の自選（#1246）
    expect(slotResultCue('MID', 'NONE')).toBe('slot_miss_over');
    expect((enUS as Record<string, string>)[top.title]).toBe('Too bad!');   // 声「Too bad!」と字を揃える
  });
});

describe('滾輪の位置', () => {
  it('止まる位置は from より spins 周以上先で、その絵を指す', () => {
    for (const s of SLOT_SYMBOLS) for (const from of [0, 2.4, 7, 13.9]) {
      const p = slotStopPosition(from, s, 4);
      expect(slotSymbolAt(p)).toBe(s);
      expect(p).toBeGreaterThanOrEqual(Math.ceil(from) + 4 * SLOT_SYMBOLS.length);
      expect(p).toBeLessThan(Math.ceil(from) + 5 * SLOT_SYMBOLS.length);
    }
  });
  it('止まり際に減速（ease-out）・端は 0 と 1', () => {
    expect(slotEase(0)).toBe(0);
    expect(slotEase(1)).toBe(1);
    expect(slotEase(2)).toBe(1);
    expect(slotEase(0.5)).toBeGreaterThan(0.9);
  });
});

describe('1 来店 1 回', () => {
  it('一度回した受付は再描画・再読込でも回し直させない', () => {
    expect(slotAlreadyPlayed('s1')).toBe(false);
    markSlotPlayed('s1');
    expect(slotAlreadyPlayed('s1')).toBe(true);
    expect(slotAlreadyPlayed('s2')).toBe(false);
    expect(JSON.parse(sessionStorage.getItem('counter-slot-played') ?? '[]')).toEqual(['s1']);
  });
  it('sessionStorage に残っていれば記憶が消えても回したことになる', () => {
    sessionStorage.setItem('counter-slot-played', JSON.stringify([9]));
    expect(slotAlreadyPlayed(9)).toBe(true);
    expect(slotAlreadyPlayed(null)).toBe(false);
  });
  it('sessionStorage が使えない端末でも、記憶だけで 1 回きりを守る', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    markSlotPlayed('m1');
    expect(slotAlreadyPlayed('m1')).toBe(true);
    get.mockRestore();
    set.mockRestore();
  });
  it('控えは直近 20 件だけ', () => {
    for (let i = 0; i < 25; i++) markSlotPlayed(`x${i}`);
    expect(JSON.parse(sessionStorage.getItem('counter-slot-played') ?? '[]')).toHaveLength(20);
  });
});

describe('音の門と声の口', () => {
  it('🔴 熟客モード（muted=true）でもスロットは鳴る —— AUTO・PC の喇叭・BULK どれも見ない（規則「熟客也全程播（只限游戏）」）', () => {
    const allOn = () => true;
    for (const source of ['AUTO', 'PC', 'BULK', undefined]) {
      const display = { voiceFamiliar: { muted: true, source } };
      for (const cue of ['slot_start', 'slot_reach', 'slot_cola_under', 'slot_miss_over', 'slot_details'] as const) {
        expect(slotCueOn(cue, display, allOn)).toBe(true);
        expect(slotCueOn(cue, JSON.stringify(display), allOn)).toBe(true);
      }
    }
  });
  it('切れるのは後台の逐句開関の slot_* の句だけ（句ごと）', () => {
    const off = new Set(['slot_reach']);
    const cueOn = (c: string) => !off.has(c);
    expect(slotCueOn('slot_reach', null, cueOn)).toBe(false);
    expect(slotCueOn('slot_start', null, cueOn)).toBe(true);
  });
  it('効果音は対応する句と同開同関', () => {
    expect(slotSfxCue('lever', 'UNDER_5K', 'NONE')).toBe('slot_start');
    expect(slotSfxCue('tick', 'MID', 'COLA')).toBe('slot_start');
    expect(slotSfxCue('stop', 'MID', 'COLA')).toBe('slot_start');
    expect(slotSfxCue('reachOn', 'MID', 'COLA')).toBe('slot_reach');
    expect(slotSfxCue('win', 'MID', 'COLA')).toBe('slot_cola_over');
    expect(slotSfxCue('win', 'UNDER_5K', 'NORMAL')).toBe('slot_normal');
    expect(slotSfxCue('miss', 'UNDER_5K', 'NONE')).toBe('slot_miss_under');
    expect(slotSfxCue('miss', 'OVER_100K', 'NONE')).toBe('slot_miss_perk');
    expect(slotSfxCue('miss', 'MID', 'NONE')).toBe('slot_miss_over');
  });
  it('emitSlotCue は句を事件で渡す（鳴らすのは OCR配音）', () => {
    const got: string[] = [];
    const fn = (e: Event) => got.push((e as CustomEvent<{ cue: string }>).detail.cue);
    window.addEventListener(SLOT_CUE_EVENT, fn);
    emitSlotCue('slot_reach');
    window.removeEventListener(SLOT_CUE_EVENT, fn);
    expect(got).toEqual(['slot_reach']);
    expect(() => emitSlotCue('slot_start', null)).not.toThrow();
    const bad = { dispatchEvent: vi.fn(() => { throw new Error('x'); }) } as unknown as EventTarget;
    expect(() => emitSlotCue('slot_start', bad)).not.toThrow();
  });
});

describe('slotWaitActive（status を聞いてよいか）', () => {
  const base = { pageStateCurrent: true, step: 'DETAILS', splitTurn: null, splitResign: false };
  it('明細の段の間だけ', () => { expect(slotWaitActive(base)).toBe(true); });
  it('🔴 段が揃う前（次の客の最初の描画）は聞かない', () => { expect(slotWaitActive({ ...base, pageStateCurrent: false })).toBe(false); });
  it('他の段・拆単の番・拆単の署名し直しは聞かない', () => {
    expect(slotWaitActive({ ...base, step: 'PROFILE' })).toBe(false);
    expect(slotWaitActive({ ...base, splitTurn: { index: 1 } })).toBe(false);
    expect(slotWaitActive({ ...base, splitResign: true })).toBe(false);
  });
});

describe('slotDetailsCueDue（明細ができたよを言うか）', () => {
  const base = { pulled: true, pageCue: null as string | null, takeBackApplies: false, splitSilent: false, displayJson: '{}' };
  const quiet = JSON.stringify({ voiceFamiliar: { muted: true } });
  it('🔴 拉杆していなければ言わない（熟客でも）', () => {
    expect(slotDetailsCueDue({ ...base, pulled: false })).toBe(false);
    expect(slotDetailsCueDue({ ...base, pulled: false, pageCue: 'p17', displayJson: quiet })).toBe(false);
  });
  it('🔴 p17 が鳴る客には言わない・熟客（p17 が黙る）には言う', () => {
    expect(slotDetailsCueDue({ ...base, pageCue: 'p17' })).toBe(false);
    expect(slotDetailsCueDue({ ...base, pageCue: 'p17', displayJson: quiet })).toBe(true);
  });
  it('🔴 明細の頁に声が無い（pageCue が null）ときは言う —— 拉杆した客が黙ったまま明細を待たない', () => {
    expect(slotDetailsCueDue({ ...base, pageCue: null })).toBe(true);
  });
  it('p17 を会社設定で切った店には言う', () => {
    setCounterVoiceDisabledCues(['p17']);
    expect(slotDetailsCueDue({ ...base, pageCue: 'p17' })).toBe(true);
    resetCounterVoiceSwitchesForTest();
  });
  it('取り忘れの合図の便・拆単の頁には言わない', () => {
    expect(slotDetailsCueDue({ ...base, takeBackApplies: true })).toBe(false);
    expect(slotDetailsCueDue({ ...base, splitSilent: true })).toBe(false);
  });
});

describe('perkLotteryOnOf（回の一覧からスロットの開関を読む・2026-11-18）', () => {
  it('🔴 載っている値が全部 false なら false・どれかが true なら true', () => {
    expect(perkLotteryOnOf([{ perkLotteryOn: false }, { perkLotteryOn: false }])).toBe(false);
    expect(perkLotteryOnOf([{ perkLotteryOn: false }, { perkLotteryOn: true }])).toBe(true);
  });
  it('回が無い・載っていない（古い後端・読めなかった）は null＝判らない（今までどおり聞く）', () => {
    expect(perkLotteryOnOf([])).toBeNull();
    expect(perkLotteryOnOf([{}, { perkLotteryOn: null }])).toBeNull();
    expect(perkLotteryOnOf([{}, { perkLotteryOn: false }])).toBe(false);
  });
});
