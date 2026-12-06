// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useRef, type ReactNode } from 'react';
import { SignatureFace } from './CounterFaces';
import { CounterNextActionScope } from './CounterNextAction';
import { SIGNATURE_MAX_W } from '../../utils/counterFlow';
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 980, height: 400 }] }));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

/* 署名頁の道具の行（D 草稿 FTATEE7u38ksiW8HifoXca 方案 A＋950・大王 2026-11-06 問答卡）:
   同意文は一行まるごと／道具（一画戻す・書き直す・お手本を見る）は次の行で左／押せない理由の案内は同じ行の右 */
afterEach(() => cleanup());
function Scope({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  return <CounterNextActionScope rootRef={rootRef} blocked={false} scopeKey="synthetic:SIGN"><div ref={rootRef}>{children}</div></CounterNextActionScope>;
}
const face = (onBack: (() => void) | null = vi.fn()) => render(<Scope><SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={onBack} /></Scope>);

it('枠の幅の上限は 950', () => { expect(SIGNATURE_MAX_W).toBe(950); });

it('同意文は道具と同じ行に居ない。道具の行は同意文の次・操作の行の前', () => {
  face();
  const consent = screen.getByTestId('counter-sign-consent');
  const tools = screen.getByTestId('counter-sign-tools');
  const row = screen.getByTestId('counter-sign-toolrow');
  expect(row.contains(tools)).toBe(true);
  expect(row.contains(consent)).toBe(false);
  expect(consent.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(row.compareDocumentPosition(screen.getByTestId('counter-actions')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(row.style.height).toBe('52px');
});

it('主釦の案内は釦の上の席を取らず、道具の行の右へ出る（釦の包みは toolrow 指定）', () => {
  face();
  const wrap = screen.getByTestId('counter-sign-submit').closest('.counter-next-action');
  expect(wrap?.getAttribute('data-hint-placement')).toBe('toolrow');
});

it('戻る釦は主釦と同じ高さの器（256 まで）', () => {
  face();
  const box = screen.getByTestId('counter-sign-back').closest('.rounded-2xl')!.parentElement!;
  expect(box.className).toContain('max-w-[256px]');
});

it('CSS: toolrow の案内は席を取らず浮かせ、字は 20〜22px（署名頁だけ）', async () => {
  const css = (await import('../../styles/counter-next-action.css?raw')).default;
  const block = css.slice(css.indexOf('[data-hint-placement="toolrow"]'));
  expect(block).toContain('position: absolute');
  expect(block).toContain('clamp(20px, 2.15vw, 22px)');
  expect(block).toContain('bottom: calc(100% + 8px)');
  expect(block).toContain('pointer-events: none');
});
