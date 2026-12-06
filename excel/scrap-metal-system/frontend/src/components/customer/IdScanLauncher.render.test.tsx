// @vitest-environment jsdom
//
// 一键 + ▾（第 2 便 2-B・下半段）。**畳むのであって削るのではない**。
//
// ⚠️ 既定ロケールは中文なので、日本語で断言する前に切り替える。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import IdScanLauncher from './IdScanLauncher';
import Modal from '../ui/Modal';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { IdDocumentAction, ScannerAvailability } from '../../utils/idDocument';

/**
 * jsdom は `matchMedia` を持たない。`useIsMobile` は幅と matchMedia の両方を見るので、
 * <b>両方揃えないと「PC のつもりで手機を測る」</b>ことになる。
 */
function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: width < 768,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  setViewport(1280);
});
afterEach(() => cleanup());

type Kind = 'copied' | 'hidden' | 'scanning' | 'unconfirmed';

/**
 * 🔴 <b>▾ が出るのは「入口が 2 つ在る日」だけ</b>（確認待ち＋画像あり: 主役＝確認／畳まれる側＝証件を見る）。
 * markOnly（コピー済にする）を拿掉した（2026-10-06）ので、それ以外の日は入口が 0〜1 件。
 * だから ▾ の作法（閉じ方・Escape・IME）を見る用例は `mountWithMenu` で立てる。
 */
function mount(
  availability: ScannerAvailability = 'online',
  kind: Kind = 'copied',
  customerKnown = true,
  needsReview = false,
  hasImages = false
) {
  const onAction = vi.fn<(a: IdDocumentAction) => void>();
  render(
    <IdScanLauncher
      state={(kind === 'copied' ? { kind, dateText: '09/03' } : { kind }) as never}
      availability={availability}
      customerKnown={customerKnown}
      needsReview={needsReview}
      hasImages={hasImages}
      onAction={onAction}
    />
  );
  return { onAction };
}

/** ▾ が在る形（確認が主役）で立てる */
function mountWithMenu() {
  return mount('online', 'unconfirmed', true, true, true);
}

async function click(el: HTMLElement) {
  await act(async () => { fireEvent.click(el); });
}

/** ▾ を開く */
async function openMore() {
  await click(screen.getByTestId('id-scan-more'));
}

describe('一键（小札を押す＝その場で始まる）', () => {
  it('確認待ちの小札を押すと「確認」が即はじまる（弾窓は出ない）', async () => {
    const { onAction } = mount('online', 'unconfirmed', true, true);
    await click(screen.getByText('本人確認 要確認'));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0].key).toBe('review');
  });

  it('画像が在る済の小札を押すと「証明書を見る」が始まる', async () => {
    const { onAction } = mount('online', 'copied', true, false, true);
    await click(screen.getByText(/本人確認 ✓/));
    expect(onAction.mock.calls[0][0].key).toBe('view');
  });

  it('🔴 入口が 0 件の済の小札は押せる釦にしない（markOnly 拿掉後・何も起きない物を tab 順へ置かない）', () => {
    mount('online', 'copied');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText(/本人確認 ✓/)).toBeTruthy();
  });

  /**
   * 🔴 <b>機械の在否で主役が変わらない</b>（裁定 2026-09-20）。
   *
   * <p>以前はここが分岐していた —— 繋がっていれば `scan`、居なければ `markOnly`。
   * その分岐が<b>本番で裏目に出た</b>: 隠す条件が `offline` だけで、
   * 状態が読めない `unknown` は「使える」側へ落ち、
   * 存在しない機械への依頼が飛んで赤い帯が 3 本積み上がった。
   * 分岐そのものを消したので、どの値でも同じ答えになる。</p>
   */
  it('🔴 availability が何であっても主役は同じ（確認待ちなら確認）', async () => {
    for (const availability of ['online', 'stale', 'offline', 'unknown'] as const) {
      cleanup();
      const { onAction } = mount(availability, 'unconfirmed', true, true);
      await click(screen.getByText('本人確認 要確認'));
      expect(onAction.mock.calls[0]?.[0].key, availability).toBe('review');
    }
  });

  it('読み取り中は小札がそう名乗る（前の控えの ✓ を出さない）', () => {
    mount('online', 'scanning');
    expect(screen.getByText('本人確認 読み取り中…')).toBeTruthy();
  });

  it('小札を出さない場面では ▾ も出さない（宛先の無い釦を並べない）', () => {
    mount('online', 'hidden');
    expect(screen.queryByTestId('id-scan-more')).toBeNull();
  });
});

