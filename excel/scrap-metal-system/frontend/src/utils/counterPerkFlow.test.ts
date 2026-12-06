import { describe, expect, it } from 'vitest';
import { PERK_SPECIAL_CONFIRM_MS, PERK_SPECIAL_OPEN_MS, PERK_SPECIAL_PICK_TIMEOUT_MS } from './counterPerk';
import {
  perkBandKind, perkChosenItem, perkEffectiveTier, perkFlowBack, perkFlowChoose, perkFlowCue, perkFlowNextTickMs, perkFlowReopen,
  perkFlowResume, perkFlowStart, perkFlowTick, perkHoldsBand, perkItemName, perkOpenVideoSrc,
  PERK_KANBAN_TIMING, perkFlowOpenDone, perkIsKanban, perkKanbanPosterSrc, perkKanbanVideoSrc,
} from './counterPerkFlow';
import type { PerkTray } from '../api/counterPerks';

const tray: PerkTray = {
  items: [
    { id: 7, nameJa: '缶コーヒー', nameEn: 'Canned coffee', drink: true, photo: null },
    { id: 9, nameJa: 'お茶', nameEn: null, drink: true, photo: null },
  ],
  allDrink: true,
  openVideo: 'B',
};

describe('perkEffectiveTier / perkHoldsBand — 盆が出せないときは #1103 の飲み物の帯へ退く', () => {
  it('盆が空（全部閉じた・読めない）なら special でも飲み物の帯へ退く', () => {
    expect(perkEffectiveTier('special', tray)).toBe('special');
    expect(perkEffectiveTier('special', { ...tray, items: [] })).toBe('self');
    expect(perkEffectiveTier('special', null)).toBe('self');
    expect(perkEffectiveTier('self', tray)).toBe('self');
    expect(perkEffectiveTier('none', tray)).toBe('none');
  });

  it('特典が帯を持つ間は飲み物の帯・声を出さない（盆を取っている最中も）・空なら #1103 へ退く', () => {
    expect(perkHoldsBand(true, 'special', false, null)).toBe(true);
    expect(perkHoldsBand(true, 'special', true, tray)).toBe(true);
    expect(perkHoldsBand(true, 'special', true, { ...tray, items: [] })).toBe(false);
    expect(perkHoldsBand(true, 'special', true, null)).toBe(false);
    expect(perkHoldsBand(true, 'self', false, null)).toBe(false);
    expect(perkHoldsBand(false, 'special', true, tray)).toBe(false);
  });
});

describe('perkFlowCue — 段ごとの声（選び分けは utils/counterPerk.ts の perkOpenCue／perkConfirmCue）', () => {
  const mixed: PerkTray = { ...tray, items: [...tray.items, { id: 11, nameJa: 'タオル', nameEn: null, drink: false, photo: null }], allDrink: false };
  const at = (phase: 'open' | 'pick' | 'confirm' | 'band', choice: number | 'OMAKASE' | 'DECLINED' | null) =>
    ({ phase, since: 0, choice, timedOut: false });

  it('開場は盆の言い方（全部飲み物か）で open／open_item・盆と帯は黙る', () => {
    expect(perkFlowCue(at('open', null), tray, 'CASH')).toBe('p17_special_open');
    expect(perkFlowCue(at('open', null), mixed, 'CASH')).toBe('p17_special_open_item');
    expect(perkFlowCue(at('pick', null), tray, 'CASH')).toBeNull();
    expect(perkFlowCue(at('band', 7), tray, 'CASH')).toBeNull();
    expect(perkFlowCue(null, tray, 'CASH')).toBeNull();
    expect(perkFlowCue(at('open', null), null, 'CASH')).toBeNull();
  });

  it('選んだ後: 品の id は PICK として、その品が飲み物かで言い分ける', () => {
    expect(perkFlowCue(at('confirm', 7), mixed, 'CASH')).toBe('p17_special_ok_cash');
    expect(perkFlowCue(at('confirm', 11), mixed, 'SLIP')).toBe('p17_special_ok_item_slip');
  });

  it('おまかせは盆の言い方に従い、結構ですは伝票だけ', () => {
    expect(perkFlowCue(at('confirm', 'OMAKASE'), tray, 'SLIP')).toBe('p17_special_ok_slip');
    expect(perkFlowCue(at('confirm', 'OMAKASE'), mixed, 'CASH')).toBe('p17_special_ok_item_cash');
    expect(perkFlowCue(at('confirm', 'DECLINED'), tray, 'CASH')).toBe('p17_special_no_cash');
    expect(perkFlowCue(at('confirm', 'DECLINED'), tray, 'SLIP')).toBe('p17_special_no_slip');
  });

  it('大きく見せる長さは一番長い声（約 5.8 秒）より長い', () => {
    expect(PERK_SPECIAL_CONFIRM_MS).toBeGreaterThanOrEqual(6_000);
  });
});

