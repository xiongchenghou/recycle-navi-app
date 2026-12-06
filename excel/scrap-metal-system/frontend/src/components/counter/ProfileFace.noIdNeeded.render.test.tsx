// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

/** 今回は証明書は不要です（大王 2026-11-27・D 稿 SH3rsGDV3irvbcfnsK31Sj）。実物の i18n で描く */
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);
const base = { name: '見本 太郎', address: '見本市見本町 1-2-3', phone: '09000000000',
  plate: { region: '湘南', plateClass: '300', kana: 'あ', plateNo: '1234' }, fromIdDoc: true,
  onChangeName: vi.fn(), onChangeAddress: vi.fn(), onChangePhone: vi.fn(), onConfirm: vi.fn(), onBack: vi.fn(), onNotMe: vi.fn(),
  registrationKind: 'INDIVIDUAL' as const, onPickRegistrationKind: vi.fn() };
const slot = () => screen.getByTestId('counter-no-id-slot');

describe('確認頁の「今回は証明書…」の席', () => {
  it('🔴 前回の写しの客は緑の「今回は証明書は不要です」', () => {
    render(<ProfileFace {...base} noIdNeeded="reused" />);
    expect(screen.getByTestId('counter-no-id-needed').textContent).toContain('今回は証明書は不要です');
    expect(screen.queryByTestId('counter-manual-source')).toBeNull();
  });

  it('申告の道は「今回は証明書なしで進めます」（「不要」と言わない）', () => {
    render(<ProfileFace {...base} fromIdDoc={false} declaration noIdNeeded="declaration" />);
    expect(screen.getByTestId('counter-manual-source').textContent).toBe('今回は証明書なしで進めます');
    expect(screen.queryByTestId('counter-no-id-needed')).toBeNull();
  });

  it('🔴 証明書を読んだ客にも同じ高さの空の席がある（出る客と出ない客で下の名簿が同じ位置・裁定 111）', () => {
    const view = render(<ProfileFace {...base} />);
    expect(slot().className).toContain('h-[40px]');
    expect(slot().textContent).toBe('');
    const next = slot().nextElementSibling;
    view.rerender(<ProfileFace {...base} noIdNeeded="reused" />);
    expect(slot().className).toContain('h-[40px]');
    expect(slot().nextElementSibling).toBe(next);
  });

  it('法人の頁は席を持たない（取引先の帯が在る）', () => {
    render(<ProfileFace {...base} registrationKind="CORPORATE" companySummary={{ name: '見本金属', phone: '' } as never} noIdNeeded="reused" />);
    expect(screen.queryByTestId('counter-no-id-slot')).toBeNull();
  });

  it('🔴 申告の道（年齢の行が出て 4 行）は行を 86px に詰め、1024×744 で電話の行まで全部見せる（大王 2026-11-27「电话号码显示不全」）', () => {
    const view = render(<ProfileFace {...base} fromIdDoc={false} declaration age="45" noIdNeeded="declaration" />);
    for (const id of ['counter-row-name', 'counter-row-address', 'counter-row-age', 'counter-row-phone']) {
      expect(screen.getByTestId(id).className).toContain('min-h-[86px]');
      expect(screen.getByTestId(id).className).not.toContain('min-h-[104px]');
    }
    view.rerender(<ProfileFace {...base} noIdNeeded="reused" />);
    expect(screen.getByTestId('counter-row-phone').className).toContain('min-h-[104px]');
  });
});