describe('▾（畳む先が在る日だけ出る）', () => {
  /**
   * 🔴 <b>複合機の 3 通りは消えた</b>（裁定 2026-09-20
   * 「不走复合机了……按钮放在那里没啥用，不要了」）。
   * 入口が「コピー済にする」1 つになったので、普段は畳む先が無く ▾ も出ない。
   * <b>確認が主役の日だけ</b>、畳まれる側として「コピー済にする」が ▾ に入る。
   */
  it('入口が 1 つの日は ▾ そのものを出さない（空の箱を開けさせない）', () => {
    mount('online', 'unconfirmed', true, true);
    expect(screen.queryByTestId('id-scan-more')).toBeNull();
    // 陽性対照 —— 小札は出ていて、押せば「確認」が始まる
    expect(screen.getByText('本人確認 要確認')).toBeTruthy();
  });

  it('確認待ち＋画像ありの日は ▾ が出て、「証明書を見る」へ到達できる。コピー済にするは無い', async () => {
    const { onAction } = mountWithMenu();
    await openMore();
    expect(screen.queryByText('コピー済にする（紙のみ）')).toBeNull();
    await click(screen.getByText('証明書を見る'));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0].key).toBe('view');
  });

  /**
   * 🔴 <b>消した入口が ▾ の中に戻っていないこと。</b>
   * 否定の断言なので、先に肯定の対照（▾ が開いていて中身が在る）を取る。
   */
  it('🔴 複合機の 3 通りも「先に原稿台へ」も戻っていない', async () => {
    mountWithMenu();
    await openMore();
    const labels = screen.queryAllByRole('menuitem').map((el) => el.textContent ?? '');
    expect(labels.length, '▾ が空。断言が空転している').toBeGreaterThan(0);
    for (const gone of ['複合機', 'スキャンだけ', 'コピーだけ']) {
      expect(labels.some((l) => l.includes(gone)), gone).toBe(false);
    }
    expect(screen.queryByTestId('id-scan-menu-place-first')).toBeNull();
  });

  /* ── ▾ の作法。複合機とは無関係なので、そのまま残す ── */

  it('押したら閉じる（開きっぱなしで伝票を覆わない）', async () => {
    mountWithMenu();
    await openMore();
    await click(screen.getByText('証明書を見る'));
    expect(screen.queryByTestId('id-scan-menu')).toBeNull();
  });

  it('外を押したら閉じる', async () => {
    mountWithMenu();
    await openMore();
    await act(async () => { fireEvent.mouseDown(document.body); });
    expect(screen.queryByTestId('id-scan-menu')).toBeNull();
  });

  it('Escape closes only the menu and restores its trigger without starting an action', async () => {
    const { onAction } = mountWithMenu();
    await openMore();
    screen.getAllByRole('menuitem')[0].focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('id-scan-menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('id-scan-more'));
    expect(onAction).not.toHaveBeenCalled();
  });

  it('IME cancellation does not close the entry menu', async () => {
    mountWithMenu();
    await openMore();
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(document, { key: 'Escape', keyCode: 229 });
    expect(screen.getByTestId('id-scan-menu')).toBeTruthy();
  });

  it('one Escape does not also close the host modal', async () => {
    const onHostClose = vi.fn();
    render(<Modal title="Host" onClose={onHostClose}>
      <IdScanLauncher
        state={{ kind: 'unconfirmed' }}
        availability="online"
        needsReview
        hasImages
        onAction={vi.fn()}
      />
    </Modal>);
    await openMore();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('id-scan-menu')).toBeNull();
    expect(onHostClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onHostClose).toHaveBeenCalledOnce();
  });
});

/* ══════════════════════════════════════════════════════════════════
   手機（375px）—— 行に 2 つ目の的を置けないので「一覧が先」
   ══════════════════════════════════════════════════════════════════ */

