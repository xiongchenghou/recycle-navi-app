// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

/** 3-11（iPad 流程改版草稿 52HLVbtLd7ojozowwZKt12）: 電話が要る便だけ、電話の行の空の『—』の場所に「係員にお伝えください」。
 *  🔴 行の下へ足すと 1024×744 の実機で枠の外へ隠れた（2026-11-13）ので、行の中の差し替えにした */
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);
const base = { name: '見本 太郎', address: '見本市見本町 1-2-3', phone: '',
  plate: { region: '湘南', plateClass: '300', kana: 'あ', plateNo: '1234' }, fromIdDoc: true,
  onChangeName: vi.fn(), onChangeAddress: vi.fn(), onChangePhone: vi.fn(), onConfirm: vi.fn(), onBack: vi.fn(), onNotMe: vi.fn(),
  registrationKind: 'INDIVIDUAL' as const, onPickRegistrationKind: vi.fn() };
const hint = () => screen.queryByTestId('counter-phone-no-phone-hint');

describe('電話の行の空欄の一言', () => {
  it('🔴 strict の便は電話の行の中（『—』の場所）に出る・行の下へ足さない', () => {
    render(<ProfileFace {...base} strict />);
    expect(hint()?.textContent).toBe('お電話をお持ちでない方は、係員にお伝えください');
    expect(screen.getByTestId('counter-row-phone').contains(hint())).toBe(true);
    expect(screen.queryByTestId('counter-row-phone-value')).toBeNull();
    expect(hint()?.getAttribute('data-no-jump')).toBe('replace');
  });

  it('🔴 電話を入れたら同じ場所が番号に差し替わる', () => {
    const view = render(<ProfileFace {...base} strict />);
    view.rerender(<ProfileFace {...base} strict phone="09000000000" />);
    expect(hint()).toBeNull();
    expect(screen.getByTestId('counter-row-phone').contains(screen.getByTestId('counter-row-phone-value'))).toBe(true);
  });

  it('とばせる便（strict でない）は出さない', () => {
    render(<ProfileFace {...base} />);
    expect(hint()).toBeNull();
  });

  it('中英も同じ所に出る', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    render(<ProfileFace {...base} strict />);
    expect(hint()?.textContent).toBe('No phone? Please tell our staff.');
    cleanup();
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<ProfileFace {...base} strict />);
    expect(hint()?.textContent).toBe('没有电话的客人，请告诉店员');
  });
});
