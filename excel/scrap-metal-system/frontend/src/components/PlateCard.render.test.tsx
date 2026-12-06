// @vitest-environment jsdom
//
// この 1 ファイルだけ jsdom で走らせる（vite.config.ts は触らない）。
// 全体を jsdom にすると既存 1,276 例が遅くなり、node 前提で書かれた意図も変わる。
//
// **なぜ描画テストを入れたか（大王裁定 2026-08-15）。**
// 今回の 2 つの欠陥はどちらも人が実ブラウザで押して初めて見つかり、
// 既存 1,276 例は 1 件も止めなかった。守衛テストは `?raw` の**文字列の形**しか見ないので、
// 実引数を変える・定数を空にする・2 つ目の呼び出し口を直し忘れる、のどれも素通りする。
// ここでは「画面に何が出て、押すと何が起きるか」だけを見る。

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import PlateCard from './PlateCard';
import { useLayoutStore } from '../stores/useLayoutStore';

afterEach(cleanup);
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));

/** 点線ゴースト枠の数（PLATE_GHOST_BOX は border-dashed を含む） */
const ghostCount = (c: HTMLElement) => c.querySelectorAll('.border-dashed').length;

describe('空欄は「押せる枠」として見えている（大王「100/200/300 の機能が無い」）', () => {
  it('編集できて空 → hover 抜きで点線枠と例示が出ている', () => {
    // RTL は hover を起こさない。つまりこの断言が通る＝**マウスを乗せなくても見えている**。
    // 元の不具合は鉛筆が opacity-0 group-hover:opacity-100 で、指では永久に出なかった
    const { container } = render(
      <PlateCard region="" plateClass="" plateKana="" plateNo="8359" onSave={vi.fn()} />
    );
    expect(screen.getByText('100')).toBeTruthy();  // 分類番号の例示
    expect(screen.getByText('地域')).toBeTruthy();
    // 空いている 3 枠（地名・分類番号・かな）ちょうど。車号は埋まっているので枠は付かない。
    // 「2 つ以上」のような緩い数え方だと、1 枠だけ点線を外しても気づけない（変異で実証済み）
    expect(ghostCount(container)).toBe(3);
    // 無情報の「—」へ戻っていないこと
    expect(screen.queryByText('—')).toBeNull();
  });

  it.each([
    ['分類番号', '100'],
    ['地域', '地域'],
  ])('%s の例示は、それ自身が点線枠の中に出ている', (_slot, text) => {
    // 例示が出ていても枠が無ければ「押せる場所」には見えない。
    // 枠と文字は別々に消せるので、両方が同じ場所に在ることを見る
    render(<PlateCard region="" plateClass="" plateKana="" plateNo="8359" onSave={vi.fn()} />);
    expect(screen.getByText(text).closest('.border-dashed')).not.toBeNull();
  });

  it('値が入っている → 点線枠は消えてナンバーの面が戻る', () => {
    const { container } = render(
      <PlateCard region="相模" plateClass="300" plateKana="あ" plateNo="8359" onSave={vi.fn()} />
    );
    expect(screen.getByText('300')).toBeTruthy();
    expect(screen.getAllByText('相模').length).toBeGreaterThan(0);
    expect(ghostCount(container)).toBe(0);
  });

  it('読み取り専用（onSave なし）→ 「—」のままで点線は 1 つも出ない', () => {
    // 出納帳の詳細はこれ。押せないのに「入りますよ」と誘ってはいけない
    const { container } = render(<PlateCard region="" plateClass="" plateKana="" plateNo="8359" />);
    expect(ghostCount(container)).toBe(0);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.queryByText('100')).toBeNull();
  });
});