describe('perkFlow — 開場 → 盆 → 大きく → 帯', () => {
  it('開場の動画は 4 秒で盆へ・盆は 10 秒で時間切れの帯へ', () => {
    let f = perkFlowStart(0);
    expect(f.phase).toBe('open');
    expect(perkFlowTick(f, PERK_SPECIAL_OPEN_MS - 1)).toBe(f);
    f = perkFlowTick(f, PERK_SPECIAL_OPEN_MS);
    expect(f.phase).toBe('pick');
    expect(perkFlowNextTickMs(f, PERK_SPECIAL_OPEN_MS + 1000)).toBe(PERK_SPECIAL_PICK_TIMEOUT_MS - 1000);
    f = perkFlowTick(f, PERK_SPECIAL_OPEN_MS + PERK_SPECIAL_PICK_TIMEOUT_MS);
    expect(f).toMatchObject({ phase: 'band', choice: null, timedOut: true });
    expect(perkBandKind(f, tray)).toBe('timeoutDrink');
    expect(perkBandKind(f, { ...tray, allDrink: false })).toBe('timeoutItem');
    expect(perkFlowNextTickMs(f, 0)).toBeNull();
  });

  it('選ぶと 3 秒大きく見せてから帯（○○をお持ちします）', () => {
    let f = perkFlowTick(perkFlowStart(0), PERK_SPECIAL_OPEN_MS);
    f = perkFlowChoose(f, 7, 5_000);
    expect(f).toMatchObject({ phase: 'confirm', choice: 7 });
    expect(perkChosenItem(f, tray)?.nameJa).toBe('缶コーヒー');
    expect(perkFlowTick(f, 5_000 + PERK_SPECIAL_CONFIRM_MS - 1).phase).toBe('confirm');
    f = perkFlowTick(f, 5_000 + PERK_SPECIAL_CONFIRM_MS);
    expect(f.phase).toBe('band');
    expect(perkBandKind(f, tray)).toBe('item');
  });

  it('🔴 大きくの頁の「明細に戻る」: すぐ帯へ（選びは残る・声は出ない）・他の頁では何もしない', () => {
    const confirm = perkFlowChoose(perkFlowTick(perkFlowStart(0), PERK_SPECIAL_OPEN_MS), 7, 5_000);
    const back = perkFlowBack(confirm, 6_000);
    expect(back).toMatchObject({ phase: 'band', choice: 7, since: 6_000, timedOut: false });
    expect(perkBandKind(back, tray)).toBe('item');
    expect(perkFlowCue(confirm, tray, 'CASH')).not.toBeNull();
    expect(perkFlowCue(back, tray, 'CASH')).toBeNull();
    // 戻った後に 6.5 秒が来ても帯のまま
    expect(perkFlowTick(back, 5_000 + PERK_SPECIAL_CONFIRM_MS)).toBe(back);
    for (const f of [perkFlowStart(0), perkFlowTick(perkFlowStart(0), PERK_SPECIAL_OPEN_MS), back]) {
      expect(perkFlowBack(f, 9_000)).toBe(f);
    }
  });

  it('盆の外では選べない（開場中に押しても進まない）', () => {
    const f = perkFlowStart(0);
    expect(perkFlowChoose(f, 7, 10)).toBe(f);
  });

  it('「変更」で盆へ戻り、前の選びは選び直すまで残る・時間切れの帯を押しても盆へ', () => {
    let f = perkFlowChoose(perkFlowTick(perkFlowStart(0), PERK_SPECIAL_OPEN_MS), 'OMAKASE', 5_000);
    f = perkFlowTick(f, 5_000 + PERK_SPECIAL_CONFIRM_MS);
    expect(perkBandKind(f, tray)).toBe('omakase');
    f = perkFlowReopen(f, 20_000);
    expect(f).toMatchObject({ phase: 'pick', choice: 'OMAKASE', since: 20_000 });
    f = perkFlowChoose(f, 'DECLINED', 21_000);
    expect(perkBandKind(perkFlowTick(f, 21_000 + PERK_SPECIAL_CONFIRM_MS), tray)).toBe('declined');
    expect(perkFlowReopen(perkFlowStart(0), 1)).toMatchObject({ phase: 'open' });
  });

  it('PC が金額を直して確認し直した: 選びが残っていれば開場を繰り返さず帯へ・無ければ最初から', () => {
    const chosen = perkFlowTick(perkFlowChoose(perkFlowTick(perkFlowStart(0), 4_000), 9, 5_000), 9_000);
    expect(perkFlowResume(chosen, tray, 50_000)).toMatchObject({ phase: 'band', choice: 9 });
    const timedOut = perkFlowTick(perkFlowTick(perkFlowStart(0), 4_000), 60_000);
    expect(perkFlowResume(timedOut, tray, 70_000)).toMatchObject({ phase: 'band', timedOut: true });
    expect(perkFlowResume(perkFlowStart(0), tray, 80_000)).toMatchObject({ phase: 'open', since: 80_000 });
    expect(perkFlowResume(null, tray, 90_000)).toMatchObject({ phase: 'open' });
  });

  it('選んだ品が閉じられていたら選び直し（盆から）', () => {
    const chosen = perkFlowTick(perkFlowChoose(perkFlowTick(perkFlowStart(0), 4_000), 9, 5_000), 9_000);
    const without9 = { ...tray, items: tray.items.filter((i) => i.id !== 9) };
    expect(perkFlowResume(chosen, without9, 50_000)).toMatchObject({ phase: 'pick', choice: null });
  });
});

