import { useEffect } from 'react';
import { fetchAgentVoiceCues } from '../api/counterVoiceCues';
import { setCounterSlotVoices } from '../utils/counterSlotVoice';
import { setCounterVoiceCredits } from '../utils/counterVoiceSet';
import { setCounterVoiceDisabledCues } from '../utils/counterVoiceSwitches';

/** 受付中に拾い直す間隔（管理者が切ってから、遅くともこれだけ後の頁から効く） */
export const COUNTER_VOICE_SWITCH_REFRESH_MS = 30_000;
/**
 * 待機中の間隔。本番 14 日で平板の通信の記録の 6 割が待機中のこの問い合わせだった（大王 2026-12-21「空闲时的重复请求」）。
 * 止めきらないのは、次の客の最初の頁と待機画面の署名に古い設定を残さないため（受付が始まればその場で拾い直す）。
 */
export const COUNTER_VOICE_SWITCH_IDLE_REFRESH_MS = 120_000;

/**
 * 受付端末が会社設定の「OCR の音声案内」を拾う（大王 2026-10-19 草稿 v1「平板不用重启，客人下次进那一页就按新设置走」）。
 *
 * <p>拾うのは 開いたとき・受付が替わったとき・受付中は {@link COUNTER_VOICE_SWITCH_REFRESH_MS} ごと・待機中（sessionKey なし）は {@link COUNTER_VOICE_SWITCH_IDLE_REFRESH_MS} ごと。
 * ⚠️ 取れなかったときは<b>前の値のまま</b>（最初から取れなければ全部オン＝今までどおり鳴る）。
 * 声の設定が取れないことで受付を止めない。</p>
 */
export function useCounterVoiceSwitchSync(sessionKey: string | null | undefined, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const pull = () => {
      fetchAgentVoiceCues()
        .then((r) => {
          if (!alive) return;
          setCounterVoiceDisabledCues(r?.disabled);
          setCounterSlotVoices(r?.slotVoice, r?.slotVoiceEn);
          // 待機画面の右下の署名（D v1）。声の切替そのもの（どの録音を鳴らすか）は OCR配音の持ち場
          setCounterVoiceCredits(r?.credits);
        })
        .catch(() => { /* 前の値のまま（声の設定で受付を止めない） */ });
    };
    pull();
    const timer = setInterval(pull, sessionKey ? COUNTER_VOICE_SWITCH_REFRESH_MS : COUNTER_VOICE_SWITCH_IDLE_REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [sessionKey, enabled]);
}
