import assert from 'node:assert/strict';
import type http from 'node:http';
import { test } from 'node:test';
import { ApiError } from './api';
import type { DaemonView } from './daemon';
import { isLocalRequest, renderPage, startUi } from './ui';

const unenrolled: DaemonView = { enrolled: false, terminalName: null, lastHeartbeatAt: null, lastError: null, modules: {} };

test('本機以外の Host・よその Origin からの POST は断る', () => {
  assert.equal(isLocalRequest({ method: 'GET', headers: { host: '127.0.0.1:47820' } }, 47820), true);
  assert.equal(isLocalRequest({ method: 'GET', headers: { host: 'evil.example:47820' } }, 47820), false);
  assert.equal(isLocalRequest({ method: 'POST', headers: { host: '127.0.0.1:47820', origin: 'https://evil.example' } }, 47820), false);
  assert.equal(isLocalRequest({ method: 'POST', headers: { host: 'localhost:47820', origin: 'http://localhost:47820' } }, 47820), true);
});

test('画面: 名前と言い分は逃がす', () => {
  const html = renderPage({ ...unenrolled, enrolled: true, terminalName: '<script>x</script>',
    modules: { PRINT_SCAN: { state: 'STANDBY', message: '"a" & b' } } });
  assert.ok(!html.includes('<script>x</script>') && html.includes('&lt;script&gt;'));
  assert.ok(html.includes('待機中') && html.includes('&quot;a&quot; &amp; b'));
});

test('本物の小さな画面: 6 桁を送ると登録が呼ばれ、失敗は同じ画面に赤字で出る', async () => {
  const got: string[] = [];
  let server: http.Server | null = null;
  const port = 47000 + Math.floor(Math.random() * 900);
  try {
    server = await startUi({ port, view: () => unenrolled, enroll: async c => {
      got.push(c);
      if (c !== '123456') throw new ApiError(404, 'コードが違うか、期限が切れています');
    } });
    const page = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /6 桁のコード/);
    const ok = await fetch(`http://127.0.0.1:${port}/enroll`, { method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'code=123456' });
    assert.equal(ok.status, 303);
    const bad = await fetch(`http://127.0.0.1:${port}/enroll`, { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'code=000000' });
    assert.equal(bad.status, 400);
    assert.match(await bad.text(), /コードが違う/);
    assert.deepEqual(got, ['123456', '000000']);
    await assert.rejects(startUi({ port, view: () => unenrolled, enroll: async () => {} }), '同じポートの 2 つ目は起きない');
  } finally {
    server?.close();
  }
});
