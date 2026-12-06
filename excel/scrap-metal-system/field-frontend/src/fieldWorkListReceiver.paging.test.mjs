import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldWorkListReceiver } from './fieldWorkListReceiver.mjs';

// Real-backend find (T10 P2-a): with 114 works the home showed the first 100 and never asked for the next page. The home asks for
// more from inside the publish; the receiver's flight must be over by then, or the request is swallowed as "already in flight".
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const item = n => ({ workId: id(n), callDate: '2026-10-06', callNumber: n, plate: { number: String(n), region: null, class: null, kana: null }, vehicleHint: null, lifecycle: 'open', epoch: 1, seq: 1 });
test('a listener that asks for the next page from inside the publish gets a real second request, and the list completes', async () => {
  const calls = [];
  const client = { async readWorks({ afterToken }) { calls.push(afterToken); return afterToken === null ? { items: Array.from({ length: 100 }, (_, i) => item(i + 1)), nextToken: 'tok-1' } : { items: Array.from({ length: 14 }, (_, i) => item(101 + i)), nextToken: null }; } };
  const r = createFieldWorkListReceiver({ client });
  r.subscribe(() => { const s = r.getSnapshot(); if (s.status === 'partial' && !s.complete) r.loadMore().catch(() => {}); });
  await r.loadFirst();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(calls, [null, 'tok-1'], 'first page, then the next page');
  assert.equal(r.getSnapshot().items.length, 114); assert.equal(r.getSnapshot().complete, true);
});
