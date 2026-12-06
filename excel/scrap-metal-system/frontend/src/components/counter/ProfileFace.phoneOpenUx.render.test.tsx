// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
const ux = vi.hoisted(() => vi.fn());
vi.mock('../../hooks/useCounterUx', async original => ({ ...await original<object>(), trackCounterUx: ux }));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale: 'ja-JP', setLocale: () => {} }) }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
import { ProfileFace } from './CounterFaces';

/**
 * OCR iPad 流程改版 第①便の埋点（A #1533 意見①）: 確認頁で電話の行を押して鍵盤を開いた回を、
 * 電話が入っていたか空だったかで分けて数える。呼び出し側を消すと 2 週間後に 0 と読まれ「誰も開かなかった」に化けるので、ここで守る。
 * ⚠️ 数えるのは確認頁の電話（DRIVER）の入口だけ（意見②）。
 */
afterEach(() => { cleanup(); ux.mockReset(); });

const base = { sessionId: 's1', name: '合成 太郎', address: '合成市1-2', strict: true, idName: '合成 太郎',
  plate: { region: '相模', plateClass: '300', kana: 'さ', plateNo: '1234' }, fromIdDoc: true,
  onChangeName: vi.fn(), onChangeAddress: vi.fn(), onChangePhone: vi.fn(), onBack: vi.fn(), onNotMe: vi.fn(),
  registrationKind: 'INDIVIDUAL' as const, onPickRegistrationKind: vi.fn(), onConfirm: vi.fn() };
const opens = () => ux.mock.calls.filter(c => String(c[1]).startsWith('phone-open-'));

describe('電話の鍵盤を開いた回の記録', () => {
  it.each([
    ['', 'phone-open-empty'],
    ['09000000000', 'phone-open-prefilled'],
  ])('電話 %j の行を押すと TAP / %s を 1 回だけ記録する', (phone, control) => {
    render(<ProfileFace {...base} phone={phone} />);
    expect(opens()).toHaveLength(0);
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    expect(screen.getByTestId('counter-phone-pad')).toBeTruthy();
    expect(opens()).toEqual([['TAP', control]]);
  });
});
