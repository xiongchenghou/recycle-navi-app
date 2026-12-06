import { expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { buildConfig } from '../config';
import { createAgentState } from './agentState';
import { createPollLoop } from './loop';

function harness(supported: boolean) {
  const poll = vi.fn(async () => ({ ok: true, status: 200,
    data: { job: { kind: 'SLIP_PRINT', id: 1, slipId: 2 } } }));
  const scan = vi.fn(async () => {});
  const print = vi.fn(async () => {});
  const state = createAgentState(); state.noteHealth({ ok: true }, 1);
  const loop = createPollLoop({
    config: buildConfig({ API_BASE_URL: 'http://127.0.0.1:1/api', ALLOW_INSECURE_API: 'true',
      SCANNER_AGENT_KEY: 'unit-test-key', SCAN_BACKEND: 'wia', PRINT_BACKEND: 'none' },
    { hostname: () => 'TEST-PC', tmpdir: () => '/tmp' }),
    api: { poll } as unknown as ApiClient,
    scanner: { name: 'wia', healthCheck: async () => ({ ok: true }), scan: async () => { throw new Error('unused'); } },
    runner: { run: scan }, ...(supported ? { slipRunner: { run: print } } : {}), state,
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), prune: vi.fn() },
    now: () => 1, sleep: async () => {},
  });
  return { loop, poll, scan, print, state };
}

it('only configured agents advertise support and dispatch print tasks away from scanning', async () => {
  const h = harness(true); await h.loop.tick(); await h.loop.drain();
  expect(h.poll.mock.calls[0]).toEqual([expect.objectContaining({ slipPrintSupported: true })]);
  expect(h.print).toHaveBeenCalledWith({ kind: 'SLIP_PRINT', id: 1, slipId: 2 });
  expect(h.scan).not.toHaveBeenCalled();
});

it('unconfigured agents never advertise or misinterpret a print task as a scan', async () => {
  const h = harness(false); await h.loop.tick(); await h.loop.drain();
  expect(h.poll.mock.calls[0]).toEqual([expect.not.objectContaining({ slipPrintSupported: true })]);
  expect(h.print).not.toHaveBeenCalled(); expect(h.scan).not.toHaveBeenCalled();
});

it('printing does not stop BUSY heartbeat polling', async () => {
  const h = harness(true); let finish!: () => void;
  h.print.mockImplementationOnce(() => { h.state.setBusy(true); return new Promise<void>(resolve => { finish = resolve; }); });
  await h.loop.tick(); await h.loop.tick();
  expect(h.poll.mock.calls[1]).toEqual([expect.objectContaining({ scannerStatus: 'BUSY' })]);
  finish(); await h.loop.drain();
});
