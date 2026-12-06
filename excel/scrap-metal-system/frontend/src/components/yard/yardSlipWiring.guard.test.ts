// 開単（SlipForm）と来場カメラの預填の接線（方針は裁定 254・画面は 256〔仮番〕）。SlipForm は描画テストで全部を描けないので、
// 条件の形を源から読んで釘を刺す（判断そのものは utils/yardArrival.ts の純関数とそのテスト）。
import { describe, expect, it } from 'vitest';
import slipForm from '../SlipForm.tsx?raw';
import newSlip from '../../pages/NewSlip.tsx?raw';

const squash = (s: string) => s.replace(/\s+/g, ' ');
const sf = squash(slipForm);
const ns = squash(newSlip);

describe('SlipForm の来車の預填', () => {
  it('源が読めている（空振りの緑を防ぐ）', () => {
    expect(slipForm.length).toBeGreaterThan(100_000);
    expect(newSlip.length).toBeGreaterThan(5_000);
  });

  it('預填は表に出ている PC の伝票だけ（手機・裏のタブは出さない）・保存中／外場へ戻した伝票には出さない', () => {
    expect(sf).toMatch(/useYardPrefill\(tabId, \{[^}]*locked: !tab \|\| isLocked \|\| Boolean\(tab\.saving\) \|\| fieldReturned,[^}]*\}, isActive && !isMobile\)/);
  });

  it('Enter で入れるのは欄が空で預填が出ているときだけ（入れた後の Enter は従来どおり）・IME 変換中は奪わない', () => {
    expect(sf).toContain("if (e.key === 'Enter' && yardArrival && !tab.plateNo && !e.nativeEvent.isComposing) { e.preventDefault(); adoptYard(); return; }");
    // 待ちの知らせ（V179）の Enter が先
    expect(sf.indexOf('if (pendingCandidates.length > 0 && (e.key === \'Enter\'')).toBeLessThan(sf.indexOf("adoptYard(); return; }"));
  });

  it('浮き札は候補の下拉・待ちの知らせと同時に出さない', () => {
    expect(sf).toContain('card: (Boolean(yardArrival) || yardCardsShown) && !plateDropdownVisible && !pendingNoticeShown,');
    expect(sf).toContain("{yardFloat === 'card' && ( <YardPrefillCard anchorRef={plateNoInputRef}");
  });

  it('大秤の F8／F9：手機・裏のタブは聞かず、保存中・外場へ戻した伝票には書かない・書くのは預填と同じ道で焦点は奪わない', () => {
    expect(sf).toMatch(/useYardScalePress\(tabId, \{ active: isActive && !isMobile, locked: !tab \|\| isLocked \|\| Boolean\(tab\.saving\) \|\| fieldReturned, write: \(arrival\) => adoptYard\(arrival, \{ focus: false \}\), \}\)/);
    // 浮かせる物は 1 つだけ（黄の注意＞書いた後の札＞来車の札）
    expect(sf).toContain("{yardFloat === 'hint' && yardScale?.hint && (");
    expect(sf).toContain("{yardFloat === 'chip' && yardScale?.cam && (");
  });

  it('入れるのは打ったのと同じ道（handlePlateNoChange）を通し、四要素が揃ったときだけ詳細を書く', () => {
    expect(sf).toContain('handlePlateNoChangeRef.current(w.plateNo);');
    expect(sf).toContain('handlePlateNoChangeRef.current = handlePlateNoChange;');
    expect(sf).toMatch(/if \(w\.region\) \{ const now = [^;]+; updateFields\(tabId, \{ pendingPlateRegion: w\.region, pendingPlateClass: w\.classNo, pendingPlateKana: w\.kana,/);
    // 車号が既に入っていれば何もしない（上書きしない）
    expect(sf).toContain('if (!arrival || !live || live.plateNo) return false;');
  });

  it('車号の候補へカメラの印を渡す（カメラ一致・読みの小図）', () => {
    expect(sf).toContain('typedPlateNo={tab.plateNo} camera={yardCamera}');
  });

  it('☰ に来車の区と点（OCR・外場の知らせが先）', () => {
    expect(ns).toContain('menuSection={<YardArrivalMenu />}');
    expect(ns).toContain('menuAlert={orderStatusAlert ?? yardDot}');
  });
});
