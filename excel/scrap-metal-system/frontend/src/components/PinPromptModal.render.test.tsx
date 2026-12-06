// @vitest-environment jsdom
//
// 大王 2026-08-22:「右上に×があるから『入力せずに戻る』は機能が重複している」
// 「PIN を忘れた時にパスワードで直接通す機能も要らない、下の『PIN を忘れた場合』で
// 再設定画面へ送ればよい」。この2点を削った形を固定する。

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
const verifyPin = vi.hoisted(() => vi.fn());
vi.mock('../api/auth', () => ({ authApi: { verifyPin: (...a: unknown[]) => verifyPin(...a) } }));

import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PinPromptModal from './PinPromptModal';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

afterEach(cleanup);
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));

function renderModal(onCancel = vi.fn()) {
  useAuthStore.setState({ operatorName: '田中' });
  render(
    <MemoryRouter>
      <PinPromptModal onSuccess={vi.fn()} onCancel={onCancel} />
    </MemoryRouter>
  );
  return onCancel;
}

describe('PinPromptModal — 出口は×と「PIN を忘れた場合」の2つだけ', () => {
  it('閉じるボタン(×)と PIN 欄がある', () => {
    renderModal();
    expect(screen.getByLabelText('閉じる')).not.toBeNull();
    expect(screen.getByLabelText('PIN')).not.toBeNull();
  });

  it('🔴「入力せずに戻る」は出さない(×と機能重複のため削除済み)', () => {
    renderModal();
    expect(screen.queryByText('入力せずに戻る')).toBeNull();
  });

  it('🔴 パスワードで代替する導線は出さない(「PIN を忘れた場合」に一本化)', () => {
    renderModal();
    expect(screen.queryByText(/ログインパスワードで入る/)).toBeNull();
    expect(screen.queryByLabelText('ログインパスワード')).toBeNull();
  });

  it('「PIN を忘れた場合」とログアウトの導線は残る', () => {
    renderModal();
    expect(screen.getByText('PIN を忘れた場合')).not.toBeNull();
    expect(screen.getByText('ログアウト')).not.toBeNull();
  });

  it('×を押すと onCancel が呼ばれる', () => {
    const onCancel = renderModal();
    screen.getByLabelText('閉じる').click();
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('PinPromptModal — UI language', () => {
  it.each([
    ['ja-JP', 'PIN を入力', '確認', 'PIN を忘れた場合'],
    ['zh-CN', '输入 PIN', '确认', '忘记 PIN'],
    ['en-US', 'Enter PIN', 'Confirm', 'Forgot PIN'],
  ] as const)('renders %s without changing PIN behavior', (locale, title, confirm, forgot) => {
    useLayoutStore.setState({ locale });
    renderModal();

    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByRole('button', { name: confirm })).toBeTruthy();
    expect(screen.getByRole('button', { name: forgot })).toBeTruthy();
    expect((screen.getByLabelText('PIN') as HTMLInputElement).maxLength).toBe(4);
  });
});

/**
 * 🔴 <b>消したものだけでなく、残したものも固定する。</b>
 *
 * <p>⚠️ 変異テストで判明: 上の describe は「削った 2 つが出ないこと」しか見ておらず、
 * <b>Escape で閉じられる</b>／<b>誰としてログイン中かを出す</b>を壊す変異が
 * 1 つも赤くならなかった。どちらも大王が今日わざわざ要求したもので、
 * 消したい 2 つと同じファイルに同居している ——「片付けのついでに巻き添えで消える」
 * のが一番あり得る消え方なので、ここで固定する。</p>
 *
 * <p>今日いちばん効いた形の再利用: 「消えるべきものが消えた」と
 * 「<b>消えてはいけないものが残っている</b>」は<b>別々に</b>確かめる。</p>
 */
describe('PinPromptModal — 残すもの（巻き添えで消させない）', () => {
  it('PIN は画面上で伏せ字になる', () => {
    renderModal();
    expect((screen.getByLabelText('PIN') as HTMLInputElement).type).toBe('password');
  });

  it('🔴 Escape で閉じられる', () => {
    const onCancel = renderModal();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalled();
  });

  it('⚠️ IME の変換確定（isComposing）では閉じない', () => {
    const onCancel = renderModal();
    fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('🔴 誰としてログイン中かを出す（複数アカウントでどの PIN か判らなくなる）', () => {
    renderModal();
    expect(screen.getByText(/田中/)).not.toBeNull();
    expect(screen.getByText(/としてログイン中/)).not.toBeNull();
  });

  it('× を押すと閉じる（存在だけでなく効くことまで）', () => {
    const onCancel = renderModal();
    fireEvent.click(screen.getByLabelText('閉じる'));
    expect(onCancel).toHaveBeenCalled();
  });

  it('「PIN を忘れた場合」と「ログアウト」は残っている', () => {
    renderModal();
    expect(screen.getByText('PIN を忘れた場合')).not.toBeNull();
    expect(screen.getByText('ログアウト')).not.toBeNull();
  });
});

/**
 * Enter で「確認」を押したことになる（2026-09-01 L-01）。
 * form の暗黙送信は submit ボタンが disabled の間に押した端末で以後効かない
 * ことがあり、実測で「Enter が効かない」が出た。input 側の onKeyDown で明示送信する。
 */
describe('PinPromptModal — Enter 送信', () => {
  it('4桁入力後の Enter で verifyPin が飛ぶ', () => {
    verifyPin.mockClear();
    verifyPin.mockResolvedValue({});
    renderModal();
    const input = screen.getByLabelText('PIN');
    fireEvent.change(input, { target: { value: '4726' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(verifyPin).toHaveBeenCalledTimes(1);
  });

  it('4桁未満の Enter では送信しない', () => {
    verifyPin.mockClear();
    verifyPin.mockResolvedValue({});
    renderModal();
    const input = screen.getByLabelText('PIN');
    fireEvent.change(input, { target: { value: '47' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(verifyPin).not.toHaveBeenCalled();
  });

  it('IME 変換確定の Enter では送信しない', () => {
    verifyPin.mockClear();
    verifyPin.mockResolvedValue({});
    renderModal();
    const input = screen.getByLabelText('PIN');
    fireEvent.change(input, { target: { value: '4726' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(verifyPin).not.toHaveBeenCalled();
  });
});

describe('PinPromptModal — 断られた理由を取り違えない', () => {
  /** PIN を 4 桁入れて送信する。送信釦は 4 桁揃うまで disabled。 */
  async function submitPin() {
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '確認' }));
    return (await screen.findByRole('alert')).textContent ?? '';
  }

  it('🔴 後端が答えなかったとき「PIN が違います」と言わない（合っている PIN を打ち直させる形）', async () => {
    // 網絡断: response が無いので status も data.error も取れない
    verifyPin.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    renderModal();
    const text = await submitPin();
    expect(text).not.toContain('PIN が違います');
    expect(text).toContain('サーバーに接続できません');
  });

  it('401 のときは従来どおり「PIN が違います」（後端が文言を返さなかった場合の既定）', async () => {
    verifyPin.mockRejectedValueOnce({ response: { status: 401, data: {} } });
    renderModal();
    expect(await submitPin()).toContain('PIN が違います');
  });

  it('陽性対照: 後端が理由を返したらそれをそのまま出す', async () => {
    verifyPin.mockRejectedValueOnce({ response: { status: 429, data: { error: 'PIN の入力を5分間停止しています' } } });
    renderModal();
    expect(await submitPin()).toContain('5分間停止');
  });

  it('文言を返さない 429 は「しばらく入力できません」', async () => {
    verifyPin.mockRejectedValueOnce({ response: { status: 429, data: {} } });
    renderModal();
    const text = await submitPin();
    expect(text).toContain('しばらく入力できません');
    expect(text).not.toContain('サーバーに接続できません');
  });

  it('500 も「PIN が違います」ではなく繋がらない旨を出す', async () => {
    verifyPin.mockRejectedValueOnce({ response: { status: 500, data: {} } });
    renderModal();
    const text = await submitPin();
    expect(text).not.toContain('PIN が違います');
    expect(text).toContain('サーバーに接続できません');
  });
});
