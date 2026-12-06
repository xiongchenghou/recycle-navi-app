import { useEffect, useLayoutEffect, useRef } from 'react';
import type { YardArrival, YardScaleNow } from '../api/yardArrivals';
import { yardArrivalApi } from '../api/yardArrivals';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { plateKey } from '../utils/yardArrival';
import {
  arrivalOfScale, scaleCameraAction, scaleKeepAsking, SCALE_READING_GIVE_UP_MS, SCALE_READING_RETRY_MS, writtenOf, YARD_SCALE_PRESS_EVENT,
  type ScaleField, type YardScalePressDetail,
} from '../utils/yardScale';
import { useYardPrefillStore } from './useYardPrefill';
import { useYardArrivalStore } from './useYardArrivals';

/**
 * 大秤の重さを取った（F8／F9・札・帯）瞬間、大秤の上の車を車号へ（大王 2026-11-24 問答卡「读得稳就直接填」・D 稿 KiDWLsH5）。
 * 合図は ScaleEntryLayer が出す {@link YARD_SCALE_PRESS_EVENT}（重さの取り入れには一切触らない）。
 * 判断は {@code utils/yardScale.ts} の {@link scaleCameraAction}。ここは聞いて・聞き直して・状態へ書くだけ。
 */
export interface ScalePressDeps {
  /** 表に出ている PC の画面（手機は出さない） */
  active: boolean;
  /** 保存済み・保存中・外場へ戻したなど、車号を書いてはいけない */
  locked: boolean;
  /** 直接書く（預填の「入れる」と同じ道）。書けたら true */
  write: (arrival: YardArrival) => boolean;
}

export function useYardScalePress(tabId: string, deps: ScalePressDeps): void {
  const ref = useRef(deps);
  useLayoutEffect(() => { ref.current = deps; });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let seq = 0;
    const stop = () => { if (timer) clearTimeout(timer); timer = null; };
    const onPress = (e: Event) => {
      const d = (e as CustomEvent<YardScalePressDetail>).detail;
      if (!d || d.tabId !== tabId || !ref.current.active) return;
      // 読み取りが切（本番の既定）・まだ一度も聞けていない間は後端へ聞かない（押すたびに空振りの往復をしない）
      if (!scaleReadEnabled()) return;
      stop();
      const my = ++seq;
      const started = Date.now();
      // 待っている間に操作員が ☰／札で選んだ・✕ した → その判断が強い。聞くのをやめる（青を出し直さない）
      const choiceAtPress = useYardPrefillStore.getState().choices[tabId];
      let pendingShown: string | null = null;
      // 初めの答えの乗り降り。聞き直す間に次の車が乗っても、押したときの車を聞き続ける
      let trip: number | null = null;
      const ask = async () => {
        let now: YardScaleNow | null = null;
        try { now = await yardArrivalApi.scaleNow(trip, d.moving === true); } catch { now = null; }
        if (my !== seq) return;
        trip = trip ?? now?.trip ?? null;
        const store = useYardPrefillStore.getState();
        if (store.choices[tabId] !== choiceAtPress) { store.patchScale(tabId, { reading: false }); return; }
        const again = applyScaleAnswer(tabId, d.field, now, ref.current);
        const after = useYardPrefillStore.getState().scale[tabId]?.pending ?? null;
        if (now?.state === 'WEAK' && after) pendingShown = after.plateNo;
        // この押下で出した青の未確定が、後から別の番号と割れた（AMBIGUOUS）→ 引っ込める（迷ったら書かない）
        if (now?.state === 'AMBIGUOUS' && pendingShown && after?.plateNo === pendingShown) {
          useYardPrefillStore.getState().patchScale(tabId, { pending: null });
          pendingShown = null;
        }
        if (!again) return;
        if (Date.now() - started < SCALE_READING_GIVE_UP_MS) timer = setTimeout(() => { void ask(); }, SCALE_READING_RETRY_MS);
        else useYardPrefillStore.getState().patchScale(tabId, { reading: false });
      };
      void ask();
    };
    window.addEventListener(YARD_SCALE_PRESS_EVENT, onPress);
    return () => { window.removeEventListener(YARD_SCALE_PRESS_EVENT, onPress); stop(); seq++; };
  }, [tabId]);
}

/** 来車の一覧の答えで読み取りが入っているか（切・未取得は false） */
export function scaleReadEnabled(): boolean {
  return useYardArrivalStore.getState().snapshot?.enabled === true;
}

