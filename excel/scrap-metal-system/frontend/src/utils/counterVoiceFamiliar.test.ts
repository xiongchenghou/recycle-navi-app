import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  claimFamiliarCue, COUNTER_FAMILIAR_KEEP_CUES, familiarAllowsCue, isCurrentFamiliarSilent, isFamiliarQuiet, isFamiliarSilent, parseVoiceFamiliar,
  resetCounterVoiceFamiliarForTest, setCounterVoiceFamiliar, setCounterVoiceFamiliarReporter, shouldPlayGuide,
} from './counterVoiceFamiliar';

const muted = JSON.stringify({ mode: 'PURCHASE', voiceFamiliar: { muted: true, source: 'AUTO', personKind: 'CUSTOMER', personId: 7, guideSeen: {} } });

afterEach(() => resetCounterVoiceFamiliarForTest());

describe('熟練モード（大王 2026-10-28 草稿 v10）', () => {
  it('🔴 分けた伝票: 渡す相手が変わる 3 句は熟練でも言う・自分の 1 枚の確認は黙る', () => {
    expect(['split_next', 'split_same', 'split_first'].every((c) => familiarAllowsCue(muted, c))).toBe(true);
    expect(familiarAllowsCue(muted, 'split_mine')).toBe(false);
  });

  it('印の無い受付・読めない display は全部言う', () => {
    expect(parseVoiceFamiliar('{}')).toBeNull();
    expect(parseVoiceFamiliar('{broken')).toBeNull();
    expect(isFamiliarQuiet(null)).toBe(false);
    expect(familiarAllowsCue('{}', 'p03')).toBe(true);
  });

  it('🔴 熟客は案内と署名を黙り、缺項・飲み物は言う（署名 p16 は大王 2026-11-06 で黙る側へ）', () => {
    expect(isFamiliarQuiet(muted)).toBe(true);
    for (const cue of ['p03', 'p04', 'p09', 'p10_check', 'p16', 'p17', 'p18', 'p11_phone']) {
      expect(familiarAllowsCue(muted, cue)).toBe(false);
    }
    for (const cue of ['p10_phone', 'p10_name_mismatch', 'p05', 's2', 'p17_drink_cash', 'p17_special_open']) {
      expect(familiarAllowsCue(muted, cue)).toBe(true);
    }
  });

  it('muted=false（店員が放声に固定・まだ熟客でない）は全部言う', () => {
    const play = JSON.stringify({ voiceFamiliar: { muted: false, source: 'PC' } });
    expect(familiarAllowsCue(play, 'p03')).toBe(true);
    expect(shouldPlayGuide(play, 'p03')).toBe(true);
  });

  it('控えの無い頁は版 1 を聞いた扱い（配布の日に熟客が聞き直さない）', () => {
    expect(shouldPlayGuide(muted, 'p03')).toBe(false);
  });

  it('いまの受付で黙った案内は false・言う案内だけ「聞いた」を 1 回控える', () => {
    const report = vi.fn();
    setCounterVoiceFamiliarReporter(report);
    setCounterVoiceFamiliar('s1', muted);
    expect(claimFamiliarCue('p03')).toBe(false);
    expect(claimFamiliarCue('p10_phone')).toBe(true);
    expect(report).not.toHaveBeenCalled(); // 黙った案内・必ず言う句は控えない

    const fresh = JSON.stringify({ voiceFamiliar: { muted: false, personKind: 'CUSTOMER', personId: 7 } });
    setCounterVoiceFamiliar('s2', fresh);
    expect(claimFamiliarCue('p03')).toBe(true);
    expect(claimFamiliarCue('p03')).toBe(true);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('s2', 'p03', 1);
  });

  describe('🔴 刻意の静音（PC の喇叭・一覧の一括）は全部黙る（大王 2026-11-06「一直静音」）', () => {
    const silent = (source: string) => JSON.stringify({ voiceFamiliar: { muted: true, source, personKind: 'CUSTOMER', personId: 7, guideSeen: {} } });

    it('PC と一括は刻意・自動は刻意でない・放声固定も刻意の静音でない', () => {
      expect(isFamiliarSilent(silent('PC'))).toBe(true);
      expect(isFamiliarSilent(silent('BULK'))).toBe(true);
      expect(isFamiliarSilent(silent('AUTO'))).toBe(false);
      expect(isFamiliarSilent(JSON.stringify({ voiceFamiliar: { muted: false, source: 'PC' } }))).toBe(false);
      expect(isFamiliarSilent('{}')).toBe(false);
    });

    it('🔴 認めない人を PC で今回だけ黙らせた印（ONCE・人なし）も全部黙る（大王 2026-11-08）', () => {
      const once = JSON.stringify({ voiceFamiliar: { muted: true, source: 'ONCE' } });
      expect(isFamiliarSilent(once)).toBe(true);
      expect(familiarAllowsCue(once, 'p05')).toBe(false);
      expect(familiarAllowsCue(once, 'p03')).toBe(false);
      expect(isFamiliarSilent(JSON.stringify({ voiceFamiliar: { muted: false, source: 'ONCE' } }))).toBe(false);
    });

    it('自動の熟客が言う句（缺項・飲み物・押す案内）も、版の上がった頁の案内も全部黙る', () => {
      expect(COUNTER_FAMILIAR_KEEP_CUES.size).toBeGreaterThan(10); // 母数: 空回りしない
      for (const cue of COUNTER_FAMILIAR_KEEP_CUES) {
        expect(familiarAllowsCue(silent('PC'), cue)).toBe(false);
        expect(familiarAllowsCue(silent('AUTO'), cue)).toBe(true); // 陽性対照
      }
      expect(shouldPlayGuide(JSON.stringify({ voiceFamiliar: { muted: true, source: 'PC', guideSeen: { p03: 0 } } }), 'p03')).toBe(false);
      expect(shouldPlayGuide(JSON.stringify({ voiceFamiliar: { muted: true, source: 'AUTO', guideSeen: { p03: 0 } } }), 'p03')).toBe(true);
    });

    it('いまの受付を答える（取り忘れ・スロットの声が見る口）', () => {
      setCounterVoiceFamiliar('s1', silent('PC'));
      expect(isCurrentFamiliarSilent()).toBe(true);
      expect(claimFamiliarCue('p_press_here')).toBe(false);
      setCounterVoiceFamiliar('s2', silent('AUTO'));
      expect(isCurrentFamiliarSilent()).toBe(false);
      setCounterVoiceFamiliar(null, null);
      expect(isCurrentFamiliarSilent()).toBe(false);
    });
  });

  it('🔴 「今回は証明書は不要です」（p10_noid）は熟客にも言う・刻意の静音では黙る（大王 2026-11-27「熟客也说」・裁定 337）', () => {
    const auto = JSON.stringify({ voiceFamiliar: { muted: true, source: 'AUTO', personKind: 'CUSTOMER', personId: 7, guideSeen: { p10: 99 } } });
    expect(familiarAllowsCue(auto, 'p10_noid')).toBe(true);
    expect(familiarAllowsCue(auto, 'p10_check')).toBe(false); // 陰性対照: 同じ頁の案内は熟客に言わない
    expect(familiarAllowsCue(JSON.stringify({ voiceFamiliar: { muted: true, source: 'PC' } }), 'p10_noid')).toBe(false);
  });

  it('受付が無ければ何も黙らない', () => {
    setCounterVoiceFamiliar(null, muted);
    expect(claimFamiliarCue('p03')).toBe(true);
  });
});

describe('claimCounterPageCue に掛かっている', () => {
  it('熟客の受付では案内・署名の句を「言ってよい」と返さない・缺項は返す', async () => {
    const { claimCounterPageCue } = await import('./counterPageVoice');
    setCounterVoiceFamiliar('s9', muted);
    expect(claimCounterPageCue('p03', 'ja', 's9')).toBe(false);
    expect(claimCounterPageCue('p16', 'ja', 's9')).toBe(false);
    expect(claimCounterPageCue('p10_phone', 'ja', 's9')).toBe(true);
  });
});
