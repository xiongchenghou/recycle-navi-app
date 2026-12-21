// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

/** 3-9（iPad 流程改版草稿 52HLVbtLd7ojozowwZKt12 画面①）: 確認頁の見出しを客の名前の大字にする。実物の i18n で描く */
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);
const base = { name: '見本 太郎', address: '見本市見本町 1-2-3', phone: '09000000000',
  plate: { region: '湘南', plateClass: '300', kana: 'あ', plateNo: '1234' }, fromIdDoc: true,
  onChangeName: vi.fn(), onChangeAddress: vi.fn(), onChangePhone: vi.fn(), onConfirm: vi.fn(), onBack: vi.fn(), onNotMe: vi.fn(),
  registrationKind: 'INDIVIDUAL' as const, onPickRegistrationKind: vi.fn() };
const title = () => screen.getByTestId('counter-profile-title');
const titleRow = () => title().parentElement as HTMLElement;

describe('個人の確認頁', () => {
  it('🔴 見出しは「見本 太郎 様」40px・副文は初めての句', () => {
    render(<ProfileFace {...base} />);
    expect(title().textContent).toBe('見本 太郎 様');
    expect(title().style.fontSize).toBe('40px');
    expect(screen.getByTestId('counter-profile-greet').textContent).toBe('こちらの内容でよろしいですか');
    expect(screen.queryByTestId('counter-read-as')).toBeNull();
  });

  it('以前にも来た客は「いつもありがとうございます。内容をご確認ください」', () => {
    render(<ProfileFace {...base} greetReturning />);
    expect(screen.getByTestId('counter-profile-greet').textContent).toBe('いつもありがとうございます。内容をご確認ください');
  });

  it('中英は敬称を付けない', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    render(<ProfileFace {...base} name="TARO YAMADA" greetReturning />);
    expect(title().textContent).toBe('TARO YAMADA');
    expect(screen.getByTestId('counter-profile-greet').textContent).toBe('Thank you for coming again. Please check the details below.');
    cleanup();
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<ProfileFace {...base} />);
    expect(title().textContent).toBe('見本 太郎');
  });

  it('長い名前は字を小さく（省略号で切らない）・入らなければ今までの見出し', () => {
    render(<ProfileFace {...base} name="株式会社サンプル金属 営業部 山田 太郎" />);
    expect(title().textContent).toBe('株式会社サンプル金属 営業部 山田 太郎 様');
    expect(title().style.fontSize).toBe('26px');
    cleanup();
    render(<ProfileFace {...base} name={'あ'.repeat(40)} />);
    expect(title().textContent).toBe('ご確認ください');
    expect(screen.queryByTestId('counter-profile-greet')).toBeNull();
  });

  it('🔴 名前が無い便は今までの見出し —— 行の高さは名前の見出しと同じ（名前が入っても下を動かさない・裁定 111）', () => {
    const view = render(<ProfileFace {...base} name="" />);
    expect(title().textContent).toBe('ご確認ください');
    const empty = titleRow().style.height;
    view.rerender(<ProfileFace {...base} name="見本 太郎" />);
    expect(title().textContent).toBe('見本 太郎 様');
    expect(titleRow().style.height).toBe(empty);
    expect(empty).toBe('64px');
  });

  it('🔴 長い名前が折れても種別の 3 釦は縮めない（英語で右端の釦が画面からはみ出していた・2026-12-21）', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    render(<ProfileFace {...base} name="グエン ヴァン ミホン アレクサンドル クリストファー" />);
    expect(title().style.fontSize).toBe('26px');
    expect(title().style.flexShrink).toBe('1');
    const seat = screen.getByTestId('counter-kind-options').parentElement as HTMLElement;
    expect(seat.classList.contains('shrink-0')).toBe(true);
    expect(seat.classList.contains('min-w-0')).toBe(false);
  });

  it('署名し直し・印刷後の帯が出ている便は今までの見出し', () => {
    render(<ProfileFace {...base} resignNotice={{ kind: 'printed' }} />);
    expect(title().textContent).toBe('ご確認ください');
  });
});

describe('法人は今までどおり', () => {
  it('会社の頁は見出しを替えず、読み取れた名前の行を残す', () => {
    render(<ProfileFace {...base} registrationKind="CORPORATE" readName="見本 太郎" />);
    expect(title().textContent).toBe('ご確認ください');
    expect(screen.getByTestId('counter-read-as').textContent).toContain('見本 太郎');
  });
});
