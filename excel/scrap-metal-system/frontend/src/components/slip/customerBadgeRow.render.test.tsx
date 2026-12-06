// @vitest-environment jsdom
//
// 開単の顧客名の小札行（#1257 意見③・D 草稿 SzZqc7xpvArE3jeQod3Ruc・大王 2026-11-01 問答卡 2 問とも推荐）。
// 1280 幅（行 274px）では 個｜法｜他・小札の絵を外す・「申告」「なし」「証 要確認」の短い字。1920 幅は字を変えない。
// 出し分けは CSS の container query（identityRowShort.guard.test.ts）で、ここは両方の字が DOM に在ることと字そのものを見る。
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import CustomerKindSegment from '../counter/CustomerKindSegment';
import IdDocumentBadge from '../customer/IdDocumentBadge';
import InvoiceRegistrationBadge from '../customer/InvoiceRegistrationBadge';
import { SlipPersonalChip } from './SlipNameSwitch';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

const full = (el: Element) => Array.from(el.querySelectorAll('.badge-label__full')).map(e => e.textContent).join('|');
const short = (el: Element) => Array.from(el.querySelectorAll('.badge-label__short')).map(e => e.textContent).join('|');

describe('個人｜法人｜その他', () => {
  it('広い行は「個人｜法人｜その他」、狭い行用に「個｜法｜他」も持ち、提示は全称', () => {
    const r = render(<CustomerKindSegment part="toggle" value="INDIVIDUAL" hint={null} onChange={() => {}} />);
    const seg = r.getByTestId('customer-kind');
    expect(full(seg)).toBe('個人|法人|その他');
    expect(short(seg)).toBe('個|法|他');
    expect(r.getByTestId('customer-kind-INDIVIDUAL').getAttribute('title')).toBe('個人');
    expect(r.getByTestId('customer-kind-CORPORATE').getAttribute('title')).toBe('法人');
    // 読み上げは全称だけ（短い字は aria-hidden）
    expect(seg.querySelectorAll('.badge-label__short[aria-hidden="true"]').length).toBe(3);
  });
});

describe('本人確認の小札（開単の行）', () => {
  it('済は日付を字に出さず、鼠标提示に入れる（広い行も）', () => {
    const r = render(<IdDocumentBadge state={{ kind: 'copied', dateText: '2026/10/31' } as never} shortable onClick={() => {}} testId="b" />);
    const b = r.getByTestId('b');
    expect(full(b)).toBe('本人確認 ✓');
    expect(short(b)).toBe('証✓');
    expect(b.getAttribute('title')).toContain('2026/10/31');
  });

  it('顧客管理など shortable でない所は今までどおり日付を字に出す', () => {
    const r = render(<IdDocumentBadge state={{ kind: 'copied', dateText: '2026/10/31' } as never} onClick={() => {}} testId="b" />);
    expect(r.getByTestId('b').textContent).toContain('本人確認 ✓ 2026/10/31');
  });

  it('要確認は狭い行で「証 要確認」', () => {
    const r = render(<IdDocumentBadge state={{ kind: 'unconfirmed' } as never} shortable onClick={() => {}} testId="b" />);
    expect(full(r.getByTestId('b'))).toBe('本人確認 要確認');
    expect(short(r.getByTestId('b'))).toBe('証 要確認');
  });

  it('絵は狭い行で外せるよう印を持つ', () => {
    const r = render(<IdDocumentBadge state={{ kind: 'copied', dateText: '2026/10/31' } as never} shortable onClick={() => {}} testId="b" />);
    expect(r.getByTestId('b').querySelector('svg.badge-icon')).not.toBeNull();
  });
});

describe('インボイスの小札（開単の行）', () => {
  it('「インボイス」の名は狭い行でも残し、申告・未確認 → 申告', () => {
    const r = render(<InvoiceRegistrationBadge state={{ kind: 'registered', value: 'T1234567890123' } as never}
      verificationStatus="UNVERIFIED" shortable onClick={() => {}} />);
    const b = r.container.querySelector('button')!;
    expect(full(b)).toBe('インボイス 申告・未確認');
    expect(short(b)).toBe('インボイス 申告');
    expect(b.querySelector('svg.badge-icon')).not.toBeNull();
  });

  it('登録なし → なし', () => {
    const r = render(<InvoiceRegistrationBadge state={{ kind: 'registered', value: 'T1234567890123' } as never}
      verificationStatus="VERIFIED_NOT_FOUND" shortable onClick={() => {}} />);
    expect(short(r.container.querySelector('button')!)).toBe('インボイス なし');
  });

  it('未入力・✓ は狭い行でも同じ字', () => {
    const r = render(<InvoiceRegistrationBadge state={{ kind: 'registered', value: 'T1234567890123' } as never}
      verificationStatus="VERIFIED_REGISTERED" shortable onClick={() => {}} />);
    const b = r.container.querySelector('button')!;
    expect(b.textContent).toContain('インボイス ✓');
    expect(b.querySelector('.badge-label__short')).toBeNull();
  });
});

describe('個人名義の札', () => {
  it('どの幅でも短い字 118px・長い文は鼠标提示へ', () => {
    const r = render(<SlipPersonalChip />);
    const chip = r.getByTestId('slip-name-personal-chip');
    expect(chip.textContent).toBe('個人・番号なし');
    expect(chip.className).toContain('w-[118px]');
    expect(chip.className).not.toContain('min-[1600px]');
    expect(chip.getAttribute('title')).toContain('今回 個人名義・番号なし');
  });
});
