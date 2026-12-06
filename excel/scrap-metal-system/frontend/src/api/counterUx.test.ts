import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./counterAgent', () => ({
  counterAgentClient: { defaults: { baseURL: '/api' }, post: vi.fn(async () => ({ data: { accepted: 1, dropped: 0 } })) },
  getCounterCredential: () => 'k',
}));

import { sendUxEvents } from './counterUx';

const batch = { events: [] };

describe('sendUxEvents（keepalive の便）', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('後端が 5xx/4xx を返したら投げる —— 投げないと追跡器が束を捨てる', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    await expect(sendUxEvents(batch as never, true)).rejects.toThrow('503');
  });

  it('2xx なら投げない', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200 })));
    await expect(sendUxEvents(batch as never, true)).resolves.toBeUndefined();
  });
});
