// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CounterForgetStrip, CounterTakeBackOverlay } from './CounterTakeBack';
import { DetailsFace } from './CounterFaces';

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('署名頁に重ねる覆い（大王 2026-10-16・草稿 v4）', () => {
  it('草稿の文言（日本語の大見出し＋英語・中文・6 秒の案内）をそのまま出す', () => {
    render(<CounterTakeBackOverlay onClosed={() => {}} />);
    const el = screen.getByTestId('counter-take-back-overlay');
    expect(el.textContent).toContain('ご署名の前に');
    expect(el.textContent).toContain('証明書をお取りください');
    expect(el.textContent).toContain('Please take your ID card back.');
    expect(el.textContent).toContain('请取回您的证件。');
    // 精修 v2 ④（11-03）: 「6 秒で閉じます」の小字 → 青い輪の中の数（6 から）＋「画面のどこに触れても閉じます」
    expect(el.textContent).toContain('画面のどこに触れても閉じます');
    expect(el.querySelector('.ring')?.textContent).toBe('6');
  });

  it('🔴 canvas に描かない —— 覆いは canvas を持たない別の DOM（裁定 #3: 描くと署名の画像に写る）', () => {
    render(<CounterTakeBackOverlay onClosed={() => {}} />);
    expect(screen.getByTestId('counter-take-back-overlay').querySelector('canvas')).toBeNull();
    // 動画 A は SVG の線画
    expect(screen.getByTestId('counter-take-back-overlay').querySelector('svg .a-hand')).not.toBeNull();
  });

  it('6 秒で自分で閉じる（薄れる 0.3 秒の後に 1 回だけ知らせる）', () => {
    const onClosed = vi.fn();
    render(<CounterTakeBackOverlay onClosed={onClosed} />);
    act(() => { vi.advanceTimersByTime(5_999); });
    expect(onClosed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    // 薄れ始めた瞬間に押せなくなる（off）＝ 客はもう署名を書き始められる
    expect(screen.getByTestId('counter-take-back-overlay').className).toContain('off');
    act(() => { vi.advanceTimersByTime(300); });
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('🔴 どこに触れてもすぐ閉じる（6 秒を待たせない・一手も増やさない）', () => {
    const onClosed = vi.fn();
    render(<CounterTakeBackOverlay onClosed={onClosed} />);
    act(() => { vi.advanceTimersByTime(1_000); });
    fireEvent.click(screen.getByText('请取回您的证件。', { exact: false }));
    expect(screen.getByTestId('counter-take-back-overlay').className).toContain('off');
    act(() => { vi.advanceTimersByTime(300); });
    expect(onClosed).toHaveBeenCalledTimes(1);
    // 触れた後に 6 秒の時計が来ても二度は知らせない
    act(() => { vi.advanceTimersByTime(6_000); });
    expect(onClosed).toHaveBeenCalledTimes(1);
  });
});

describe('明細頁の「お忘れ物はありませんか」', () => {
  const ITEMS = [{ productName: '上銅', netWeight: '12.4', unitPrice: '1500', amount: '18600' }];

  it('帯は草稿の文言を出す', () => {
    render(<CounterForgetStrip />);
    expect(screen.getByTestId('counter-forget-strip').textContent).toContain('お忘れ物はありませんか');
    expect(screen.getByTestId('counter-forget-strip').textContent).toContain('Do you have your ID?');
  });

  it('頁が「出す」と言った便だけ見出しの横に出る。押せる物は増えない（合図だけ）', () => {
    render(<DetailsFace items={ITEMS as never} total="¥18,600" onConfirm={() => {}} onBack={() => {}} forgetReminder />);
    const strip = screen.getByTestId('counter-forget-strip');
    expect(strip.querySelector('button')).toBeNull();
    expect(screen.getByTestId('counter-details-ok')).toBeTruthy();
    cleanup();
    render(<DetailsFace items={ITEMS as never} total="¥18,600" onConfirm={() => {}} onBack={() => {}} />);
    expect(screen.queryByTestId('counter-forget-strip')).toBeNull();
  });
});

describe('🔴 「減らす動き」を選んだ端末では動画 A が止まる（草稿の reduced-motion をそのまま）', () => {
  const css = readFileSync(resolve(__dirname, '../../styles/counter-take-back.css'), 'utf8');
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion:reduce)'));

  it('手・カード・反射・光・影・波紋・勾・空の枠・縁・残り時間・覆いの入場が全部 animation:none', () => {
    expect(reduced.length).toBeLessThan(css.length);
    for (const cls of ['.a-hand', '.a-card', '.a-sheen', '.a-glow', '.a-shadow', '.a-ripple', '.a-check', '.a-empty', '.edge', '.take .bar i', '.ov-card'])
      expect([cls, reduced.includes(cls)]).toEqual([cls, true]);
    expect(reduced).toContain('animation:none');
  });
});