describe('表示の小物', () => {
  it('開場の動画は A／B／C・知らない値は既定 B', () => {
    expect(perkOpenVideoSrc('A')).toBe('/perk/perk-open-a.mp4');
    expect(perkOpenVideoSrc('C')).toBe('/perk/perk-open-c.mp4');
    expect(perkOpenVideoSrc('Z')).toBe('/perk/perk-open-b.mp4');
    expect(perkOpenVideoSrc(null)).toBe('/perk/perk-open-b.mp4');
    // 看板娘（K）が品の混じった盆で来たら既定の B の片
    expect(perkOpenVideoSrc('K')).toBe('/perk/perk-open-b.mp4');
  });

  it('英語の画面で英名があれば英名・無ければ日本語名', () => {
    expect(perkItemName(tray.items[0], 'en-US')).toBe('Canned coffee');
    expect(perkItemName(tray.items[1], 'en-US')).toBe('お茶');
    expect(perkItemName(tray.items[0], 'ja-JP')).toBe('缶コーヒー');
  });
});

describe('看板娘（V225・大王 2026-11-21）', () => {
  it('後台が K で盆が全部飲み物のときだけ。品が混じる・A/B/C・盆が無いときは今までの開場', () => {
    expect(perkIsKanban({ openVideo: 'K', allDrink: true })).toBe(true);
    expect(perkIsKanban({ openVideo: 'K', allDrink: false })).toBe(false);
    expect(perkIsKanban({ openVideo: 'B', allDrink: true })).toBe(false);
    expect(perkIsKanban(null)).toBe(false);
  });

  it('開場は 1 本目の終わりで盆へ（保険の時計を待たない）・開場の外では何もしない', () => {
    const open = perkFlowStart(0);
    const pick = perkFlowOpenDone(open, 7_300);
    expect(pick).toEqual({ ...open, phase: 'pick', since: 7_300 });
    expect(perkFlowOpenDone(pick, 8_000)).toBe(pick);
  });

  it('保険の時計: 開場は 4 秒では進まず 6 秒で盆へ・大きくは 5 秒（3 本目 4.0 秒を言い切る）・全体 10 秒の内', () => {
    const open = perkFlowStart(0);
    expect(perkFlowTick(open, PERK_SPECIAL_OPEN_MS, PERK_KANBAN_TIMING)).toBe(open);
    expect(perkFlowTick(open, PERK_KANBAN_TIMING.openMs, PERK_KANBAN_TIMING).phase).toBe('pick');
    expect(perkFlowNextTickMs(open, 1_000, PERK_KANBAN_TIMING)).toBe(PERK_KANBAN_TIMING.openMs - 1_000);
    const confirm = perkFlowChoose(perkFlowOpenDone(open, 7_000), 7, 10_000);
    expect(PERK_KANBAN_TIMING).toEqual({ openMs: 6_000, pickMs: 10_000, confirmMs: 5_000 });
    expect(perkFlowTick(confirm, 10_000 + 4_100, PERK_KANBAN_TIMING)).toBe(confirm);
    expect(perkFlowTick(confirm, 10_000 + PERK_KANBAN_TIMING.confirmMs, PERK_KANBAN_TIMING).phase).toBe('band');
    // 盆の 10 秒は看板娘でも同じ
    const pick = perkFlowOpenDone(open, 7_000);
    expect(perkFlowTick(pick, 7_000 + PERK_SPECIAL_PICK_TIMEOUT_MS, PERK_KANBAN_TIMING).timedOut).toBe(true);
  });

  it('動画と静止画の置き場', () => {
    expect(perkKanbanVideoSrc(1)).toBe('/perk/perk-kanban-1.mp4');
    expect(perkKanbanPosterSrc(3)).toBe('/perk/perk-kanban-3.jpg');
  });
});

/**
 * 🔴 盆の秒数は後台の設定（V226・裁定 317）を守る。A2 11-23 の注記: 判定を既定の 10 秒へ戻す変異が
 * 他の試験では生き残った（10 秒の例しか無かったため）。設定 20 秒で「10 秒では閉じない・20 秒で閉じる」を固定する
 */
describe('盆の秒数（後台の設定）', () => {
  const timing20 = { ...PERK_KANBAN_TIMING, pickMs: 20_000 };
  it('🔴 20 秒の設定なら 10 秒では盆のまま・20 秒で時間切れ', () => {
    const pick = perkFlowOpenDone(perkFlowStart(0), 1_000);
    expect(pick.phase).toBe('pick');
    expect(perkFlowTick(pick, 1_000 + 10_000, timing20)).toBe(pick);
    expect(perkFlowTick(pick, 1_000 + 19_999, timing20)).toBe(pick);
    const out = perkFlowTick(pick, 1_000 + 20_000, timing20);
    expect(out.phase).toBe('band');
    expect(out.timedOut).toBe(true);
    expect(perkFlowNextTickMs(pick, 1_000, timing20)).toBe(20_000);
  });
});