describe('🔴 手機は小札そのものが一覧を開く', () => {
  beforeEach(() => setViewport(375));

  /**
   * 実測（375px 実ブラウザ）: 小札の隣に独立した ▾ を置くと、
   * 見出しを包む `<label>` が 51 → 24px に潰れて「顧客名」が小札へ重なる。
   * 薬の中へ入れても 12px 足りない。だから行には的を 1 つしか置けない。
   */
  it('行に 2 つ目の的を置かない（▾ そのものが出ない）', () => {
    mountWithMenu();
    expect(screen.queryByTestId('id-scan-more')).toBeNull();
  });

  /**
   * 🔴 かつては 4 つ並んでいた。複合機の 3 通りが消えて<b>1 つ</b>になった
   * （裁定 2026-09-20）。<b>並べ方が違うだけで、できることは PC と同じ</b>という
   * この節の趣旨は変わらない —— 幅を理由に機能を落とした前例
   *（`slipItemColumns` の節）を繰り返さないための場所。
   */
  it('小札を押すと一覧が開き、残った入口が並ぶ', async () => {
    mountWithMenu();
    await click(screen.getByText('本人確認 要確認'));
    const items = screen.queryAllByRole('menuitem').map((el) => el.textContent ?? '');
    expect(items).toHaveLength(2);
    expect(items[0]).toContain('読み取った内容を確認');
    expect(items[1]).toContain('証明書を見る');
    expect(items.some((l) => l.includes('コピー済にする'))).toBe(false);
  });

  it('一覧のどれを押しても、その入口が始まる', async () => {
    const { onAction } = mountWithMenu();
    await click(screen.getByText('本人確認 要確認'));
    await click(screen.getByText('証明書を見る'));
    expect(onAction.mock.calls[0]?.[0].key).toBe('view');
  });

  it('Escape on mobile returns to the badge because there is no separate arrow button', async () => {
    const { onAction } = mountWithMenu();
    const trigger = screen.getByText('本人確認 要確認').closest('button')!;
    await click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('id-scan-menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(onAction).not.toHaveBeenCalled();
  });
});

/* ══════════════════════════════════════════════════════════════════
   顧客未定 —— 小札そのものが出なくなった（裁定 2026-09-20）
   ══════════════════════════════════════════════════════════════════ */

/**
 * 🔴 顧客が決まる前の「誘い」（`offer`）は<b>返らなくなった</b>。
 * 押せる入口が 1 つも残っていないので、名乗る物が無い。
 *
 * <p><b>出口は塞いでいない</b> —— 顧客未定の受付の入口は同じ識別行の右端の
 * 「OCR へ渡す」（`CounterHandoffButton`）で、<b>車号だけの受付でも押せる</b>。
 * 「毎単 OCR へ渡す」は裁定 2026-09-17 そのもの。</p>
 */
describe('🔴 顧客が決まる前は小札を出さない', () => {
  it('小札が hidden なら何も描かない（宛先の無い釦を並べない）', () => {
    mount('online', 'hidden', false);
    expect(screen.queryByTestId('id-scan-more')).toBeNull();
    expect(screen.queryByText('本人確認 読む')).toBeNull();
  });

  /**
   * 🔴 出口が<b>別の釦として実在する</b>ことを、同じ画面の作りから取る。
   * これが消えた日は、顧客未定の客に対して道が 1 本も無くなる。
   */
  it('🔴 出口は開単頁の「OCR へ渡す」（同じ識別行に在る）', async () => {
    const slip = await import('../SlipForm?raw').then((m) => m.default as string);
    expect(slip).toContain('CounterHandoffButton');
    expect(slip).toContain('IdScanLauncher');
  });
});

describe('「✎ 修正」の後の緑の札（大王 2026-10-27・裁定 148）', () => {
  const corrected = { text: '✓ 修正済', title: '氏名を修正しました' };

  it('🔴 証明書の小札が出ない客（控え無し）でも、修正の後は「✓ 修正済」を出す・押せない札', () => {
    const { container } = render(
      <IdScanLauncher state={{ kind: 'hidden' }} availability="online" customerKnown needsReview={false}
        hasImages={false} onAction={vi.fn()} corrected={corrected} />
    );
    expect(screen.getByText('✓ 修正済')).toBeTruthy();
    expect(container.querySelector('button')).toBeNull();
  });

  it('修正していなければ、控え無しの客には今までどおり何も出さない', () => {
    const { container } = render(
      <IdScanLauncher state={{ kind: 'hidden' }} availability="online" customerKnown needsReview={false}
        hasImages={false} onAction={vi.fn()} />
    );
    expect(container.textContent).toBe('');
  });
});