describe('共用車牌編集の表示言語', () => {
  it.each([
    ['zh-CN', '地区', '选择地区', '搜索地区（汉字/拼音/罗马字）', '第 1 位只能输入数字'],
    ['en-US', 'Region', 'Select region', 'Search regions…', 'The first character must be a digit'],
  ] as const)('%s では操作文言だけを翻訳し、車牌値はそのまま保つ', (locale, regionLabel, dialogLabel, placeholder, error) => {
    useLayoutStore.setState({ locale });
    const { container } = render(
      <PlateCard region="" plateClass="" plateKana="" plateNo="8359" onSave={vi.fn()} />
    );

    fireEvent.click(screen.getByText(regionLabel));
    expect(screen.getByRole('dialog', { name: dialogLabel })).toBeTruthy();
    expect(screen.getByPlaceholderText(placeholder)).toBeTruthy();
    expect(screen.getAllByText('相模').length).toBeGreaterThan(0);

    fireEvent.mouseDown(document.body);
    fireEvent.click(screen.getByText('100'));
    const input = container.querySelector('[data-testid="plate-input-plateClass"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'ZZ' } });
    expect(screen.getByText(error)).toBeTruthy();
    expect(screen.getByText('83-59')).toBeTruthy();
  });
});

describe('打ち間違いに理由が出る（大王「打っても何も言わない」）', () => {
  const openClassField = () => {
    const { container } = render(
      <PlateCard region="" plateClass="" plateKana="" plateNo="8359" onSave={vi.fn()} />
    );
    fireEvent.click(screen.getByText('100'));
    const input = container.querySelector('[data-testid="plate-input-plateClass"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    return input;
  };

  it.each([
    ['ZZ', '1桁目は数字だけです'],
    ['9999', '3桁までです'],
    ['A', '1桁目は数字だけです'],
  ])('%s を打つと「%s」が画面に出る', (typed, message) => {
    const input = openClassField();
    fireEvent.change(input, { target: { value: typed } });
    expect(screen.getByText(message)).toBeTruthy();
  });

  it('3B0 は使える英字を並べて見せる', () => {
    const input = openClassField();
    fireEvent.change(input, { target: { value: '3B0' } });
    expect(screen.getByText(/A C F H K L M P X Y/)).toBeTruthy();
  });

  it('正しく打ち直せば理由は消える', () => {
    const input = openClassField();
    fireEvent.change(input, { target: { value: 'ZZ' } });
    expect(screen.getByText('1桁目は数字だけです')).toBeTruthy();
    fireEvent.change(input, { target: { value: '300' } });
    expect(screen.queryByText('1桁目は数字だけです')).toBeNull();
  });
});

describe('消したら「消す」が本当に伝わる（実測で偽の成功だった）', () => {
  it('値を空にして確定すると、onSave に空文字が渡る', () => {
    // undefined に化けると JSON.stringify が鍵ごと落とし、後端は {} を受けて 200 を返す。
    // 画面だけ消えて「保存しました」と出て、開き直すと値が戻る
    const onSave = vi.fn();
    const { container } = render(
      <PlateCard region="" plateClass="300" plateKana="" plateNo="8359" onSave={onSave} />
    );
    fireEvent.click(screen.getByText('300'));
    const input = container.querySelector('[data-testid="plate-input-plateClass"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSave).toHaveBeenCalledTimes(1);
    const [field, value] = onSave.mock.calls[0];
    expect(field).toBe('plateClass');
    expect(value).toBe('');
    expect(value).not.toBeUndefined();
  });

  it('値を変えて確定すると、その値が渡る', () => {
    const onSave = vi.fn();
    const { container } = render(
      <PlateCard region="" plateClass="" plateKana="" plateNo="8359" onSave={onSave} />
    );
    fireEvent.click(screen.getByText('100'));
    const input = container.querySelector('[data-testid="plate-input-plateClass"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '300' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSave).toHaveBeenCalledWith('plateClass', '300');
  });
});

describe('款 2「精致简洁」の見た目（大王 2026-10-25 客户页改版 ③）', () => {
  it('compact は 1 行・高さ 32px に地名＋分類番号・かな・番号が並ぶ', () => {
    render(<PlateCard compact region="川口" plateClass="330" plateKana="さ" plateNo="1234" />);
    const plate = screen.getByTestId('plate-compact');
    expect(plate.className).toContain('h-8');
    expect(plate.className).toContain('whitespace-nowrap');
    expect(plate.textContent).toBe('川口 330さ12-34');
  });

  it('compact で地名もかなも無ければ番号だけ（空の札を出さない）', () => {
    render(<PlateCard compact region="" plateClass="" plateKana="" plateNo="88" />);
    const plate = screen.getByTestId('plate-compact');
    expect(plate.children.length).toBe(1);
    expect(plate.textContent).toBe('・・-88');
  });

  it('埋め字の「・」は小さく淡く描く（面からはみ出さない）・数字はそのまま', () => {
    render(<PlateCard region="所沢" plateClass="500" plateKana="れ" plateNo="321" />);
    const face = screen.getByTestId('plate-face');
    const dots = Array.from(face.querySelectorAll('[aria-hidden="true"]')).filter((el) => el.textContent === '・');
    expect(dots.length).toBe(1);
    expect(dots[0].className).toContain('text-[0.6em]');
    expect(face.textContent).toContain('・3-21');
  });

  it('size で面の大きさが決まる（既定 md 184×92・lg 240×120）・緑は使わない', () => {
    const { unmount } = render(<PlateCard region="所沢" plateClass="500" plateKana="れ" plateNo="321" />);
    expect(screen.getByTestId('plate-face').className).toContain('w-[184px] h-[92px]');
    unmount();
    render(<PlateCard size="lg" region="所沢" plateClass="500" plateKana="れ" plateNo="321" />);
    const face = screen.getByTestId('plate-face');
    expect(face.className).toContain('w-[240px] h-[120px]');
    expect(face.outerHTML).not.toMatch(/1B6B3A|emerald|green/i);
  });
});
