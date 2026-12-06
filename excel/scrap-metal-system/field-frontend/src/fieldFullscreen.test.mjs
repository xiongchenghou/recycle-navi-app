import test from 'node:test';
import assert from 'node:assert/strict';

const { createFieldFullscreen } = await import('./fieldFullscreen.mjs').catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  return {};
});
function controller(getDocument) {
  assert.equal(typeof createFieldFullscreen, 'function', 'the independent fullscreen controller is missing');
  return createFieldFullscreen({ getDocument });
}
function documentDouble() {
  const doc = new EventTarget();
  doc.fullscreenEnabled = true;
  doc.fullscreenElement = null;
  doc.requests = [];
  doc.exits = 0;
  doc.documentElement = { requestFullscreen(options) { doc.requests.push(options); return Promise.resolve(); } };
  doc.exitFullscreen = () => { doc.exits++; return Promise.resolve(); };
  doc.change = element => { doc.fullscreenElement = element; doc.dispatchEvent(new Event('fullscreenchange')); };
  return doc;
}

test('mounting only observes; the gesture handler starts its request synchronously', async () => {
  const doc = documentDouble(), c = controller(() => doc), stop = c.connect();
  assert.equal(doc.requests.length, 0);
  assert.equal(doc.exits, 0);
  const request = c.toggle();
  assert.deepEqual(doc.requests, [{ navigationUI: 'hide' }], 'request must start in the user gesture, before a promise turn');
  assert.equal(c.getSnapshot().pending, true);
  await request;
  assert.equal(c.getSnapshot().pending, false);
  stop();
});

test('a resolved request never invents fullscreen when the document is still normal', async () => {
  const doc = documentDouble(), c = controller(() => doc);
  await c.toggle();
  assert.equal(c.getSnapshot().active, false);
});

test('fullscreenchange follows actual browser entry and browser-initiated exit', () => {
  const doc = documentDouble(), c = controller(() => doc), stop = c.connect();
  doc.change(doc.documentElement);
  assert.equal(c.getSnapshot().active, true);
  doc.change(null);
  assert.equal(c.getSnapshot().active, false);
  assert.equal(doc.requests.length, 0, 'browser exit must not auto-enter again');
  stop();
});

test('the gesture exits existing fullscreen even when a new request is unsupported', async () => {
  const doc = documentDouble();
  doc.fullscreenElement = doc.documentElement;
  doc.fullscreenEnabled = false;
  delete doc.documentElement.requestFullscreen;
  const c = controller(() => doc), stop = c.connect();
  const exit = c.toggle();
  assert.equal(doc.exits, 1);
  doc.change(null);
  await exit;
  assert.equal(c.getSnapshot().active, false);
  assert.equal(c.getSnapshot().pending, false);
  stop();
});

test('a rejected or throwing browser request settles with an optional error and can be retried', async () => {
  for (const throws of [false, true]) {
    const doc = documentDouble();
    doc.documentElement.requestFullscreen = () => {
      if (throws) throw new Error('browser refused');
      return Promise.reject(new Error('browser refused'));
    };
    const c = controller(() => doc);
    assert.equal(await c.toggle(), false);
    assert.equal(c.getSnapshot().error, 'failed');
    assert.equal(c.getSnapshot().active, false);
    assert.equal(c.getSnapshot().pending, false);
    doc.documentElement.requestFullscreen = () => { doc.fullscreenElement = doc.documentElement; return Promise.resolve(); };
    await c.toggle();
    assert.equal(c.getSnapshot().error, '');
    assert.equal(c.getSnapshot().active, true);
  }
});

test('a rejected exit retains the actual fullscreen state and offers another exit', async () => {
  const doc = documentDouble(); doc.fullscreenElement = doc.documentElement;
  doc.exitFullscreen = () => Promise.reject(new Error('exit refused'));
  const c = controller(() => doc);
  assert.equal(await c.toggle(), false);
  assert.equal(c.getSnapshot().active, true);
  assert.equal(c.getSnapshot().pending, false);
  doc.exitFullscreen = () => { doc.fullscreenElement = null; return Promise.resolve(); };
  await c.toggle();
  assert.equal(c.getSnapshot().active, false);
});

test('unsupported API and SSR without a document do not throw or stay pending', async () => {
  const noApi = documentDouble(); delete noApi.documentElement.requestFullscreen;
  const refused = documentDouble(); refused.fullscreenEnabled = false;
  for (const doc of [undefined, noApi, refused]) {
    const c = controller(() => doc), stop = c.connect();
    assert.equal(await c.toggle(), false);
    assert.equal(c.getSnapshot().supported, false);
    assert.equal(c.getSnapshot().active, false);
    assert.equal(c.getSnapshot().pending, false);
    assert.equal(c.getSnapshot().error, 'unsupported');
    stop();
  }
});

test('pending clicks do not issue a second fullscreen request', async () => {
  const doc = documentDouble(); let complete;
  doc.documentElement.requestFullscreen = options => { doc.requests.push(options); return new Promise(resolve => { complete = resolve; }); };
  const c = controller(() => doc);
  const first = c.toggle(); await c.toggle();
  assert.equal(doc.requests.length, 1);
  complete(); await first;
  assert.equal(c.getSnapshot().pending, false);
});

test('effect cleanup removes document listeners, and subscription cleanup removes observers', () => {
  const doc = documentDouble(), c = controller(() => doc); let notifications = 0;
  const unsubscribe = c.subscribe(() => notifications++), stop = c.connect();
  doc.change(doc.documentElement);
  assert.equal(c.getSnapshot().active, true);
  assert.equal(notifications, 1);
  unsubscribe(); doc.change(null);
  assert.equal(c.getSnapshot().active, false);
  assert.equal(notifications, 1);
  stop(); doc.change(doc.documentElement);
  assert.equal(c.getSnapshot().active, false, 'unmounted listener must no longer publish document changes');
  const reconnect = c.connect();
  assert.equal(c.getSnapshot().active, true, 'Strict Mode remount must resync the actual document');
  reconnect();
});
