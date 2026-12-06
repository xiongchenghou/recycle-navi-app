// @vitest-environment jsdom
import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';

const api = vi.hoisted(() => ({ image: vi.fn() }));
vi.mock('../../api/idDocuments', async original => ({ ...await original<object>(),
  idDocumentIntakeApi: { image: api.image },
}));
// OCR HTTP is unrelated to whether the real viewer opens and stays open.
vi.mock('./IntakeOcrReadPanel', () => ({ default: () => null }));
import CustomerIdThumb from './CustomerIdThumb';
import { __clearCounterIdThumbCacheForTest } from '../../hooks/useCounterIdThumb';

type Receipt = { sessionId: string; intakeId: number };
const receiptA: Receipt = { sessionId: 'sess-A', intakeId: 55 };
const receiptB: Receipt = { sessionId: 'sess-B', intakeId: 66 };
function Restore({ request }: { request: Promise<Receipt> }) {
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  useEffect(() => { void request.then(setReceipt); }, [request]);
  return <CustomerIdThumb thumb={receipt ? { kind: 'IMAGE', intakeId: receipt.intakeId } : null}
    sessionId={receipt?.sessionId} />;
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  __clearCounterIdThumbCacheForTest();
  api.image.mockReset().mockImplementation((id: number) => Promise.resolve({ data: { mime: 'image/png', imageBase64: `ID${id}` } }));
});
afterEach(() => cleanup());

async function warm(receipt: Receipt) {
  const view = render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: receipt.intakeId }} sessionId={receipt.sessionId} />);
  await screen.findByTestId('customer-id-thumb');
  view.unmount();
}

describe('first exposed document is immediately interactive', () => {
  it('keeps a single click after an asynchronous restore, without a settling sleep', async () => {
    // A previously viewed document is cached by the real hook, not by a hook mock.
    await warm(receiptA);
    let restore!: (receipt: Receipt) => void;
    const request = new Promise<Receipt>(resolve => { restore = resolve; });
    render(<Restore request={request} />);
    let clicks = 0;
    const observer = new MutationObserver(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid="customer-id-thumb"]');
      if (!button || clicks) return;
      clicks += 1;
      button.click();
    });
    observer.observe(document.body, { subtree: true, childList: true });
    try {
      restore(receiptA);
      const image = await screen.findByTestId('customer-id-large');
      expect(clicks).toBe(1);
      expect(image.getAttribute('src')).toBe('data:image/png;base64,ID55');
    } finally { observer.disconnect(); }
  });

  it('opens after the source has settled and never resurrects a prior viewer on A → B → A', async () => {
    await warm(receiptA);
    await warm(receiptB);
    const view = render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: receiptA.intakeId }} sessionId={receiptA.sessionId} />);
    fireEvent.click(screen.getByTestId('customer-id-thumb'));
    expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe('data:image/png;base64,ID55');
    view.rerender(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: receiptB.intakeId }} sessionId={receiptB.sessionId} />);
    expect(screen.queryByTestId('customer-id-large')).toBeNull();
    view.rerender(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: receiptA.intakeId }} sessionId={receiptA.sessionId} />);
    expect(screen.queryByTestId('customer-id-large')).toBeNull();
    fireEvent.click(screen.getByTestId('customer-id-thumb'));
    expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe('data:image/png;base64,ID55');
  });

  it('keeps the first click for a cold image whose request completes after the source reset', async () => {
    let restore!: (receipt: Receipt) => void;
    let loadImage!: (image: { data: { mime: string; imageBase64: string } }) => void;
    const imageResponse = new Promise<{ data: { mime: string; imageBase64: string } }>(resolve => { loadImage = resolve; });
    api.image.mockReturnValue(imageResponse);
    const request = new Promise<Receipt>(resolve => { restore = resolve; });
    render(<Restore request={request} />);
    await act(async () => { restore(receiptA); });
    expect(screen.queryByTestId('customer-id-thumb')).toBeNull();
    let clicks = 0;
    const observer = new MutationObserver(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid="customer-id-thumb"]');
      if (!button || clicks) return;
      clicks += 1;
      button.click();
    });
    observer.observe(document.body, { subtree: true, childList: true });
    try {
      loadImage({ data: { mime: 'image/png', imageBase64: 'ID55' } });
      const image = await screen.findByTestId('customer-id-large');
      expect(clicks).toBe(1);
      expect(image.getAttribute('src')).toBe('data:image/png;base64,ID55');
    } finally { observer.disconnect(); }
  });
});
