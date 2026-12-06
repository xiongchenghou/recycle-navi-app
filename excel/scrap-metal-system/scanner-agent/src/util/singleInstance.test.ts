import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { it, expect } from 'vitest';
import { acquireSingleInstance, PRODUCTION_AGENT_PIPE } from './singleInstance';

it('refuses a second process and releases the OS lock when the first exits', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'agent-single-'));
  const address = process.platform === 'win32'
    ? `${PRODUCTION_AGENT_PIPE}-test-${process.pid}` : path.join(dir, 'single.sock');
  try {
    const first = await acquireSingleInstance(address);
    try { await expect(acquireSingleInstance(address)).rejects.toThrow(/二重起動/); }
    finally { await new Promise<void>((resolve, reject) => first.close(e => e ? reject(e) : resolve())); }
    const replacement = await acquireSingleInstance(address);
    await new Promise<void>((resolve, reject) => replacement.close(e => e ? reject(e) : resolve()));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
