// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';

/** 裁定 231〔仮番〕: 足りないのが電話だけでも鍵盤は自動で開かない。客が読み取り結果を確かめられるよう確認頁に留まる */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale: 'ja-JP', setLocale: () => {} }) }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const base = { sessionId: 's1', name: '合成 太郎', address: '合成市1-2', phone: '', strict: true, idName: '合成 太郎',
  plate: { region: '相模', plateClass: '300', kana: 'さ', plateNo: '1234' }, fromIdDoc: true,
  onChangeName: vi.fn(), onChangeAddress: vi.fn(), onChangePhone: vi.fn(), onBack: vi.fn(), onNotMe: vi.fn(),
  registrationKind: 'INDIVIDUAL' as const, onPickRegistrationKind: vi.fn(), onConfirm: vi.fn() };
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const pad = () => screen.queryByTestId('counter-phone-pad');

describe('電話だけ足りない便でも確認頁に留まる', () => {
  it('🔴 どれだけ待っても鍵盤は開かず、読み取った氏名が見えたまま', () => {
    render(<ProfileFace {...base} />);
    wait(60_000);
    expect(pad()).toBeNull();
    expect(document.body.textContent).toContain('合成 太郎');
    expect(document.body.textContent).toContain('counterTablet.profile.phoneEnterCta');
  });

  it('電話の行を押すと開き、戻れば確認頁へ帰って開き直さない', () => {
    render(<ProfileFace {...base} />);
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    expect(pad()).toBeTruthy();
    fireEvent.click(screen.getByTestId('counter-phone-back'));
    expect(pad()).toBeNull();
    wait(60_000);
    expect(pad()).toBeNull();
  });
});
