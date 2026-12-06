// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CompanyCheckFace } from './CompanyCheckFace';
import { useLayoutStore } from '../../stores/useLayoutStore';

/**
 * 会社名の確認頁の釦の行（違います｜自分で直す｜はい、次へ）も、他の頁（FaceActions）と同じ間隔にする（大王 11-22「两个按钮离得太近了」）。
 * 左の 2 つの間は 16px、左の組と主釦の間は 24px —— 確認頁の「私ではありません｜証明書を読み直す｜この内容で進む」と同じ。
 */
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

const ok = async () => 'ok' as const;
const gapsOf = (el: Element) => el.className.split(/\s+/).filter((c) => /^(gap|pl)-/.test(c));

describe('会社名の確認頁の釦の間隔', () => {
  it('🔴 左の 2 つの間は 16px・主釦の前は 24px（16＋8）', () => {
    render(<CompanyCheckFace gate={{ face: 'confirm', name: '見本商事株式会社', staffFixed: false }}
      onConfirm={ok} onDispute={ok} onEdit={ok} />);
    const row = screen.getByTestId('counter-company-not-correct').parentElement!;
    expect(gapsOf(row)).toEqual(['gap-x-4', 'gap-y-3']);
    const seat = screen.getByTestId('counter-company-yes').closest('[data-company-primary-seat]');
    expect(seat).not.toBeNull();
    expect(gapsOf(seat!)).toEqual(['pl-2']);
  });
});
