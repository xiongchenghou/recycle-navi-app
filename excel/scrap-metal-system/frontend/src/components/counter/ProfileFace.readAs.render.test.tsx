// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ProfileFace } from './CounterFaces';

// jsdom には scrollIntoView が無い（`ProfileFace` は未入力の行へ寄せる）
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

afterEach(cleanup);

/**
 * 🔴 <b>置いた証件の結果を、その場で返す</b>（大王 2026-09-19 実機:
 * 「让这个用户扫描这个驾照，按理说应该有个地方显示驾照的」）。
 *
 * <p>法人の 2 枚目は<b>会社</b>の頁なので、担当者が自分の証件を台に置いた直後なのに
 * 画面のどこにも自分が出て来ず、いきなり本店所在地を聞かれていた。
 * 頁の並び（会社が先・人が後）は大王が 2026-09-18 に草案で確認した物なので<b>動かさない</b> ——
 * 代わりに、読み取れた名前を「証明書をお取りください」の帯へ 1 行足す。</p>
 */
const base = {
  registrationKind: 'CORPORATE' as const,
  name: '（株）橘建',
  address: '',
  phone: '',
  plate: { region: '横浜', plateClass: '200', kana: 'え', number: '87' },
  fromIdDoc: true,
  onChangeName: () => {},
  onChangeAddress: () => {},
  onChangePhone: () => {},
  onConfirm: () => {},
  onBack: null,
};

describe('会社の頁に、たったいま読み取れた担当者の名前を返す', () => {
  it('🔴 読み取れた名前が画面に出る', () => {
    render(<ProfileFace {...base} readName="試験 太郎" />);
    expect(screen.getByTestId('counter-read-as').textContent).toContain('試験 太郎');
  });

  it('読み取りから来ていない便（申告の経路）では出ない', () => {
    render(<ProfileFace {...base} fromIdDoc={false} readName="試験 太郎" />);
    expect(screen.queryByTestId('counter-read-as')).toBeNull();
  });

  it('名前が読めなかった便では名前の行を出さない（空欄を見せない）', () => {
    render(<ProfileFace {...base} readName={undefined} />);
    expect(screen.queryByTestId('counter-read-as')).toBeNull();
  });

  it('🔴 確認頁の黄帯「証明書をお取りください」はもう出さない（2026-10-16 廃止・合図は署名頁の覆いへ）', () => {
    render(<ProfileFace {...base} readName="試験 太郎" />);
    expect(screen.queryByTestId('counter-take-back')).toBeNull();
    expect(screen.queryByText('証明書をお取りください')).toBeNull();
    // 名前の行は黄帯の中から独り立ちして残る
    expect(screen.getByTestId('counter-read-as').textContent).toContain('試験 太郎');
  });

  it('個人の頁には出さない —— 氏名は 1 行目に在るので二度言う形になる', () => {
    render(<ProfileFace {...base}  name="試験 太郎" readName={undefined} />);
    expect(screen.queryByTestId('counter-read-as')).toBeNull();
  });
});


describe('選択した会社と来店者の情報を区別する', () => {
  it('会社は名前だけ表示し、氏名・住所・電話は本人の値を保持する', () => {
    render(<ProfileFace {...base}  name="合成 太郎" address="本人住所"
      phone="000-0000-0011"
      companySummary={{ name: '合成会社' }} />);
    const company = screen.getByTestId('counter-company-summary');
    expect(company.textContent).toContain('合成会社');
    expect(company.textContent).not.toContain('会社住所');
    expect(company.textContent).not.toContain('000-0000-9999');
    expect(screen.getByTestId('counter-row-name-value').textContent).toContain('合成 太郎');
    expect(screen.getByTestId('counter-row-address-value').textContent).toContain('本人住所');
    expect(screen.getByTestId('counter-row-phone-value').textContent?.replace(/\D/g, '')).toBe('00000000011');
    expect(screen.queryByTestId('counter-row-age')).toBeNull();
    expect(within(company).queryByRole('button')).toBeNull();
  });

  it('個人では会社要約を追加しない', () => {
    render(<ProfileFace {...base}  />);
    expect(screen.queryByTestId('counter-company-summary')).toBeNull();
  });
});
