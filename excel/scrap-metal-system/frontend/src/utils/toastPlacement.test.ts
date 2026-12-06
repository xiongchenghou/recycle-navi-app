import { describe, expect, it } from 'vitest';
import { TOAST_DESKTOP_QUERY, TOAST_DURATION_MS, TOAST_POSITION, TOAST_POSITION_DESKTOP, toastOffset, toastTopOffset } from './toastPlacement';
import GlobalToasterSource from '../components/GlobalToaster.tsx?raw';
import { codeOnly } from './testing/sourceGuards';
import indexCss from '../styles/index.css?raw';
import LayoutSource from '../components/Layout.tsx?raw';

/** Q-20260927-13: 知らせがタブバー・顧客名の上に被って入力を止めていた（大王「挡住操作、耽误输入」） */
describe('知らせの置き場所', () => {
  it('触屏は左下（導航の上）。机上（幅 768px 以上・マウス）は 2026-10-07 の承認で右上・タブバーの下', () => {
    expect(TOAST_POSITION).toBe('bottom-left');
    expect(TOAST_POSITION_DESKTOP).toBe('top-right');
    expect(TOAST_DESKTOP_QUERY).toBe('(min-width: 768px) and (pointer: fine)');
  });

  it('🔴 右上の縦位置はタブバー下端 + 8px・タブバーが無い頁は 16px', () => {
    expect(toastTopOffset(120)).toBe(128);
    expect(toastTopOffset(119.6)).toBe(128);
    expect(toastTopOffset(null)).toBe(16);
    expect(toastTopOffset(0)).toBe(16);
    expect(toastTopOffset(Number.NaN)).toBe(16);
  });

  it('サイドバーの右へずらす（閉じた 56px・いつも開く 232px）・下に横バーならその上・右/上なら角から', () => {
    expect(toastOffset('left', false)).toEqual({ left: 72, bottom: 16 });
    expect(toastOffset('left', true)).toEqual({ left: 248, bottom: 16 });
    expect(toastOffset('bottom', false)).toEqual({ left: 16, bottom: 72 });
    expect(toastOffset('right', true)).toEqual({ left: 16, bottom: 16 });
    expect(toastOffset('top', false)).toEqual({ left: 16, bottom: 16 });
  });

  it('既定の表示時間は短く（3 秒）・閉じる釦は残す', () => {
    expect(TOAST_DURATION_MS).toBe(3000);
    const code = codeOnly(GlobalToasterSource);
    expect(code).toMatch(/TOAST_POSITION_DESKTOP : TOAST_POSITION/);
    expect(code).toMatch(/toastOffset\(sidebar, pinned\)/);
    expect(code).toMatch(/\.entry-tabbar/);
    expect(code).toMatch(/duration=\{TOAST_DURATION_MS\}/);
    expect(code).toMatch(/\bcloseButton\b/);
    expect(code).not.toMatch(/top-center/);
  });
});

describe('触屏（下に導航が出る）では導航の上へ（#411 査読 A）', () => {
  it('🔴 Layout の触屏用導航と同じ媒体条件で、知らせの下の余白を導航の上まで上げる', () => {
    // 陽性対照: Layout の条件（Tailwind の任意値）を実際に拾えている
    const layoutCond = LayoutSource.match(/TOUCH_NAV_ONLY = '[^']*\[@media\(([^)]*\))_and_\(([^)]*)\)\]:hidden'/);
    expect(layoutCond, 'Layout の TOUCH_NAV_ONLY の媒体条件が見つからない').not.toBeNull();
    expect(layoutCond![1]).toBe('min-width:768px)');
    expect(layoutCond![2]).toBe('pointer:fine');
    const block = indexCss.match(/@media not \(\(min-width: 768px\) and \(pointer: fine\)\) \{\s*\[data-sonner-toaster\] \{([\s\S]*?)\}\s*\}/);
    expect(block, 'index.css に触屏用の知らせの位置が無い').not.toBeNull();
    expect(block![1]).toMatch(/--offset-bottom: calc\(64px \+ env\(safe-area-inset-bottom, 0px\) \+ 12px\) !important;/);
    expect(block![1]).toMatch(/--mobile-offset-bottom: calc\(64px \+ env\(safe-area-inset-bottom, 0px\) \+ 12px\) !important;/);
    expect(block![1]).toMatch(/--offset-left: 16px !important;/);
  });
});

describe('署名到着の札との位置関係（2026-10-07）', () => {
  it('🔴 札の下に置く: 札の下端・タブバーの下端の大きい方 + 8px を測る', () => {
    const code = codeOnly(GlobalToasterSource);
    expect(code).toMatch(/ipad-arrival-cards/);
    expect(code).toMatch(/Math\.max\(/);
  });
});
