import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { FIELD_ENTRY_COPY } from './fieldEntryCopy.mjs';

// 外場の平板の入場の画面（D 草稿 v1・大王 2026-10-20 点頭 ⑤〜⑩）
const runtime = new URL('../node_modules/', import.meta.url).pathname;
const reactOnly = { name: 'existing-react', setup(b) { b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, args => ({ path: 'file://' + runtime + (args.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true })); } };
const load = async (file, names) => {
  const result = await build({ entryPoints: [new URL(file, import.meta.url).pathname], bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' }, plugins: [reactOnly] });
  const mod = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
  return names.map(n => mod[n]);
};
const [FieldEntryScreen, FieldCodeWhere] = await load('./FieldEntryScreens.jsx', ['FieldEntryScreen', 'FieldCodeWhere']);
const [FieldPairing] = await load('./FieldPairing.jsx', ['FieldPairing']);
const [FieldConnectionEntry] = await load('./FieldConnectionEntry.jsx', ['FieldConnectionEntry']);
const on = { code() {}, choose() {}, submitName() {}, next() {}, back() {} };
const screen = (view, props = {}) => renderToStaticMarkup(React.createElement(FieldEntryScreen, { view, on, ...props }));
const text = html => html.replace(/<[^>]+>/g, '');
const locales = ['ja', 'zh', 'en', 'vi'];

test('⑤ 未登録: the draft words, one way forward (6 桁コードを入れる) and the full yellow box', () => {
  const html = screen({ kind: 'unregistered' });
  for (const words of ['外場', '未登録', '🔒', 'この端末は登録されていません', '営業中でも、登録されていない端末は使えません', '6 桁コードを入れる']) assert.ok(html.includes(words), words);
  assert.ok(html.includes('data-entry-to-code="true"'));
  assert.ok(html.includes('data-field-code-where="full"'));
  assert.ok(html.includes('（外場の帯・営業中で外場端末がないとき）'));
  assert.ok(!html.includes('c-keypad'), 'no keypad on ⑤');
});

test('the yellow box is fixed Japanese with a grey Chinese line and does not follow the language switch', () => {
  const ja = renderToStaticMarkup(React.createElement(FieldCodeWhere, { full: true }));
  for (const locale of locales) {
    const html = screen({ kind: 'unregistered' }, { locale });
    assert.ok(html.includes(ja), `${locale}: the same box`);
  }
  for (const words of ['コードは PC で出します', '码在电脑上出：', '開単頁のいちばん上の黄色い帯', '开单页最上面的黄条', '今日の受付', '＋ 端末を登録する', '今日だけのコードを出す']) assert.ok(text(ja).includes(words), words);
  assert.ok(ja.includes('lang="ja"') && ja.includes('lang="zh-Hans"'));
  const short = renderToStaticMarkup(React.createElement(FieldCodeWhere));
  assert.ok(short.includes('data-field-code-where="short"'));
  assert.ok(!short.includes('（外場の帯'), '⑥ drops the parentheticals');
  assert.ok(!short.includes('（外场那一条'));
});

test('⑦ two ways to use the device, registering first (blue) and today only (0:00)', () => {
  const html = screen({ kind: 'choose', code: '123456' });
  for (const words of ['この端末をどう使いますか？', 'この端末を登録する', '明日から「営業開始」だけで使えます', '今日だけ使う', '0:00 で切れます']) assert.ok(html.includes(words), words);
  assert.ok(html.indexOf('data-entry-choose="REGISTER"') < html.indexOf('data-entry-choose="TODAY"'));
  assert.match(html, /class="c-field-entry-choice c-field-entry-choice-main" data-entry-choose="REGISTER"/);
  assert.ok(!html.includes('123456'), 'the code is not shown back');
  assert.ok(screen({ kind: 'choose', code: '1' }, { busy: true }).includes('disabled=""'));
});

test('⑧ the name: chips, the note, the button stays off while empty; today-only has no chips', () => {
  const html = screen({ kind: 'name', code: '123456', choice: 'REGISTER', notice: null });
  for (const words of ['この端末の名前', '外場 DT3', '外場 予備', 'この名前で登録する', '名前が空だと押せません・同じ名前は使えません']) assert.ok(html.includes(words), words);
  assert.match(html, /data-entry-name-submit="true" disabled=""/);
  assert.ok(html.includes('id="field-entry-name"'));
  const today = screen({ kind: 'name', code: '123456', choice: 'TODAY', notice: null });
  assert.ok(today.includes('この端末の名前（今日だけ）') && today.includes('この名前で今日だけ使う'));
  assert.ok(!today.includes('data-entry-name-chip'));
  const taken = screen({ kind: 'name', code: '1', choice: 'REGISTER', notice: 'taken' });
  assert.ok(taken.includes('data-entry-name-notice="taken"') && taken.includes('この名前はもう使われています'));
  assert.ok(screen({ kind: 'name', code: '1', choice: 'TODAY', notice: 'todayOnly' }).includes('このコードは今日だけ使えるコードです'));
});

test('⑨ registered: the name, the home-screen-icon warning and つづける', () => {
  const html = screen({ kind: 'registered', name: '外場 DT3', then: 'joined' });
  assert.ok(html.includes('「外場 DT3」を登録しました'));
  assert.ok(html.includes('⚠ 次から必ずホーム画面のアイコンから開いてください。Safari で開くと「未登録」と表示されます。'));
  assert.ok(html.includes('data-entry-home-icon="true"') && html.includes('data-entry-next="true"') && html.includes('つづける'));
  assert.ok(html.includes('登録済み'));
});

test('waiting and entering say what is happening without a keypad', () => {
  const waiting = screen({ kind: 'waiting', name: '外場 DT3', retry: { kind: 'key' } });
  assert.ok(waiting.includes('営業開始をお待ちください') && waiting.includes('外場 DT3・登録済み'));
  assert.ok(screen({ kind: 'waiting', name: '予備', retry: { kind: 'today', code: '1', name: '予備' } }).includes('予備・今日だけ'));
  assert.ok(screen({ kind: 'entering', retrying: false }).includes('つないでいます…'));
  assert.ok(screen({ kind: 'entering', retrying: true }).includes('10 秒ごとにやり直しています'));
});

test('every entry page renders in the four languages with every word filled in', () => {
  const keys = Object.keys(FIELD_ENTRY_COPY.ja);
  for (const locale of locales) {
    assert.deepEqual(Object.keys(FIELD_ENTRY_COPY[locale]).sort(), [...keys].sort(), locale);
    for (const k of keys) assert.ok(String(FIELD_ENTRY_COPY[locale][k]).trim(), `${locale}.${k}`);
    for (const view of [{ kind: 'unregistered' }, { kind: 'choose', code: '1' }, { kind: 'name', code: '1', choice: 'REGISTER', notice: null }, { kind: 'registered', name: 'x', then: 'joined' }]) {
      const html = screen(view, { locale });
      assert.ok(html.includes(`lang="${locale === 'zh' ? 'zh-Hans' : locale}"`), `${locale} ${view.kind}`);
    }
  }
  assert.ok(screen({ kind: 'unregistered' }, { locale: 'zh' }).includes('本机没有登记'));
});

test('⑥ in entry mode: the draft title and lead, the short yellow box, the reason from the entry, and the reconnect button', () => {
  const html = renderToStaticMarkup(React.createElement(FieldPairing, { entry: true, notice: 'ended', onReconnect() {}, onPair() {}, onLeave() {} }));
  for (const words of ['外場', '未接続', '接続コードを入れてください', '事務所でもらった 6 桁の数字', '班が終わったか、この端末が外されました', '登録した端末としてもう一度つなぐ']) assert.ok(html.includes(words), words);
  assert.ok(html.includes('c-keypad'), 'the keypad is unchanged');
  assert.ok(html.includes('data-field-code-where="short"'));
  assert.ok(html.includes('c-field-pairing c-field-pairing-entry'));
  assert.ok(renderToStaticMarkup(React.createElement(FieldPairing, { entry: true, notice: 'todayOnly' })).includes('このコードは今日だけ使えるコードです'));
  assert.ok(renderToStaticMarkup(React.createElement(FieldPairing, { entry: true, notice: 'bad' })).includes('コードが受け付けられませんでした'));
  assert.ok(!renderToStaticMarkup(React.createElement(FieldPairing, { entry: true })).includes('data-entry-reconnect'));
  const plain = renderToStaticMarkup(React.createElement(FieldPairing, { notice: 'ended', onReconnect() {} }));
  assert.ok(!plain.includes('c-field-entry-where') && !plain.includes('data-entry-reconnect') && !plain.includes('班が終わった'), 'without entry the page is as before');
  assert.ok(plain.includes('class="c-field-pairing"'));
});

const session = status => { const s = Object.freeze({ status, error: '', revision: 0 }); return { pair() {}, leave() {}, subscribe: () => () => {}, getSnapshot: () => s }; };
const fakeEntry = hasKey => ({ hasKey: () => hasKey, enterWithKey: async () => ({ kind: 'retry' }), code: async () => ({ kind: 'unknown' }), enroll: async () => ({ kind: 'unknown' }), recoverEnded: async () => false });

test('the live page with the entry opens on 「つないでいます…」 with the keypad mounted but hidden (nothing is decided while rendering)', () => {
  const html = renderToStaticMarkup(React.createElement(FieldConnectionEntry, { connection: { mode: 'real' }, session: session('idle'), entry: fakeEntry(false), Demo: () => null }));
  assert.ok(html.includes('data-field-entry="entering"'));
  assert.match(html, /<section class="c-field-pairing c-field-pairing-entry" hidden=""/);
  const old = renderToStaticMarkup(React.createElement(FieldConnectionEntry, { connection: { mode: 'real' }, session: session('idle'), Demo: () => null }));
  assert.ok(!old.includes('data-field-entry'), 'without the entry the 6-digit page is as before');
  assert.match(old, /<section class="c-field-pairing" lang="ja"/);
});

test('⑩ the menu offers 「この端末を登録する」 only to a device connected today-only (no key)', () => {
  const workState = Object.freeze({ status: 'idle', error: '', plate: '0', view: null, workId: null });
  const controller = { getSnapshot: () => workState, subscribe: () => () => {}, create() {}, refresh() {} };
  const render = hasKey => renderToStaticMarkup(React.createElement(FieldConnectionEntry, { connection: { mode: 'real' }, session: session('paired'), entry: fakeEntry(hasKey), workConnection: { getController: () => controller }, Demo: () => null }));
  const today = render(false);
  assert.ok(today.includes('data-entry-upgrade="true"'));
  assert.ok(today.includes('この端末を登録する') && today.includes('明日からコード不要になります'));
  assert.ok(today.indexOf('data-entry-upgrade="true"') < today.indexOf('c-field-connection-exit-section'), 'above ending the connection');
  assert.ok(!render(true).includes('data-entry-upgrade'), 'a registered device has nothing to register');
});
