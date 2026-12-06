import { useCallback, useEffect, useRef, useState } from 'react';
import {
  agentFaceLookupPoll, getCounterCredential,
  type CounterFaceLookupGreeting, type CounterFaceLookupResult, type CounterFaceLookupStage, type CounterFaceLookupState,
} from '../api/counterAgent';

/**
 * iPad が「いま顔読み取りの頁を出すべきか」を後端に聞き続ける（大王 2026-11-23「顔で探す」）。
 *
 * - 長い poll（後端が最長 25 秒持つ）。知っている探索・段と違えばすぐ返る
 * - 機能が切ってある（off）なら 60 秒おきに聞き直すだけ。切ってある店の iPad に負荷を足さない
 * - 鍵がまだ無い（受付に入っていない）間は呼ばない
 * - 失敗は 5 秒 → 30 秒まで間を空ける。画面には何も出さない（PC 側が「iPad が応答しません」と言う）
 * - すぐ返ってきたのに何も変わっていない応答が続いても、熱いループにしない（かかった時間で判断する）
 */
export interface FaceLookupKnown {
  id: string | null;
  stage: CounterFaceLookupStage | null;
  alignSeconds: number | null;
  /** 前面カメラの縁の設定（AUTO/LEFT/RIGHT/TOP・null＝聞いていない） */
  cameraSide: string | null;
  /** 照合の結果・1 人に絞れた時の名字など・お客様の答え（大王 2026-12-04） */
  result: CounterFaceLookupResult | null;
  greeting: CounterFaceLookupGreeting | null;
  answer: 'YES' | 'NO' | null;
  /** 後端の印（長い poll へそのまま返す） */
  tag: string | null;
}

const NONE: FaceLookupKnown = { id: null, stage: null, alignSeconds: null, cameraSide: null, result: null, greeting: null, answer: null, tag: null };

const sameGreeting = (a: CounterFaceLookupGreeting | null, b: CounterFaceLookupGreeting | null) =>
  a === b || (a != null && b != null && a.name === b.name && a.lastVisit === b.lastVisit && a.plateTail === b.plateTail);
const OFF_RECHECK_MS = 60_000;
const NO_KEY_WAIT_MS = 5_000;
const FAST_REPLY_MS = 1_000;

export function toFaceLookupKnown(res: CounterFaceLookupState | null | undefined, prev: FaceLookupKnown = NONE): FaceLookupKnown {
  if (!res || res.off || !res.id || !res.stage) return NONE;
  const same = prev.id === res.id;
  return {
    id: res.id, stage: res.stage,
    alignSeconds: res.alignSeconds ?? (same ? prev.alignSeconds : null),
    cameraSide: res.cameraSide ?? (same ? prev.cameraSide : null),
    result: res.result ?? null,
    greeting: res.greeting ?? null,
    answer: res.answer ?? null,
    tag: res.tag ?? null,
  };
}

export function useCounterFaceLookup(): [FaceLookupKnown, (res: CounterFaceLookupState | null) => void] {
  const [known, setKnown] = useState<FaceLookupKnown>(NONE);
  const ref = useRef<FaceLookupKnown>(NONE);

  /** 後端の答え（poll・押した後の応答・1 枚送った応答）を覚える。null＝探索はもう無い */
  const apply = useCallback((res: CounterFaceLookupState | null) => {
    const next = toFaceLookupKnown(res, ref.current);
    const cur = ref.current;
    if (next.id === cur.id && next.stage === cur.stage && next.alignSeconds === cur.alignSeconds && next.cameraSide === cur.cameraSide
      && next.result === cur.result && next.answer === cur.answer && next.tag === cur.tag && sameGreeting(next.greeting, cur.greeting)) return;
    ref.current = next;
    setKnown(next);
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sleep = (ms: number) => new Promise<void>(resolve => { timer = setTimeout(resolve, ms); });

    void (async () => {
      let failures = 0;
      while (!stopped) {
        if (!getCounterCredential()) { await sleep(NO_KEY_WAIT_MS); continue; }
        const asked = ref.current;
        const at = Date.now();
        try {
          const res = await agentFaceLookupPoll({ id: asked.id, stage: asked.stage, tag: asked.tag }, ac.signal);
          if (stopped) return;
          failures = 0;
          if (res.off) { apply(null); await sleep(OFF_RECHECK_MS); continue; }
          // 待っている間に、押した後の応答などで先へ進んでいたら、古い答えで巻き戻さない
          const moved = ref.current.id !== asked.id || ref.current.stage !== asked.stage || ref.current.tag !== asked.tag;
          if (!moved) apply(res);
          const same = (res.id ?? null) === asked.id && (res.stage ?? null) === asked.stage && (res.tag ?? null) === asked.tag;
          if (same && Date.now() - at < FAST_REPLY_MS) await sleep(FAST_REPLY_MS);
        } catch {
          if (stopped) return;
          failures += 1;
          await sleep(Math.min(30_000, 5_000 * failures));
        }
      }
    })();

    return () => {
      stopped = true;
      ac.abort();
      if (timer) clearTimeout(timer);
    };
  }, [apply]);

  return [known, apply];
}
