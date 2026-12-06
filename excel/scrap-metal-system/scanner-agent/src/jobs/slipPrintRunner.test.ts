import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { it, expect, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { createAgentState } from './agentState';
import { createSlipPrintRunner } from './slipPrintRunner';
const valid = () => ({ ok: true, status: 200, data: {
  expiresAt: new Date(Date.now() + 180_000).toISOString(), serverTime: new Date().toISOString(),
} });

it('only retries result acknowledgement; persisted claim prevents physical replay after restart', async () => {
  const journalDir = await mkdtemp(path.join(os.tmpdir(), 'slip-claim-test-'));
  try {
    const result = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true });
    const pdf = vi.fn(async () => ({ ok: true, data: Buffer.from('%PDF-test'), status: 200 }));
    const print = vi.fn(async () => ({ printed: true }));
    const state = createAgentState();
    const deps = { api: { slipPdf: pdf, slipPrintResult: result, slipPrintValidity: vi.fn(async () => valid()) } as unknown as ApiClient, state, journalDir,
      printer: { print }, raster: vi.fn(async () => [Buffer.from('one'), Buffer.from('two')]),
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), prune: vi.fn() } };
    const job = { id: 1, kind: 'SLIP_PRINT' as const, slipId: 2 };
    await createSlipPrintRunner(deps).run(job);
    expect(print).toHaveBeenCalledTimes(1); expect(result).toHaveBeenCalledTimes(2); expect(state.isBusy()).toBe(false);
    await createSlipPrintRunner(deps).run(job);
    expect(print).toHaveBeenCalledTimes(1); expect(pdf).toHaveBeenCalledTimes(1);
  } finally { await rm(journalDir, { recursive: true, force: true }); }
});

it.each(['expired', 'changed', 'budget'] as const)('does not submit paper when %s during PDF conversion', async reason => {
  const journalDir = await mkdtemp(path.join(os.tmpdir(), 'slip-stale-test-'));
  try {
    let now = 0;
    let converted = false;
    const result = vi.fn(async () => ({ ok: true }));
    const validity = vi.fn(async () => converted && reason !== 'budget'
      ? { ok: false, status: 409, kind: 'http', retryable: false }
      : { ok: true, status: 200, data: {
        expiresAt: new Date(180_000).toISOString(), serverTime: new Date(0).toISOString(),
      } });
    const print = vi.fn(async () => ({ printed: true }));
    await createSlipPrintRunner({
      api: { slipPdf: vi.fn(async () => ({ ok: true, data: Buffer.from('%PDF'), status: 200 })),
        slipPrintResult: result, slipPrintValidity: validity } as unknown as ApiClient,
      state: createAgentState(), journalDir, printer: { print }, now: () => now,
      raster: vi.fn(async () => { converted = true; if (reason === 'budget') now = 90_001; return [Buffer.from('one')]; }),
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), prune: vi.fn() },
    }).run({ id: 9, kind: 'SLIP_PRINT', slipId: 2 });
    expect(print).not.toHaveBeenCalled();
    expect(result).toHaveBeenCalledWith(9, { printed: false, printError: 'SLIP_PRINT_NOT_SENT' });
  } finally { await rm(journalDir, { recursive: true, force: true }); }
});

it('refuses missing validity support rather than sending unchecked paper', async () => {
  const journalDir = await mkdtemp(path.join(os.tmpdir(), 'slip-unchecked-test-'));
  try {
    const print = vi.fn(); const pdf = vi.fn(); const result = vi.fn(async () => ({ ok: true }));
    await createSlipPrintRunner({ api: { slipPdf: pdf, slipPrintResult: result } as unknown as ApiClient,
      state: createAgentState(), journalDir, printer: { print }, raster: vi.fn(),
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), prune: vi.fn() },
    }).run({ id: 10, kind: 'SLIP_PRINT', slipId: 2 });
    expect(pdf).not.toHaveBeenCalled(); expect(print).not.toHaveBeenCalled();
    expect(result).toHaveBeenCalledWith(10, { printed: false, printError: 'SLIP_PRINT_NOT_SENT' });
  } finally { await rm(journalDir, { recursive: true, force: true }); }
});

it('a non-writable durable claim reports failure without fetching or submitting paper', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'slip-claim-failure-'));
  try {
    const journalDir = path.join(root, 'file');
    await writeFile(journalDir, 'not a directory');
    const result = vi.fn(async () => ({ ok: true }));
    const pdf = vi.fn(); const print = vi.fn(); const state = createAgentState();
    await createSlipPrintRunner({ api: { slipPdf: pdf, slipPrintResult: result } as unknown as ApiClient,
      state, journalDir, printer: { print }, raster: vi.fn(),
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), prune: vi.fn() },
    }).run({ id: 3, kind: 'SLIP_PRINT', slipId: 4 });
    expect(pdf).not.toHaveBeenCalled(); expect(print).not.toHaveBeenCalled();
    expect(result).toHaveBeenCalledWith(3, { printed: false, printError: 'SLIP_PRINT_UNCONFIRMED' });
    expect(state.isBusy()).toBe(false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

/* Claude 審査 #433 B2: プリンタへ渡し始めた後の失敗は「刷ったかもしれない」（UNCONFIRMED）のまま。
   渡す前の失敗だけが SLIP_PRINT_NOT_SENT（画面が通常の印刷へ切り替えてよい） */
it('a failure after handing paper to the printer stays unconfirmed, never not-sent', async () => {
  const journalDir = await mkdtemp(path.join(os.tmpdir(), 'slip-sending-test-'));
  try {
    const result = vi.fn(async () => ({ ok: true }));
    const validity = vi.fn(async () => ({ ok: true, status: 200, data: {
      expiresAt: new Date(180_000).toISOString(), serverTime: new Date(0).toISOString() } }));
    const print = vi.fn(async () => { throw new Error('socket closed mid-job'); });
    await createSlipPrintRunner({
      api: { slipPdf: vi.fn(async () => ({ ok: true, data: Buffer.from('%PDF'), status: 200 })),
        slipPrintResult: result, slipPrintValidity: validity } as unknown as ApiClient,
      state: createAgentState(), journalDir, printer: { print }, now: () => 0,
      raster: vi.fn(async () => [Buffer.from('one')]),
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), prune: vi.fn() },
    }).run({ id: 11, kind: 'SLIP_PRINT', slipId: 2 });
    expect(print).toHaveBeenCalledTimes(1);
    expect(result).toHaveBeenCalledWith(11, { printed: false, printError: 'SLIP_PRINT_UNCONFIRMED' });
  } finally { await rm(journalDir, { recursive: true, force: true }); }
});
