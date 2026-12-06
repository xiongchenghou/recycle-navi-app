// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ProfileFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CounterRegistrationKind } from '../../utils/counterFlow';
import page from '../../pages/CounterTabletPage.tsx?raw';

vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 880, height: 400 }] }));
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

function profile(kind: CounterRegistrationKind, onPick: (kind: CounterRegistrationKind) => void) {
  return render(<ProfileFace registrationKind={kind} onPickRegistrationKind={onPick}
    name="合成 太郎" address="合成市1-2" phone="09000000000"
    plate={{ region: '', plateClass: '', kana: '', plateNo: '8888' }} fromIdDoc={false}
    onChangeName={() => {}} onChangeAddress={() => {}} onChangePhone={() => {}}
    onConfirm={() => {}} onBack={() => {}} />);
}

/** #427: 登録形式は確認頁上部の切替。1 回押せば記録し、二度目の確認や独立頁を要求しない。 */
describe('登録形式: 確認頁上部で1回切替', () => {
  it.each(['INDIVIDUAL', 'CORPORATE', 'SOLE_PROPRIETOR'] as const)('%s を1回押すと、その選択を1回渡す', kind => {
    const onPick = vi.fn();
    profile('INDIVIDUAL', onPick);
    fireEvent.click(screen.getByTestId(`counter-kind-${kind}`));
    expect(onPick).toHaveBeenCalledExactlyOnceWith(kind);
    expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
  });

  it('登録形式専用の確認／戻るは出さない（v3.2: 資料頁から読み取り頁へも戻らない）', () => {
    profile('INDIVIDUAL', () => {});
    expect(screen.queryByTestId('counter-kind-next')).toBeNull();
    expect(screen.queryByTestId('counter-kind-back')).toBeNull();
    expect(screen.queryByTestId('counter-profile-back')).toBeNull();
  });

  it('前の選択が光り、本人資料と同時に選び直せる', () => {
    profile('CORPORATE', () => {});
    expect(screen.getByTestId('counter-kind-CORPORATE').getAttribute('aria-pressed')).toBe('true');
  });

  it('接線: 資料頁から従来の登録選択APIへ渡す', () => {
    const at = page.indexOf('<ProfileFace');
    const block = page.slice(at, page.indexOf('/>', at));
    expect(block).toMatch(/onPickRegistrationKind=\{\(?kind\)? => \{ void chooseRegistration\(kind\); \}\}/);
    expect(page).not.toContain('<RegistrationKindFace');
  });
});
