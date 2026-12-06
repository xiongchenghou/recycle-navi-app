// @vitest-environment jsdom
import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MobileEntryKeyboard from './MobileEntryKeyboard';
vi.mock('../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function Harness({ enabled = true }) {
  const ref = useRef<HTMLDivElement>(null);
  return <div ref={ref}><input aria-label="weight" /><input aria-label="price" /><MobileEntryKeyboard rootRef={ref} enabled={enabled} /></div>;
}
function viewport(height: number) {
  const events = new EventTarget();
  vi.stubGlobal('visualViewport', Object.assign(events, { height, width: 375, offsetTop: 0, offsetLeft: 0, scale: 1 }));
  vi.stubGlobal('innerHeight', 812);
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{ top: 0, bottom: 48 }] as unknown as DOMRectList);
  Element.prototype.scrollIntoView = vi.fn();
}
describe('mobile keyboard viewport behavior', () => {
  it('does not show a fake keyboard toolbar merely because an input is focused', () => {
    viewport(812); render(<Harness />); act(() => screen.getByLabelText('weight').focus());
    expect(screen.queryByRole('toolbar')).toBeNull();
  });
  it('fits the reduced visual viewport and moves between fields without submitting', () => {
    viewport(430); render(<Harness />); act(() => screen.getByLabelText('weight').focus());
    expect(screen.getByRole('toolbar').style.top).toBe('374px');
    fireEvent.click(screen.getByRole('button', { name: 'slip.mobile.nextField' }));
    expect(document.activeElement).toBe(screen.getByLabelText('price'));
    fireEvent.click(screen.getByRole('button', { name: 'slip.mobile.done' }));
    expect(document.activeElement).not.toBe(screen.getByLabelText('price'));
  });
  it('cannot activate the toolbar from a hidden order', () => {
    viewport(430); render(<Harness enabled={false} />); act(() => screen.getByLabelText('weight').focus());
    expect(screen.queryByRole('toolbar')).toBeNull();
  });
});
