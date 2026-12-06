// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SignatureFace } from './CounterFaces';
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 980, height: 400 }] }));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

/* 会社の早い署名（#1221 A 意見）: 見出しの下は署名の案内ではなく「社名 ／ 車番」。案内に差し替えても緑のままだった */
const ctx = { setTransform:vi.fn(), beginPath:vi.fn(), moveTo:vi.fn(), lineTo:vi.fn(), quadraticCurveTo:vi.fn(), arc:vi.fn(), fill:vi.fn(), stroke:vi.fn(), clearRect:vi.fn() };
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,'getBoundingClientRect').mockReturnValue({ left:0, top:0, width:900, height:309, right:900, bottom:309, x:0, y:0, toJSON:()=>{} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('会社の早い署名では見出しの下に「社名 ／ 車番」を出す', () => {
  render(<SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={null}
    quickSummary={{ companyName: '合成金属株式会社', plateNo: '1234' }}/>);
  expect(screen.getByText('合成金属株式会社 ／ 1234')).toBeTruthy();
});

/* 見出し（OCR iPad 流程改版 3-15）: 個人の署名だけ「お名前を書いてください」。会社の早い署名・販売・運転手は従来の見出し */
it('🔴 個人の署名の見出しは titlePersonal・会社の早い署名は従来の sign.title', () => {
  const view = render(<SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={null}/>);
  expect(screen.getByText('counterTablet.sign.titlePersonal')).toBeTruthy();
  expect(screen.queryByText('counterTablet.sign.title')).toBeNull();
  view.unmount();
  render(<SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={null}
    quickSummary={{ companyName: '合成金属株式会社', plateNo: '1234' }}/>);
  expect(screen.getByText('counterTablet.sign.title')).toBeTruthy();
  expect(screen.queryByText('counterTablet.sign.titlePersonal')).toBeNull();
});
