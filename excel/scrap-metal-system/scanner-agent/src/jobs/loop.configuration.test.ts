import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import type { PollRequest, PollResponse, RemoteScannerConfiguration } from '../api/types';
import { buildConfig } from '../config';
import type { Logger } from '../log';
import type { ScannerBackend } from '../scan/ScannerBackend';
import { createAgentState } from './agentState';
import { CONFIG_APPLY_RETRY_MS, createPollLoop } from './loop';
import type { Runner } from './runner';

const CONFIGURATION: RemoteScannerConfiguration = {
  version: 2,
  scanDpi: 600,
  printColorMode: 'monochrome',
};

const SCANNER: ScannerBackend = {
  name: 'wia',
  healthCheck: async () => ({ ok: true }),
  scan: async () => {
    throw new Error('not used');
  },
};
const RUNNER: Runner = { run: async () => {} };
const LOGGER: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  prune: () => {},
};

function config() {
  return buildConfig(
    {
      API_BASE_URL: 'http://127.0.0.1:1/api',
      ALLOW_INSECURE_API: 'true',
      SCANNER_AGENT_KEY: 'test-key',
      SCAN_BACKEND: 'wia',
      PRINT_BACKEND: 'none',
    },
    { hostname: () => 'TEST-PC', tmpdir: () => '/tmp' },
  );
}

function harness(applyConfiguration: (c: RemoteScannerConfiguration) => Promise<{ scanner: ScannerBackend; runner: Runner }>) {
  let clock = 1_000;
  const requests: PollRequest[] = [];
  const api = {
    poll: async (request: PollRequest) => {
      requests.push(request);
      return {
        ok: true,
        status: 200,
        data: { job: null, configuration: CONFIGURATION } satisfies PollResponse,
      } as const;
    },
  } as unknown as ApiClient;
  const state = createAgentState();
  const loop = createPollLoop({
    config: config(),
    api,
    scanner: SCANNER,
    runner: RUNNER,
    state,
    logger: LOGGER,
    now: () => clock,
    sleep: async () => {},
    applyConfiguration,
  });
  return { loop, state, requests, advance: (ms: number) => { clock += ms; } };
}

describe('poll loop remote configuration', () => {
  it('applies an idle configuration before accepting jobs and reports the version next poll', async () => {
    const apply = vi.fn(async () => ({ scanner: SCANNER, runner: RUNNER }));
    const { loop, state, requests } = harness(apply);

    await loop.tick();
    expect(apply).toHaveBeenCalledWith(CONFIGURATION);
    expect(state.appliedConfigVersion()).toBe(2);
    expect(requests[0]).toMatchObject({ remoteConfigSupported: true });
    expect(requests[0]).not.toHaveProperty('appliedConfigVersion');

    await loop.tick();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(requests[1]).toMatchObject({ remoteConfigSupported: true, appliedConfigVersion: 2 });
  });

  it('waits until the running job finishes before rebuilding device backends', async () => {
    const apply = vi.fn(async () => ({ scanner: SCANNER, runner: RUNNER }));
    const { loop, state } = harness(apply);
    state.setBusy(true);

    await loop.tick();
    expect(apply).not.toHaveBeenCalled();
    expect(state.appliedConfigVersion()).toBeUndefined();

    state.setBusy(false);
    await loop.tick();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('reports a rejected configuration and limits expensive retries to once per 30 seconds', async () => {
    const apply = vi.fn(async () => {
      throw new Error('WIA_DPI_UNSUPPORTED');
    });
    const { loop, state, requests, advance } = harness(apply);

    await loop.tick();
    expect(state.configError()).toBe('CONFIG_APPLY_FAILED:WIA_DPI_UNSUPPORTED');
    await loop.tick();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(requests[1]?.configError).toBe('CONFIG_APPLY_FAILED:WIA_DPI_UNSUPPORTED');

    advance(CONFIG_APPLY_RETRY_MS + 1);
    await loop.tick();
    expect(apply).toHaveBeenCalledTimes(2);
  });
});