const weightOf = (field: ScaleField, item: { grossWeight?: unknown; emptyWeight?: unknown }) =>
  Number(field === 'gross' ? item.grossWeight : item.emptyWeight) || 0;

/**
 * 後端の答えを 1 つ受けて状態へ書く。聞き直す（読んでいる・写りがまだ無い・弱い読み）なら true。
 * タブの今は<b>毎回取り直す</b>（読んでいる間に打った車号を上書きしないため）。
 */
export function applyScaleAnswer(tabId: string, field: ScaleField, now: YardScaleNow | null, deps: ScalePressDeps): boolean {
  const store = useYardPrefillStore.getState();
  const st = store.scale[tabId] ?? {};
  const tabs = useSlipTabStore.getState().tabs;
  const live = tabs.find((t) => t.id === tabId);
  const otherField: ScaleField = field === 'gross' ? 'tare' : 'gross';
  // 反対の格の車は、その格の重さがまだ伝票に在るときだけ比べる（新しい伝票に前の車を持ち越さない）
  const otherCar = live?.items?.some((it) => weightOf(otherField, it) > 0) ? st.weighed?.[otherField] ?? null : null;
  const action = scaleCameraAction(now, {
    plateNo: live?.plateNo ?? '',
    hasPlateDetail: Boolean(live?.pendingPlateRegion || live?.pendingPlateClass || live?.pendingPlateKana),
    hasCustomer: Boolean(live?.customerId || live?.customerName?.trim()),
    locked: !live || deps.locked,
    pendingKey: store.active?.tabId === tabId ? store.active.prefillKey : null,
    otherKey: otherCar ? plateKey(otherCar.plateNo) : null,
    declinedKeys: st.declined ?? [],
  }, tabs.filter((t) => t.id !== tabId).map((t) => t.plateNo ?? ''));

  // 手が勝つ（「看车牌」で入れた伝票）: 読みは聞き続けるが、書かない・札も角標も出さない。車号を消せば元どおり
  if (st.manual && (live?.plateNo ?? '').trim() !== '') {
    if (action.do === 'reading' || action.do === 'wait') return true;
    if (action.do !== 'none' && now) store.patchScale(tabId, { reading: false, weighed: { ...(otherCar ? st.weighed : {}), [field]: arrivalOfScale(now) } });
    else store.patchScale(tabId, { reading: false });
    return false;
  }
  if (action.do === 'reading' || action.do === 'wait') { store.patchScale(tabId, { reading: true }); return true; }
  if (action.do === 'none' || !now) { store.patchScale(tabId, { reading: false }); return false; }
  const arrival = arrivalOfScale(now);
  const weighed = { ...(otherCar ? st.weighed : {}), [field]: arrival };
  if (action.do === 'write') {
    const prevChoice = store.choices[tabId];
    const prevPending = st.pending ?? null;
    if (!deps.write(arrival)) { store.patchScale(tabId, { reading: false, weighed }); return false; }
    store.patchScale(tabId, {
      reading: false, weighed, pending: null, hint: null, match: null, chip: true,
      cam: { arrival, field, from: action.replacedKey, prevChoice, prevPending, written: writtenOf(arrival) },
    });
    return false;
  }
  if (action.do === 'pending') { store.patchScale(tabId, { reading: false, weighed, pending: arrival, hint: null }); return scaleKeepAsking(action); }
  if (action.do === 'match') { store.patchScale(tabId, { reading: false, weighed, match: action.key, hint: null }); return false; }
  store.patchScale(tabId, { reading: false, weighed, hint: { kind: action.kind, arrival, plateAt: live?.plateNo ?? '' } });
  return false;
}

/**
 * 「元に戻す」: 押す前（空・または青の未確定の車）へ戻し、その車はこのタブへもう自動で書かない。
 * clearPlate は車号と車牌詳細を消す（開単の ✕ と同じ道・客には触らない）。
 */
export function undoScaleWrite(tabId: string, clearPlate: () => void): void {
  const store = useYardPrefillStore.getState();
  const st = store.scale[tabId];
  const cam = st?.cam;
  if (!cam) return;
  clearPlate();
  store.setChoice(tabId, cam.prevChoice);
  store.setMark(tabId, null);
  store.patchScale(tabId, {
    cam: null, chip: false, pending: cam.prevPending ?? null,
    declined: [...(st.declined ?? []).filter((k) => k !== cam.written.key), cam.written.key],
  });
}
