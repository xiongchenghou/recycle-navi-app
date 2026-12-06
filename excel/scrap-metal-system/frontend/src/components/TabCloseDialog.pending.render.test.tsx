// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TabCloseDialog from './TabCloseDialog';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { emptySlipFormItem } from '../types';
import { translate } from '../i18n';

const tab = {
  ...useSlipTabStore.getState().tabs[0], id: 'pending-close-order', plateNo: '1234', customerName: '青葉金属', isDirty: true,
  items: [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '10', unitPrice: '20', amount: '200' }],
};
const action = { type: 'single' as const, tabId: tab.id };
const t = (key: Parameters<typeof translate>[1]) => translate('ja-JP', key);

function PendingRequest({ request, onCancel, onFinished }: {
  request: () => Promise<boolean>; onCancel: () => void; onFinished: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  return <TabCloseDialog open={open} action={action} unsavedTabs={[tab]} saving={saving}
    onConfirmClose={() => setOpen(false)}
    onCancel={() => { onCancel(); setOpen(false); }}
    onSaveAndClose={async () => {
      setSaving(true);
      const ok = await request();
      setSaving(false);
      if (ok) { onFinished(); setOpen(false); }
    }} />;
}

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

describe('pending order close protection', () => {
  it('keeps the dialog open throughout a pending save despite Escape and backdrop clicks, then closes on success', async () => {
    let finish!: (ok: boolean) => void;
    const request = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
    const cancel = vi.fn(); const finished = vi.fn();
    render(<PendingRequest request={request} onCancel={cancel} onFinished={finished} />);
    fireEvent.click(screen.getByRole('button', { name: t('ui.tabClose.saveAndClose') }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('presentation'));
    fireEvent.click(screen.getByRole('button', { name: t('ui.tabClose.discardSingle') }));
    expect(cancel).not.toHaveBeenCalled(); expect(finished).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    await act(async () => { finish(true); });
    expect(finished).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('restores Escape cancellation when a pending save reports failure', async () => {
    let finish!: (ok: boolean) => void;
    const request = () => new Promise<boolean>(resolve => { finish = resolve; });
    const cancel = vi.fn(); const finished = vi.fn();
    render(<PendingRequest request={request} onCancel={cancel} onFinished={finished} />);
    fireEvent.click(screen.getByRole('button', { name: t('ui.tabClose.saveAndClose') }));
    await act(async () => { finish(false); });
    expect(screen.getByRole('dialog').hasAttribute('aria-busy')).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(cancel).toHaveBeenCalledTimes(1); expect(finished).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not treat IME Escape or keyCode 229 as permission to close', () => {
    const cancel = vi.fn();
    render(<TabCloseDialog open action={action} unsavedTabs={[tab]} onCancel={cancel} onConfirmClose={vi.fn()} />);
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(document, { key: 'Escape', keyCode: 229 });
    expect(cancel).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('retains backdrop cancellation when no save is pending', () => {
    const cancel = vi.fn();
    render(<TabCloseDialog open action={action} unsavedTabs={[tab]} onCancel={cancel} onConfirmClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('presentation'));
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
