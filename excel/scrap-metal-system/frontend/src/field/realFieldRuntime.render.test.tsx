// @vitest-environment jsdom
//
// /field?port=real：見本の偽物ではなく、この版の API の /field-agent へつなぐ（網は偽の後端で受ける）。
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FieldDemoRoute from './FieldDemoRoute';
import { fieldApiBaseUrl } from './realFieldRuntime';
import { createFakeFieldBackend } from './realFieldPortFakeBackend';

afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); });

describe('fieldApiBaseUrl', () => {
  it('主前端と同じ基点（VITE_API_URL || /api）を今の origin で絶対 URL にする', () => {
    expect(fieldApiBaseUrl(undefined, 'https://app.example.test')).toBe('https://app.example.test/api');
    expect(fieldApiBaseUrl('', 'http://localhost:5173')).toBe('http://localhost:5173/api');
    expect(fieldApiBaseUrl('https://api.example.test/api', 'https://app.example.test')).toBe('https://api.example.test/api');
  });
});

describe('/field?port=real', () => {
  it('見本の印なし・接続コードの画面から始まり、コードを入れるまで網に出ない（鍵の無い端末）・入れたら /api/field-agent/code へ（入場の返事の受領書で入る・join は網に出ない）', async () => {
    const backend = createFakeFieldBackend();
    const seen: string[] = [];
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(String(input instanceof Request ? input.url : input));
      return backend.fetchImpl(input, init);
    }) as typeof fetch;
    window.history.replaceState(null, '', '/field?port=real&s=sent&lang=ja');
    render(<FieldDemoRoute />);
    expect(screen.getByTestId('pairing-cells')).toBeTruthy();
    expect(screen.queryByTestId('field-demo-mark')).toBeNull();
    expect(seen).toEqual([]);
    for (const c of backend.pairingCode) fireEvent.click(screen.getByRole('button', { name: c }));
    fireEvent.click(screen.getByTestId('pairing-connect'));
    await waitFor(() => expect(backend.requests.some((r) => r.path === 'code')).toBe(true));
    expect(new URL(seen[0]).pathname).toBe('/api/field-agent/code');
    expect(backend.requests.some((r) => r.path === 'join')).toBe(false);
    await waitFor(() => expect(screen.queryByTestId('pairing-cells')).toBeNull());
  });
});
