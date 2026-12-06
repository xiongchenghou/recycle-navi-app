import { describe, expect, it } from 'vitest';
import { counterProfileCue, type CounterProfileCueInput } from './counterPageCue';
import { CUES } from './counterPageVoice';
import * as arrival from './counterArrivalVoice';

/**
 * 🔴 確認頁から始まる道の最初の声（大王 2026-10-18「交给 OCR 后真实出现哪个页面，用哪段配音」）。
 *
 * <p>申告の道（CUSTOMER_INPUT）・氏名と署名だけの便（NAME_SIGN）・前回の写しを使い回す客は、
 * 証明書を置かずに確認頁へ入る。以前はここで黙り、その客には<b>最初の声が無かった</b>。</p>
 */
const fresh = (over: Partial<CounterProfileCueInput> = {}): CounterProfileCueInput => ({
  notMeAsk: false, rescanAsk: false, editing: null, phonePadOpen: false,
  corporate: false, name: '合成 太郎', canGo: true, fix: [], nameMismatch: false, hadMissing: false,
  fromIdDoc: false, scannedHere: false, confirmReady: true, ...over,
});

describe('確認頁が最初の頁のときの声', () => {
  it('全部埋まっている → P10_CHECK（内容を確かめて「この内容で進む」）', () => {
    expect(counterProfileCue(fresh())).toBe('p10_check');
    expect(CUES.p10_check.ja.phrase).toContain('「この内容で進む」');
  });
  it('前回の写しを使い回した客（読んだが今回は置いていない）→ P10_CHECK（「お取りください」を言わない）', () => {
    expect(counterProfileCue(fresh({ fromIdDoc: true, scannedHere: false }))).toBe('p10_check');
  });
  it('陽性対照: 今回この台で置いた客は P09', () => {
    expect(counterProfileCue(fresh({ fromIdDoc: true, scannedHere: true }))).toBe('p09');
  });
  it('赤い欄があれば、いちばん上の欄の声（電話 → P10_PHONE）', () => {
    expect(counterProfileCue(fresh({ canGo: false, fix: ['phone', 'address'] }))).toBe('p10_phone');
  });
  it('法人で担当者名が空 → P15', () => {
    expect(counterProfileCue(fresh({ corporate: true, name: '' }))).toBe('p15');
  });
  it('🔴 釦がまだ押せない（法人で PC が会社を決めていない）間は「押してください」を言わない', () => {
    expect(counterProfileCue(fresh({ confirmReady: false }))).toBeNull();
    expect(counterProfileCue(fresh({ confirmReady: false, fromIdDoc: true, scannedHere: true }))).toBeNull();
    expect(counterProfileCue(fresh({ confirmReady: false, hadMissing: true }))).toBeNull();
    // 赤い欄の案内は釦と関係なく言う（直す欄を名指すだけ）
    expect(counterProfileCue(fresh({ confirmReady: false, canGo: false, fix: ['phone'] }))).toBe('p10_phone');
  });
});

describe('到着だけの挨拶は無い', () => {
  it('🔴 到着の声を鳴らす関数は無い（受付の最初の声は頁の声だけ）', () => {
    expect('speakCounterArrival' in arrival).toBe(false);
    expect(Object.keys(arrival).sort()).toEqual(['COUNTER_ARRIVAL_LANG', 'isNoveltyVoiceName', 'pickJapaneseVoice', 'unlockCounterVoice']);
  });
});
