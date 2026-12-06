import { describe, expect, it, vi } from 'vitest';
import type { FieldRow, FieldTab } from './fieldModel';
import type { FieldPort, FieldPortEvent } from './fieldPort';
import { createFakeFieldPort } from './fakeFieldPort';
import { FieldPortError } from './fieldPort';
import { memoryFieldPortMemory, type FieldPortMemory } from './fieldPortMemory';
import { createRealFieldRuntime } from './realFieldPort';
import { createFakeFieldBackend, FAKE_BACKEND_CATALOG, FAKE_FIELD_API } from './realFieldPortFakeBackend';

// 網には出ない：fetch は偽の後端（realFieldPortFakeBackend）。時計も止める（借りの更新・読み直しは手で回す）
const stillTimers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
const stillIntervals = { setInterval: (() => 0) as unknown as typeof setInterval, clearInterval: (() => undefined) as typeof clearInterval };
const NOW = Date.parse('2026-10-18T01:23:00Z'); // JST 10:23

async function setup() {
  const backend = createFakeFieldBackend({ now: () => NOW });
  const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
  await rt.pair(backend.pairingCode);
  return { backend, rt, port: rt.port };
}

const row = (over: Partial<FieldRow> = {}): FieldRow => ({
  key: 'tmp-1', readingId: null, lineId: null, productId: '101', productName: 'アルミ', gross: '120', tare: '0', dustRate: '0', deduction: '0', ...over,
});

async function expectPortError(p: Promise<unknown>, code: string | RegExp, retryable?: boolean) {
  const e = await p.then(() => null, (err: unknown) => err);
  expect(e).toBeInstanceOf(FieldPortError);
  expect((e as FieldPortError).code).toMatch(code);
  if (retryable !== undefined) expect((e as FieldPortError).retryable).toBe(retryable);
}

describe('realFieldPort（偽の後端の上で本物の規約を通す）', () => {
  it('ペアリング前は FIELD_NOT_PAIRED（画面はまだ無い・勝手に何かを作らない）', async () => {
    const backend = createFakeFieldBackend();
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals });
    await expectPortError(rt.port.createWork('1234'), 'FIELD_NOT_PAIRED', false);
    await expectPortError(rt.pair('000000'), /FIELD_/);
    expect(backend.works.size).toBe(0);
  });

  it('品目一覧: 値段は持たず、率・控除・訳名を写す', async () => {
    const { port } = await setup();
    const cat = await port.catalog();
    expect(cat.map((c) => c.id)).toEqual(['101', '102']);
    expect(cat[1]).toMatchObject({ name: '鉄くず', unit: 'kg', defaultDustRate: '5', defaultDeduction: '0' });
    expect(cat[0].nameZh).toBe('铝');
    expect(Object.keys(cat[0])).not.toContain('unitPrice');
  });

  it('品目一覧: 単位が kg でない品目は（行が単位を持つまで）出さない', async () => {
    const backend = createFakeFieldBackend({ catalog: [...FAKE_BACKEND_CATALOG, { ...FAKE_BACKEND_CATALOG[0], productId: '109', name: 'タイヤ', unitCode: '本' }] });
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const items = await rt.port.catalog();
    expect(items.map((p) => p.id)).not.toContain('109');
    expect(items.length).toBe(FAKE_BACKEND_CATALOG.length);
  });

  it('作業を作る → 一覧に出る（車番 1234・入力中）', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('1234');
    expect(tab).toMatchObject({ vehicleNo: '1234', status: 'input', rows: [] });
    expect(tab.workId).toBe([...backend.works.keys()][0]);
    const tabs = await port.openTabs();
    expect(tabs.map((t) => t.vehicleNo)).toEqual(['1234']);
    expect(tabs[0].key).toBe(tab.key);
  });

  it('車番が不正なら後端に送らず落とす', async () => {
    const { port, backend } = await setup();
    await expectPortError(port.createWork('12345'), 'FIELD_PLATE_INVALID', false);
    expect(backend.requests.some((r) => r.path === 'shared-work/create')).toBe(false);
  });

  it('行を書く: 読取 → 記録まで通り、後端が確かめた値の行（r: キー）が返る', async () => {
    const { port } = await setup();
    await port.catalog();
    const tab = await port.createWork('1234');
    const saved = await port.saveRow(tab, row({ gross: '120.5', tare: '10', deduction: '2' }));
    expect(saved.key).toBe(tab.key);
    expect(saved.rows).toHaveLength(1);
    expect(saved.rows[0]).toMatchObject({ productId: '101', gross: '120.5', tare: '10', deduction: '2' });
    expect(saved.rows[0].key).toMatch(/^r:/);
    // 2 行目は 1 行目を残したまま足す
    const two = await port.saveRow(saved, row({ key: 'tmp-2', productId: '102', productName: '鉄くず', gross: '860', dustRate: '5' }));
    expect(two.rows.map((r) => r.productId).sort()).toEqual(['101', '102']);
    expect(two.rows.find((r) => r.productId === '102')).toMatchObject({ gross: '860', dustRate: '5' });
  });

  it('保存の返事が画面に届く前に同じ行をもう一度保存（総重量→すぐ風袋）→ 2 回目は同じ読取の修正・行は 1 本', async () => {
    // 2026-10-18 実機相当の通し試験で、同じ品目が 2 行（正味の合計がほぼ倍）になった
    const { port, backend } = await setup();
    const tab = await port.createWork('4321');
    const first = port.saveRow(tab, row({ gross: '1250' }));
    const second = port.saveRow(tab, row({ gross: '1250', tare: '250' })); // 画面はまだ仮キーの行（readingId なし）を持っている
    await first;
    const last = await second;
    expect(last.rows).toHaveLength(1);
    expect(last.rows[0]).toMatchObject({ gross: '1250', tare: '250' });
    expect(backend.writes('completeReading')).toHaveLength(1);
    expect(backend.writes('correctReading')).toHaveLength(1);
  });

  it('この頁で書いた行は直せる（correctReading）・同じ値なら何も送らない', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('77');
    const saved = await port.saveRow(tab, row());
    const r0 = saved.rows[0];
    const fixed = await port.saveRow(saved, { ...r0, gross: '130' });
    expect(fixed.rows[0]).toMatchObject({ readingId: r0.readingId, gross: '130' });
    expect(backend.writes('correctReading')).toHaveLength(1);
    await port.saveRow(fixed, fixed.rows[0]);
    expect(backend.writes('correctReading')).toHaveLength(1);
  });

  it('同時編集（#1478・A 査読 #1479 F8）: 本物の口は leaseWrites:false —— 行を書く・直すで借り（shared-work/lease）を一度も取らない', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('78');
    const saved = await port.saveRow(tab, row());
    await port.saveRow(saved, { ...saved.rows[0], gross: '130' });
    expect(backend.writes('correctReading')).toHaveLength(1); // 陽性対照: 直しは届いている
    expect(backend.requests.filter((r) => r.path === 'shared-work/lease')).toHaveLength(0);
  });

  it('送信 → sent・直しても送信済みのまま（自動で内場へ届く・2.0 11-09 ①）・履歴に今日の時刻', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('56');
    const saved = await port.saveRow(tab, row());
    const sent = await port.send(saved);
    expect(sent.status).toBe('sent');
    expect(sent.dirtySinceSend).toBe(false);
    expect(backend.writes('markFieldPartCompleted')).toHaveLength(1);
    const edited = await port.saveRow(sent, { ...sent.rows[0], gross: '99' });
    expect(edited.status).toBe('sent');
    expect(edited.dirtySinceSend).toBe(false);
    expect(backend.writes('markFieldPartCompleted')).toHaveLength(1); // 直しは開き直さない＝送り直さない
    const hist = await port.history('2026-10-18');
    expect(hist).toEqual([expect.objectContaining({ vehicleNo: '56', sentAt: '10:23', itemCount: 1, netTotal: 99, outcome: 'sent' })]);
    expect(await port.history('2026-10-17')).toEqual([]);
  });

  it('送信後に新しい行 → 外場部分が開き直る（reopen）→ 端末が自分で送り直す・送信済みのまま（2.0 11-09 ①）', async () => {
    const { port, backend } = await setup();
    const sent = await port.send(await port.saveRow(await port.createWork('56'), row()));
    const more = await port.saveRow(sent, row({ key: 'tmp-2', productId: '102', gross: '50' }));
    expect(more.status).toBe('sent');
    expect(more.dirtySinceSend).toBe(false);
    expect(more.rows).toHaveLength(2);
    expect(backend.writes('reopenFieldPartOnNewGoods')).toHaveLength(1);
    expect(backend.writes('markFieldPartCompleted')).toHaveLength(2);
  });

  it('未送信の来場は足しても自動で送らない（送るのは人・送信済みだった物だけ送り直す）', async () => {
    const { port, backend } = await setup();
    const tab = await port.saveRow(await port.createWork('56'), row());
    const more = await port.saveRow(tab, row({ key: 'tmp-2', productId: '102', gross: '50' }));
    expect(more.status).toBe('input');
    expect(backend.writes('markFieldPartCompleted')).toHaveLength(0);
  });

  it('内場が手で直した車番を外場は黙って上書きしない: 画面の車番が古ければ送らず、最新を見せて断る（2.0 11-09 ①）', async () => {
    const { port, backend } = await setup();
    const sent = await port.send(await port.saveRow(await port.createWork('1234'), row()));
    backend.officeAmendPlate(sent.workId!, { number: '1235', region: '姫路', class: null, kana: null });
    await expectPortError(port.amendPlate(sent, { region: '大阪', plateClass: '', kana: '' }), 'FIELD_PLATE_CHANGED_ELSEWHERE', false);
    expect(backend.writes('amendPlate')).toHaveLength(0);
    const [now] = await port.openTabs();
    expect(now.vehicleNo).toBe('1235');
    expect(now.plate.region).toBe('姫路');
    // 最新を見た上での直しは通る（後から直した方が勝つ）
    const ok = await port.amendPlate(now, { region: '大阪', plateClass: '', kana: '' });
    expect(ok.plate.region).toBe('大阪');
    expect(backend.writes('amendPlate')).toHaveLength(1);
  });

  it('車牌を直す: 変わったときだけ amendPlate・送信済みは開き直るが端末が送り直す（2.0 11-09 ①）', async () => {
    const { port, backend } = await setup();
    const sent = await port.send(await port.saveRow(await port.createWork('1234'), row()));
    const same = await port.amendPlate(sent, { region: '', plateClass: '', kana: '' });
    expect(same.status).toBe('sent');
    expect(backend.writes('amendPlate')).toHaveLength(0);
    const amended = await port.amendPlate(same, { region: '姫路', plateClass: '400', kana: 'あ' });
    expect(amended.plate).toEqual({ region: '姫路', plateClass: '400', kana: 'あ' });
    expect(amended.status).toBe('sent');
    expect(backend.writes('markFieldPartCompleted')).toHaveLength(2);
    expect(backend.writes('amendPlate')[0].body.command.payload.plate).toEqual({ number: '1234', region: '姫路', class: '400', kana: 'あ' });
  });

  it('内場が取った後（PC タブの登録あり）に車番を直しても送信済みのまま・再送信を求めない（裁定 176 ①）', async () => {
    const { port, backend } = await setup();
    const sent = await port.send(await port.saveRow(await port.createWork('1234'), row()));
    backend.registerPcTab(sent.workId!);
    const amended = await port.amendPlate(sent, sent.plate, '58');
    expect(amended.vehicleNo).toBe('58');
    expect(amended.status).toBe('sent');
    expect(backend.writes('amendPlate')).toHaveLength(1);
  });

  it('車番はあとで（10-26 裁定 140）: 空の車番で作れて量れる・送信は後端が断る（11-08「至少得有一个车号吧」）・後から車番を入れれば送れる', async () => {
    const { port, backend } = await setup();
    const blank = await port.saveRow(await port.createWork(''), row());
    expect(blank.vehicleNo).toBe('');
    expect(blank.rows).toHaveLength(1);
    await expect(port.send(blank)).rejects.toBeTruthy();
    expect(backend.writes('markFieldPartCompleted').length).toBeGreaterThan(0);
    const numbered = await port.amendPlate(blank, blank.plate, '812');
    expect(numbered.vehicleNo).toBe('812');
    expect(backend.writes('amendPlate')[0].body.command.payload.plate).toMatchObject({ number: '812' });
    expect((await port.send(numbered)).status).toBe('sent');
  });

  it('車番があれば明細が 1 行も無くても送れる（11-08）', async () => {
    const { port } = await setup();
    const empty = await port.createWork('0');
    expect(empty.rows.filter((r) => r.productId || r.gross)).toHaveLength(0);
    expect((await port.send(empty)).status).toBe('sent');
  });

  it('行を消す', async () => {
    const { port } = await setup();
    const saved = await port.saveRow(await port.createWork('1'), row());
    const after = await port.removeRow(saved, saved.rows[0]);
    expect(after.rows).toEqual([]);
    await expectPortError(port.removeRow(after, row()), 'FIELD_ROW_NOT_SAVED', false);
  });

  it('タブを跨いで書く: 別の作業へ切り替えてから書く', async () => {
    const { port } = await setup();
    const a = await port.createWork('11');
    const b = await port.createWork('22');
    const a2 = await port.saveRow(a, row({ gross: '10' }));
    const b2 = await port.saveRow(b, row({ gross: '20' }));
    expect(a2.rows[0].gross).toBe('10');
    expect(b2.rows[0].gross).toBe('20');
    const tabs = await port.openTabs();
    expect(tabs.map((t) => [t.vehicleNo, t.rows.length])).toEqual([['11', 1], ['22', 1]]);
  });

  it('拒否: 版のずれ（VERSION_CONFLICT）は retryable で返す', async () => {
    const { port, backend } = await setup();
    const saved = await port.saveRow(await port.createWork('9'), row());
    backend.refuseNextWrite('VERSION_CONFLICT');
    await expectPortError(port.send(saved), 'FIELD_VERSION_CONFLICT', true);
    const again = await port.send(saved);
    expect(again.status).toBe('sent');
  });

  it('拒否: 内場が採用済みなどの理由は retryable でない', async () => {
    const { port, backend } = await setup();
    const saved = await port.saveRow(await port.createWork('9'), row());
    backend.refuseNextWrite('RECONCILIATION_REQUIRED');
    await expectPortError(port.removeRow(saved, saved.rows[0]), 'FIELD_RECONCILIATION_REQUIRED', false);
  });

  it('拒否: 風袋を扱えない品目に風袋を入れたら黙って落とさない', async () => {
    const backend = createFakeFieldBackend({ catalog: [{ productId: '201', name: 'ナゲット', categoryId: null, category: null, unitCode: 'kg', unitState: 'RESOLVED', defaultWeightDeductionRaw: '0', masterRevision: 'c'.repeat(64) }] });
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals });
    await rt.pair(backend.pairingCode);
    const tab = await rt.port.createWork('3');
    await expectPortError(rt.port.saveRow(tab, row({ productId: '201', tare: '5' })), 'FIELD_MEASUREMENT_UNSUPPORTED', false);
    // 後端に読取を作る前に落とす（作ってから落とすと記録されない読取が残り、直しても FIELD_READING_BUSY で止まる・#923 Codex P1）
    const fixed = await rt.port.saveRow(tab, row({ productId: '201', tare: '0' }));
    expect(fixed.rows).toHaveLength(1);
  });

  it('口の表: 演示版（fakeFieldPort）にある口と FieldPort の任意の口は、本物の口にも全部ある（#1143 車番候補が演示版だけに付いて本番で出なかった）', () => {
    // FieldPort に任意の口を足したら、ここに足すまで tsc が赤い（本物に付け忘れたまま演示版だけで動く、を防ぐ）
    type OptionalKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T];
    const optional: Record<OptionalKeys<FieldPort>, true> = { plateCandidates: true, usualProducts: true, productCategories: true, commonRemarks: true, attemptOf: true, ackForced: true, ackOfficeChanged: true, scale: true, presence: true };
    const backend = createFakeFieldBackend();
    const real = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals }).port;
    const has = new Set(Object.keys(real).filter((k) => (real as unknown as Record<string, unknown>)[k] != null));
    const fakeKeys = Object.keys(createFakeFieldPort('input'));
    expect(fakeKeys.filter((k) => !has.has(k))).toEqual([]);
    expect(Object.keys(optional).filter((k) => !has.has(k))).toEqual([]);
  });

  it('「現場が触っている」札: 配対の鍵で POST /field-agent/shared-work/presence（deviceKey・workId・lineId・action）・後端が古くて 404 でも投げない', async () => {
    const backend = createFakeFieldBackend();
    const sent: { key: string | null; body: Record<string, unknown> }[] = [];
    let status = 200;
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes('/api/field-agent/shared-work/presence')) return backend.fetchImpl(input, init);
      sent.push({ key: new Headers(init?.headers).get('X-Field-Key'), body: JSON.parse(String(init?.body)) });
      return Promise.resolve(new Response(status === 200 ? '{"mine":true}' : '', { status }));
    }) as typeof fetch;
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    rt.port.presence!('w1', 'L1', 'enter');
    status = 404;
    rt.port.presence!('w1', 'L1', 'leave');
    await new Promise((r) => setTimeout(r, 0));
    expect(sent.map((x) => x.body.action)).toEqual(['enter', 'leave']);
    expect(sent[0].key).toBeTruthy();
    expect(sent[0].body).toMatchObject({ workId: 'w1', lineId: 'L1' });
    expect(typeof sent[0].body.deviceKey).toBe('string');
  });

  it('車番候補: 本物の口が配対の鍵で GET /field-agent/plate-candidates を聞き、車牌の 4 欄だけを画面へ渡す（#1143 の画面が本番で動く）', async () => {
    const backend = createFakeFieldBackend();
    const asked: { url: string; key: string | null; method: string | undefined }[] = [];
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.includes('/api/field-agent/plate-candidates')) return backend.fetchImpl(input, init);
      asked.push({ url, key: new Headers(init?.headers).get('X-Field-Key'), method: init?.method });
      return Promise.resolve(new Response(JSON.stringify({ wireVersion: 'field-plate-candidates/1',
        items: [{ number: '10', region: '足立', class: '400', kana: 'あ' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }) as typeof fetch;
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    const ask = rt.port.plateCandidates;
    expect(ask).toBeTypeOf('function');
    // 配対前は鍵が無い → 聞かずに失敗（画面は今までどおり車両詳細へ）
    expect(await ask!('10', { signal: new AbortController().signal })).toEqual({ ok: false, status: 0 });
    expect(asked).toHaveLength(0);
    await rt.pair(backend.pairingCode);
    const res = await ask!('10', { signal: new AbortController().signal });
    expect(res).toEqual({ ok: true, number: '10', items: [{ number: '10', region: '足立', class: '400', kana: 'あ' }] });
    expect(asked).toHaveLength(1);
    expect(asked[0].method).toBe('GET');
    expect(new URL(asked[0].url).searchParams.get('number')).toBe('10');
    expect(asked[0].key).toMatch(/^field1\./);
  });

  it('この車のいつもの: 本物の口が配対の鍵で GET /field-agent/usual-products を聞き、productId と枚数だけを画面へ渡す（裁定 162）', async () => {
    const backend = createFakeFieldBackend();
    const asked: { url: string; key: string | null; method: string | undefined }[] = [];
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.includes('/api/field-agent/usual-products')) return backend.fetchImpl(input, init);
      asked.push({ url, key: new Headers(init?.headers).get('X-Field-Key'), method: init?.method });
      return Promise.resolve(new Response(JSON.stringify({ wireVersion: 'field-usual-products/1',
        vehicle: [{ productId: '201', count: 4 }], shop: [{ productId: '7', count: 90 }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }) as typeof fetch;
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    const ask = rt.port.usualProducts;
    expect(ask).toBeTypeOf('function');
    expect(await ask!('887', { signal: new AbortController().signal })).toEqual({ ok: false, status: 0 }); // 配対前は聞かない
    expect(asked).toHaveLength(0);
    await rt.pair(backend.pairingCode);
    const res = await ask!('887', { signal: new AbortController().signal });
    expect(res).toEqual({ ok: true, number: '887', vehicle: [{ productId: '201', count: 4 }], shop: [{ productId: '7', count: 90 }] });
    expect(asked).toHaveLength(1);
    expect(asked[0].method).toBe('GET');
    expect(new URL(asked[0].url).searchParams.get('number')).toBe('887');
    expect(new URL(asked[0].url).searchParams.get('v')).toBe('2'); // 手袋版 ③: 12 枡は v=2 で聞く（/1 の返事も読める）
    expect(asked[0].key).toMatch(/^field1\./);
  });

  it('配対後の要求が返らない（携帯の網で宙づり）→ 時間切れで未確定・書き込み待ちを残さない（#923 Codex P1）', async () => {
    const backend = createFakeFieldBackend();
    let hang = false;
    // 後端には届いて書かれたが、返事が宙づり（いちばん厄介な形）
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (!hang || !String(init?.body ?? '').includes('markFieldPartCompleted')) return backend.fetchImpl(input, init);
      void backend.fetchImpl(input, init);
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    }) as typeof fetch;
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timeoutMs: 50, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const saved = await rt.port.saveRow(await rt.port.createWork('56'), row());
    hang = true;
    const e = await rt.port.send(saved).then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(FieldPortError);
    expect((e as FieldPortError).retryable).toBe(true);
    expect((e as FieldPortError).code).toMatch(/UNKNOWN/);
    hang = false;
    const settled = await rt.port.recheck(); // 宙づりのままなら serial の後ろで永遠に待つ
    expect(settled.find((t) => t.workId === saved.workId)?.status).toBe('sent');
    expect(backend.writes('markFieldPartCompleted')).toHaveLength(1); // 送り直していない
  }, 3000);

  it('購読が 2 つ: 先の購読を外しても一覧の読み直しは止めない・最後が外れたら止める（#923 Codex P2）', async () => {
    const live = new Set<number>();
    let id = 0;
    const intervals = {
      setInterval: (() => { live.add(++id); return id; }) as unknown as typeof setInterval,
      clearInterval: ((h: number) => { live.delete(h); }) as unknown as typeof clearInterval,
    };
    const backend = createFakeFieldBackend();
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const off1 = rt.port.subscribe(() => undefined, () => undefined);
    const off2 = rt.port.subscribe(() => undefined, () => undefined);
    off1();
    expect(live.size).toBe(1);
    off2();
    expect(live.size).toBe(0);
  });

  it('画面が隠れている間は一覧を読まない（activity を渡したとき・#923 Codex P2）', async () => {
    const backend = createFakeFieldBackend();
    let lists = 0;
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/shared-work/list')) lists++;
      return backend.fetchImpl(input, init);
    }) as typeof fetch;
    const quiet = { addEventListener: () => undefined, removeEventListener: () => undefined };
    const page = { ...quiet, visibilityState: 'hidden' };
    let tick: () => void = () => undefined;
    const intervals = {
      setInterval: ((f: () => void) => { tick = f; return 1; }) as unknown as typeof setInterval,
      clearInterval: (() => undefined) as typeof clearInterval,
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals, now: () => NOW, activity: { page, events: quiet, network: { onLine: true } } });
    await rt.pair(backend.pairingCode);
    const activity = vi.spyOn(rt.connection, 'setReadActivity');
    rt.port.subscribe(() => undefined, () => undefined);
    expect(activity).toHaveBeenLastCalledWith(false); // 購読しても隠れた画面の判定を上書きしない
    const before = lists;
    tick();
    await new Promise((res) => setTimeout(res, 20));
    expect(lists).toBe(before);
    page.visibilityState = 'visible';
    tick();
    await new Promise((res) => setTimeout(res, 20));
    expect(lists).toBeGreaterThan(before);
  });

  it('網が無い間は一覧を読まず、画面には「つながっていない」を出す', async () => {
    const backend = createFakeFieldBackend();
    const quiet = { addEventListener: () => undefined, removeEventListener: () => undefined };
    const network = { onLine: true };
    let tick: () => void = () => undefined;
    const intervals = {
      setInterval: ((f: () => void) => { tick = f; return 1; }) as unknown as typeof setInterval,
      clearInterval: (() => undefined) as typeof clearInterval,
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals, now: () => NOW, activity: { page: { ...quiet, visibilityState: 'visible' }, events: quiet, network } });
    await rt.pair(backend.pairingCode);
    const seen: boolean[] = [];
    rt.port.subscribe(() => undefined, (o) => seen.push(o));
    network.onLine = false;
    tick();
    await new Promise((res) => setTimeout(res, 20));
    expect(seen.at(-1)).toBe(false);
  });

  it('オフライン → 送信は未確定（retryable）→「結果を確認」で同じ要求を問い合わせ、二重に送らない', async () => {
    const { port, backend } = await setup();
    const online: boolean[] = [];
    const off = port.subscribe(() => undefined, (o) => online.push(o));
    const saved = await port.saveRow(await port.createWork('56'), row());
    backend.loseNext('write'); // 後端は送信を受けたが返事が届かない
    await expectPortError(port.send(saved), 'FIELD_SUBMIT_UNKNOWN', true);
    backend.setOffline(true);
    await port.pollNow();
    expect(online.at(-1)).toBe(false);
    await expectPortError(port.recheck(), /FIELD_/);
    backend.setOffline(false);
    const tabs = await port.recheck();
    expect(online.at(-1)).toBe(true);
    expect(tabs[0].status).toBe('sent');
    expect(backend.writes('markFieldPartCompleted')).toHaveLength(1);
    expect(await port.history('2026-10-18')).toEqual([expect.objectContaining({ sentAt: '10:23' })]);
    off();
  });

  it('返事が届かないまま一覧の読み直しが通った → 自分で結果を問い合わせて片付ける（送り直さない）', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const saved = await port.saveRow(await port.createWork('56'), row());
    backend.loseNext('write');
    await expectPortError(port.send(saved), 'FIELD_SUBMIT_UNKNOWN', true);
    await port.pollNow();
    const last = events.filter((e): e is Extract<FieldPortEvent, { kind: 'tabs' }> => e.kind === 'tabs').at(-1)!;
    expect(last.tabs[0].status).toBe('sent');
    expect(backend.writes('markFieldPartCompleted')).toHaveLength(1);
    // 片付いたので次の書き込みが通る
    const again = await port.saveRow(last.tabs[0], row({ key: 'tmp-2', gross: '50' }));
    expect(again.rows).toHaveLength(2);
    off();
  });

  it('作業を作った返事が届かない → 未確定 → 結果を確認で 1 台だけ', async () => {
    const { port, backend } = await setup();
    backend.loseNext('create');
    await expectPortError(port.createWork('1234'), 'FIELD_CREATE_UNKNOWN', true);
    const tabs = await port.recheck();
    expect(tabs.map((t) => t.vehicleNo)).toEqual(['1234']);
    expect(backend.works.size).toBe(1);
    expect(backend.requests.filter((r) => r.path === 'shared-work/create')).toHaveLength(1);
  });

  it('読取の返事が届かない → 未確定 → 結果を確認で記録済みに', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('8');
    backend.loseNext('write'); // completeReading は処理されたが返事が届かない
    await expectPortError(port.saveRow(tab, row()), 'FIELD_READING_UNKNOWN', true);
    const tabs = await port.recheck();
    expect(tabs[0].rows).toHaveLength(1);
    expect(backend.writes('completeReading')).toHaveLength(1);
  });

  it('書いている間は一覧を読み直さない（書いた結果は書いた側が返す・#923 A 変異 nowritinggate）', async () => {
    const backend = createFakeFieldBackend();
    let held: (() => void) | null = null;
    // 読取の書き込み（shared-work/line）を 1 回だけ止めておく
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (held !== null || !String(input).endsWith('/shared-work/line')) return backend.fetchImpl(input, init);
      return new Promise<Response>((resolve) => { held = () => resolve(backend.fetchImpl(input, init)); });
    }) as typeof fetch;
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const off = rt.port.subscribe(() => undefined, () => undefined);
    const tab = await rt.port.createWork('1234');
    const saving = rt.port.saveRow(tab, row());
    await vi.waitFor(() => expect(held).not.toBeNull());
    const lists = () => backend.requests.filter((r) => r.path === 'shared-work/list').length;
    const before = lists();
    await rt.port.pollNow();
    expect(lists()).toBe(before);
    held!();
    expect((await saving).rows).toHaveLength(1);
    await rt.port.pollNow();
    expect(lists()).toBe(before + 1);
    off();
  });

  it('新しい行は変わった欄だけ送る（0 の欄を送り直して版を進めない・#923 A 変異 resendsame）', async () => {
    const { port, backend } = await setup();
    await port.saveRow(await port.createWork('1234'), row({ gross: '120' }));
    expect(backend.writes('inputChanged').map((r) => r.body.command.payload.field)).toEqual(['weight']);
  });

  it('前の読取が記録されないまま残っていたら、次の行は FIELD_READING_BUSY で止める（もう 1 本作らない・#923 A 変異 nobusy）', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('1234');
    await expectPortError(port.saveRow(tab, row({ gross: '' })), 'FIELD_READING_NOT_RECORDABLE', false);
    const appended = backend.writes('appendReading').length;
    await expectPortError(port.saveRow(tab, row({ key: 'tmp-2', gross: '50' })), 'FIELD_READING_BUSY', true);
    expect(backend.writes('appendReading')).toHaveLength(appended);
  });

  it('送信後に直しても、どの作業も「もう一度送信」にならない（別のタブへ移って書いても・2.0 11-09 ①）', async () => {
    const { port } = await setup();
    const a = await port.send(await port.saveRow(await port.createWork('11'), row({ gross: '10' })));
    const b = await port.send(await port.saveRow(await port.createWork('22'), row({ gross: '20' })));
    await port.saveRow(b, { ...b.rows[0], gross: '25' }); // 開いている B を直す
    await port.amendPlate(a, a.plate); // 同じ車牌で A へ移る（何も変えない）
    const tabs = await port.openTabs();
    expect(tabs.map((t) => [t.vehicleNo, t.status, t.dirtySinceSend])).toEqual([['11', 'sent', false], ['22', 'sent', false]]);
  });

  it('別の車へ移ってから戻っても、前に書いた重量を直せる（姿から取り込む・大王 10-18 上線前 ①）', async () => {
    const { port, backend } = await setup();
    const a = await port.saveRow(await port.createWork('11'), row({ gross: '10' }));
    await port.saveRow(await port.createWork('22'), row({ gross: '20' }));
    const back = (await port.openTabs()).find((t) => t.vehicleNo === '11')!;
    const fixed = await port.saveRow(back, { ...back.rows[0], gross: '15' });
    expect(fixed.rows.map((r) => r.gross)).toEqual(['15']);
    expect(fixed.rows[0].lineId).toBe(a.rows[0].lineId);
    const corrections = backend.writes('correctReading');
    expect(corrections).toHaveLength(1);
    expect(corrections[0].body.command.payload.inputs.weight).toBe('15');
    expect(corrections[0].body.command.readingId).toBe(a.rows[0].readingId);
  });

  it('別の端末（開き直した頁）が書いた重量も直せる', async () => {
    const backend = createFakeFieldBackend();
    const first = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await first.pair(backend.pairingCode);
    const written = await first.port.saveRow(await first.port.createWork('33'), row({ gross: '30' }));
    const second = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await second.pair(backend.pairingCode);
    const tab = (await second.port.openTabs()).find((t) => t.vehicleNo === '33')!;
    expect(tab.rows[0].readingId).toBe(written.rows[0].readingId);
    const fixed = await second.port.saveRow(tab, { ...tab.rows[0], gross: '31' });
    expect(fixed.rows.map((r) => r.gross)).toEqual(['31']);
    expect(backend.writes('correctReading')).toHaveLength(1);
  });

  describe('🔴 内場（PC）が直して書き戻した行を、外場がそのまま続けて直せる（本地三方全測 10-19 #9: 何度入れても「保存できませんでした」）', () => {
    async function officeFixed(send: boolean) {
      const { port, backend } = await setup();
      const events: FieldPortEvent[] = [];
      const off = port.subscribe((e) => events.push(e), () => undefined);
      let tab = await port.saveRow(await port.createWork('5678'), row({ productId: '101', gross: '900', tare: '600' }));
      if (send) tab = await port.send(tab);
      backend.officeCorrects(tab.workId!, tab.rows[0].lineId!, tab.rows[0].readingId!, { weight: '950' });
      await port.pollNow();
      const seen = events.filter((e): e is Extract<FieldPortEvent, { kind: 'tabs' }> => e.kind === 'tabs').at(-1)!.tabs.find((t) => t.vehicleNo === '5678')!;
      expect(seen.rows[0].gross).toBe('950');
      return { port, backend, seen, off };
    }
    it.each([['送信前', false], ['送信後', true]])('%s: 皮重を直すと PC の総重量のまま correctReading が届く', async (_label, send) => {
      const { port, backend, seen, off } = await officeFixed(send);
      const fixed = await port.saveRow(seen, { ...seen.rows[0], tare: '650' });
      expect(fixed.rows[0]).toMatchObject({ readingId: seen.rows[0].readingId, gross: '950', tare: '650' });
      const corrections = backend.writes('correctReading');
      expect(corrections.at(-1)!.body.command.payload.inputs).toMatchObject({ weight: '950', tareWeight: '650' });
      off();
    });
  });

  describe('被盖（2.0 11-09 ②）: 自分が最後に書いた格を内場が変えた時だけ知らせる', () => {
    const lastTab = (events: FieldPortEvent[], no: string) =>
      events.filter((e): e is Extract<FieldPortEvent, { kind: 'tabs' }> => e.kind === 'tabs').at(-1)!.tabs.find((t) => t.vehicleNo === no)!;
    it('自分が打った総重量を内場が直した → 一度だけ officeOverwrote＋黄色・次の読み直しでは鳴らさない', async () => {
      const { port, backend } = await setup();
      const events: FieldPortEvent[] = [];
      const off = port.subscribe((e) => events.push(e), () => undefined);
      const tab = await port.saveRow(await port.createWork('5678'), row({ productId: '101', gross: '900', tare: '600' }));
      expect(tab.officeOverwrote ?? null).toBeNull();
      backend.officeCorrects(tab.workId!, tab.rows[0].lineId!, tab.rows[0].readingId!, { weight: '950' });
      await port.pollNow();
      const seen = lastTab(events, '5678');
      expect(seen.officeOverwrote?.cells).toEqual([`${seen.rows[0].key}:gross`]);
      expect(seen.officeChangedCells).toContain(`${seen.rows[0].key}:gross`);
      backend.officeHolds(tab.workId!, tab.rows[0].lineId!); // 何か変わって読み直しが来ても
      await port.pollNow();
      expect(lastTab(events, '5678').officeOverwrote ?? null).toBeNull();
      off();
    });
    it('自分が書いていない格（内場が先に入れた控除）を内場が変えても鳴らさない・自分の書き込みの回声も鳴らさない', async () => {
      const { port, backend } = await setup();
      const events: FieldPortEvent[] = [];
      const off = port.subscribe((e) => events.push(e), () => undefined);
      const tab = await port.saveRow(await port.createWork('5678'), row({ productId: '101', gross: '900', tare: '600' }));
      const fixed = await port.saveRow(tab, { ...tab.rows[0], tare: '650' });
      expect(fixed.officeOverwrote ?? null).toBeNull();
      backend.officeCorrects(tab.workId!, tab.rows[0].lineId!, tab.rows[0].readingId!, { deductionWeight: '12' });
      await port.pollNow();
      expect(lastTab(events, '5678').officeOverwrote ?? null).toBeNull();
      off();
    });
  });

  describe('「内場が変更」の札（裁定 278〔仮番〕・大王 11-13 卡答）: 車ごとに覚え、外場が「決定」するまで消さない', () => {
    const lastTab = (events: FieldPortEvent[], no: string) =>
      events.filter((e): e is Extract<FieldPortEvent, { kind: 'tabs' }> => e.kind === 'tabs').at(-1)!.tabs.find((t) => t.vehicleNo === no)!;
    it('内場が直した格は次の読み直しでも札が残る → 決定で消える → 内場がまた直せば戻る', async () => {
      const { port, backend } = await setup();
      const events: FieldPortEvent[] = [];
      const off = port.subscribe((e) => events.push(e), () => undefined);
      const tab = await port.saveRow(await port.createWork('5678'), row({ productId: '101', gross: '900', tare: '600' }));
      const [wid, lid, rid] = [tab.workId!, tab.rows[0].lineId!, tab.rows[0].readingId!];
      backend.officeCorrects(wid, lid, rid, { weight: '950' });
      await port.pollNow();
      const key = lastTab(events, '5678').rows[0].key;
      expect(lastTab(events, '5678').officeMarkedCells).toEqual([`${key}:gross`]);
      backend.officeHolds(wid, lid); // 何も変わらない読み直し: 光る差分は空でも札は残る
      await port.pollNow();
      expect(lastTab(events, '5678').officeChangedCells).toEqual([]);
      expect(lastTab(events, '5678').officeMarkedCells).toEqual([`${key}:gross`]);
      expect(port.ackOfficeChanged!(wid, rid, ['gross', 'tare'])).toEqual([]);
      backend.officeHolds(wid, lid);
      await port.pollNow();
      expect(lastTab(events, '5678').officeMarkedCells ?? []).toEqual([]);
      backend.officeCorrects(wid, lid, rid, { weight: '960' });
      await port.pollNow();
      expect(lastTab(events, '5678').officeMarkedCells).toEqual([`${key}:gross`]);
      off();
    });
    it('🔴 決定で外した後、内場が行を持ったまま外場が直して書いても、自分の書いた回声で札を挂け直さない（#1646 Codex P2）', async () => {
      const { port, backend } = await setup();
      const events: FieldPortEvent[] = [];
      const off = port.subscribe((e) => events.push(e), () => undefined);
      const tab = await port.saveRow(await port.createWork('5678'), row({ productId: '101', gross: '900', tare: '600' }));
      const [wid, lid, rid] = [tab.workId!, tab.rows[0].lineId!, tab.rows[0].readingId!];
      backend.officeHolds(wid, lid);
      backend.officeCorrects(wid, lid, rid, { weight: '950' });
      await port.pollNow();
      const seen = lastTab(events, '5678');
      expect(seen.officeMarkedCells).toEqual([`${seen.rows[0].key}:gross`]);
      expect(port.ackOfficeChanged!(wid, rid, ['gross', 'tare', 'dust', 'deduction'])).toEqual([]);
      const saved = await port.saveRow(seen, { ...seen.rows[0], gross: '960' });
      expect(saved.rows[0].gross).toBe('960');
      expect(saved.officeMarkedCells ?? []).toEqual([]);
      await port.pollNow();
      expect(lastTab(events, '5678').officeMarkedCells ?? []).toEqual([]);
      off();
    });
  });

  it('購読: 一覧の読み直しで tabs・内場の入力中の行・内場の初回印刷で printed', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const saved = await port.saveRow(await port.createWork('1234'), row());
    backend.officeHolds(saved.workId!, saved.rows[0].lineId!);
    await port.pollNow();
    const tabsEvent = events.filter((e): e is Extract<FieldPortEvent, { kind: 'tabs' }> => e.kind === 'tabs').at(-1)!;
    expect(tabsEvent.tabs[0].officeBusyRowKeys).toEqual([saved.rows[0].key]);
    backend.printWork(saved.workId!, 100512);
    await port.pollNow();
    expect(events).toContainEqual({ kind: 'printed', workId: saved.workId, vehicleNo: '1234', slipNo: 100512 });
    expect((events.at(-1) as { tabs: FieldTab[] }).tabs).toEqual([]);
    off();
  });

  it('事務所が終わらせた（印刷の記録が無い final）→ タブは消えるが「印刷済み」の通知は出さない', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const tab = await port.createWork('77');
    await port.pollNow();
    backend.finishWork(tab.workId!);
    await port.pollNow();
    expect(events.some((e) => e.kind === 'printed')).toBe(false);
    expect((events.at(-1) as { tabs: FieldTab[] }).tabs).toEqual([]);
    off();
  });

  it('外場メモは後端へ（field-launch/1）・読み直しても後端の値', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('5');
    const r = await port.saveRemark(tab, '奥にもう少し');
    expect(r.remark).toBe('奥にもう少し');
    const sent = backend.requests.filter((q) => q.path === 'shared-work/remark');
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ wireVersion: 'field-launch/1', deviceKey: backend.receipt.deviceKey, workId: tab.workId, text: '奥にもう少し' });
    expect(backend.remarks.get(tab.workId!)).toMatchObject({ text: '奥にもう少し', version: 1 });
    // 別の端末が書き換えた → 一覧の読み直しで後端の値になる
    backend.remarks.set(tab.workId!, { text: '鉄は右へ', version: 2, updatedAtMs: NOW });
    expect((await port.openTabs())[0].remark).toBe('鉄は右へ');
  });

  // 大王 10-22「标签越来越多」: 新しい外場画面（メモリの端末）でも、未送信の来場は外場で削除できる（草稿 A）
  const discardWrites = (backend: ReturnType<typeof createFakeFieldBackend>) =>
    backend.requests.filter((q) => q.path === 'shared-work/business-write' && q.body.command.type === 'discardWork');

  it('🔴 未送信の来場はメモリの端末でも削除できる（品目を入れた後でも）・一覧から消える・後端へは discardWork を 1 回', async () => {
    const { port, backend } = await setup();
    const keep = await port.createWork('12');
    const tab = await port.saveRow(await port.createWork('34'), row());
    await port.discard(tab);
    expect(discardWrites(backend)).toHaveLength(1);
    expect(discardWrites(backend)[0].body.command).toMatchObject({ workId: tab.workId, type: 'discardWork' });
    expect(backend.works.get(tab.workId!).kernel.result.state.lifecycle).toBe('final');
    expect((await port.openTabs()).map((t) => t.workId)).toEqual([keep.workId]);
  });

  it('🔴 内場へ送信した来場・内場が伝票タブを作った来場も、伝票になっていなければ削除できる（大王 10-23・DT3 に残り続けた）', async () => {
    const { port, backend } = await setup();
    const sent = await port.send(await port.saveRow(await port.createWork('56'), row()));
    await port.discard(sent);
    const tabbed = await port.createWork('78');
    backend.registerPcTab(tabbed.workId!);
    await port.discard(tabbed);
    expect(discardWrites(backend)).toHaveLength(2);
    expect(backend.works.get(sent.workId!).kernel.result.state.lifecycle).toBe('final');
    expect(backend.works.get(tabbed.workId!).kernel.result.state.lifecycle).toBe('final');
    expect(await port.openTabs()).toEqual([]);
  });

  it('🔴 削除の返事が届かない → 「分からない」で止める・押し直しは同じ要求の結果を問い合わせるだけ（二度送らない）', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('90');
    backend.loseNext('write');
    await expectPortError(port.discard(tab), 'FIELD_DISCARD_UNKNOWN', true);
    await port.discard(tab);
    expect(discardWrites(backend)).toHaveLength(1);
    expect(backend.requests.some((q) => q.path === 'shared-work/business-query')).toBe(true);
    expect(await port.openTabs()).toEqual([]);
  });

  it('🔴 削除は後端で通ったが直後の読み直しが届かなかった → 押し直しは同じ要求の結果を確かめるだけで片付く（二度送らない）', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('91');
    backend.loseSnapshotAfterNextDiscard();
    await expectPortError(port.discard(tab), /FIELD_/);
    await port.discard(tab);
    expect(discardWrites(backend)).toHaveLength(1);
    expect(await port.openTabs()).toEqual([]);
    expect((await port.createWork('92')).workId).toBeTruthy();
  });

  it('🔴 結果の分からない削除は確認框を閉じても残らない: 一覧から消えた後でも読み直しの度に同じ要求を確かめ、次の来場を作れる', async () => {
    const { port, backend } = await setup();
    const off = port.subscribe(() => undefined, () => undefined);
    const tab = await port.createWork('93');
    backend.loseNext('write');
    await expectPortError(port.discard(tab), 'FIELD_DISCARD_UNKNOWN', true);
    expect(await port.openTabs()).toEqual([]); // 後端では削除済み・一覧から消えて確認框を開き直せない
    await port.pollNow();
    expect(backend.requests.some((q) => q.path === 'shared-work/business-query')).toBe(true);
    expect((await port.createWork('94')).workId).toBeTruthy();
    expect(discardWrites(backend)).toHaveLength(1);
    off();
  });

  it('🔴 外場メモは打った順に 1 本ずつ送る: 遅い網で古いメモが後から着いて新しいメモを潰さない・待つ間の古いメモは送らない', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    let release: (() => void) | null = null;
    let holdNext = false;
    const fetchImpl: typeof backend.fetchImpl = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (holdNext && url.endsWith('shared-work/remark')) {
        holdNext = false;
        await new Promise<void>((r) => { release = r; });
      }
      return backend.fetchImpl(input, init);
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const tab = await rt.port.createWork('8');
    holdNext = true;
    const a = rt.port.saveRemark(tab, 'A');          // 網で止まる
    await vi.waitFor(() => expect(release).not.toBeNull());
    const b = rt.port.saveRemark(tab, 'B');          // A の後ろで待ち、順番が来る前に C が来る
    const c = rt.port.saveRemark(tab, 'C');
    release!();
    await Promise.all([a, b, c]);
    const sent = backend.requests.filter((q) => q.path === 'shared-work/remark').map((q) => (q.body as { text: string }).text);
    expect(sent).toEqual(['A', 'C']);
    expect(backend.remarks.get(tab.workId!)).toMatchObject({ text: 'C' });
    expect((await rt.port.openTabs())[0].remark).toBe('C');
  });

  it('外場メモが届かない（作業が閉じた）→ 失敗を返し、打った字はこの端末に残す', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('6');
    backend.finishWork(tab.workId!);
    await expectPortError(port.saveRemark(tab, '残して'), 'WORK_NOT_EDITABLE', false);
    expect(backend.remarks.has(tab.workId!)).toBe(false);
  });

  it('🔴 外場メモが届かなかったら読み直しのタブに「届いていない」の印が付き、送り直して届けば消える', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    let failNext = false;
    const fetchImpl: typeof backend.fetchImpl = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (failNext && url.endsWith('shared-work/remark')) { failNext = false; throw new TypeError('network'); }
      return backend.fetchImpl(input, init);
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const tab = await rt.port.createWork('8');
    expect(tab.remarkUnsent).toBeFalsy();
    failNext = true;
    await expect(rt.port.saveRemark(tab, 'B')).rejects.toBeInstanceOf(FieldPortError);
    const [reread] = await rt.port.openTabs();
    expect(reread.remark).toBe('B');
    expect(reread.remarkUnsent).toBe(true);
    expect(backend.remarks.has(tab.workId!)).toBe(false);
    const sent = await rt.port.saveRemark(reread, 'B');
    expect(sent.remarkUnsent).toBeFalsy();
    expect(backend.remarks.get(tab.workId!)).toMatchObject({ text: 'B' });
    const [after] = await rt.port.openTabs();
    expect(after.remark).toBe('B');
    expect(after.remarkUnsent).toBeFalsy();
  });

  it('内場が「外場へ戻す」→ タブは「内場から戻り」・チンは同じ戻しで 1 回 → 送り直すと送信済みへ', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const sent = await port.send(await port.saveRow(await port.createWork('1234'), row()));
    await port.pollNow();
    backend.returnWork(sent.workId!);
    await port.pollNow();
    const returnedTab = (await port.openTabs())[0];
    expect(returnedTab.status).toBe('back');
    expect(events.filter((e) => e.kind === 'returned')).toEqual([{ kind: 'returned', workId: sent.workId }]);
    // tabs の後にチン（タブが橙になってから鳴る）
    const at = events.findIndex((e) => e.kind === 'returned');
    expect(events[at - 1]).toMatchObject({ kind: 'tabs', tabs: [expect.objectContaining({ status: 'back' })] });
    await port.pollNow();
    expect(events.filter((e) => e.kind === 'returned')).toHaveLength(1);
    const fixed = await port.saveRow(returnedTab, { ...returnedTab.rows[0], gross: '118' });
    expect(fixed.status).toBe('back');
    const again = await port.send(fixed);
    expect(again.status).toBe('sent');
    await port.pollNow();
    expect((await port.openTabs())[0].status).toBe('sent');
    // もう一度戻された（新しい戻し）→ もう一度チン
    backend.returnWork(sent.workId!);
    await port.pollNow();
    expect(events.filter((e) => e.kind === 'returned')).toHaveLength(2);
    off();
  });

  it('内場が「戻すを取り消す」→ 送信済みへ戻る（チンは鳴らさない）', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const sent = await port.send(await port.saveRow(await port.createWork('88'), row()));
    backend.returnWork(sent.workId!);
    backend.cancelReturn(sent.workId!);
    await port.pollNow();
    expect((await port.openTabs())[0].status).toBe('sent');
    expect(events.some((e) => e.kind === 'returned')).toBe(false);
    off();
  });

  it('戻したまま内場が印刷 → 印刷済みで消える（戻しは印刷で閉じる）', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const sent = await port.send(await port.saveRow(await port.createWork('99'), row()));
    backend.returnWork(sent.workId!);
    await port.pollNow();
    backend.printWork(sent.workId!, 100600);
    await port.pollNow();
    // 戻したまま刷った＝内場の強制印刷（D 草稿 v2 f）: 外場は直さずに済んだ。直した箇所は無い
    expect(events).toContainEqual({ kind: 'printed', workId: sent.workId, vehicleNo: '99', forced: true, unsent: 0, printedAt: expect.any(Number), slipNo: 100600 });
    off();
  });

  it('強制印刷の知らせの時刻は伝票に刷った時刻（紙・PC の帯と同じ）—— 届いた時刻ではない。旧い後端（刷った時刻なし）は届いた時刻（総司令 P3 10-19）', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const a = await port.send(await port.saveRow(await port.createWork('41'), row()));
    const b = await port.send(await port.saveRow(await port.createWork('42'), row()));
    backend.returnWork(a.workId!); backend.returnWork(b.workId!);
    await port.pollNow();
    const paperAt = Date.UTC(2026, 9, 19, 3, 42);   // 12:42 JST に刷った（届いたのは後）
    backend.printWork(a.workId!, 100610, 'now', paperAt);
    backend.printWork(b.workId!, 100611, 'now');
    await port.pollNow();
    const forced = events.filter((e) => e.kind === 'printed') as Array<{ workId: string; printedAt?: number }>;
    expect(forced.find((e) => e.workId === a.workId)?.printedAt).toBe(paperAt);
    const old = forced.find((e) => e.workId === b.workId)?.printedAt;
    expect(old).toEqual(expect.any(Number));
    expect(old).not.toBe(paperAt);
    off();
  });

  it('🔴 戻された後に外場で直した行を数え、強制印刷の知らせに「伝票に入っていない N か所」を載せる（同じ行は 1 回・送り直したら数えない）', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const sent = await port.send(await port.saveRow(await port.saveRow(await port.createWork('77'), row()), row({ key: 'tmp-2', gross: '50' })));
    backend.returnWork(sent.workId!);
    await port.pollNow();
    let tab = (await port.openTabs())[0];
    expect(tab.status).toBe('back');
    tab = await port.saveRow(tab, { ...tab.rows[0], gross: '118' });
    tab = await port.saveRow(tab, { ...tab.rows[0], gross: '119' });   // 同じ行をもう一度
    tab = await port.saveRow(tab, { ...tab.rows[1], gross: '51' });
    backend.printWork(sent.workId!, 100601);
    await port.pollNow();
    expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId: sent.workId, forced: true, unsent: 2 }));
    off();
  });

  describe('🔴 PC へ届いて伝票に入った直しは数えない（V164 printedSeen・T 実測 10-19 A）', () => {
    async function backThenEdit(vehicleNo: string) {
      const { port, backend } = await setup();
      const events: FieldPortEvent[] = [];
      const off = port.subscribe((e) => events.push(e), () => undefined);
      const sent = await port.send(await port.saveRow(await port.saveRow(await port.createWork(vehicleNo), row()), row({ key: 'tmp-2', gross: '50' })));
      backend.returnWork(sent.workId!);
      await port.pollNow();
      const tab = (await port.openTabs())[0];
      expect(tab.status).toBe('back');
      return { port, backend, events, off, workId: sent.workId!, tab };
    }

    it('PC が全部取り込んでから刷った → 0 か所', async () => {
      const { port, backend, events, off, workId, tab } = await backThenEdit('71');
      const t1 = await port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      await port.saveRow(t1, { ...t1.rows[1], gross: '51' });
      backend.printWork(workId, 100620, 'now');
      await port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId, forced: true, unsent: 0 }));
      off();
    });

    it('PC が 1 か所目まで取り込んだところで刷った → 後の 1 か所だけ', async () => {
      const { port, backend, events, off, workId, tab } = await backThenEdit('72');
      const t1 = await port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      const seen = backend.cursorOf(workId);
      await port.saveRow(t1, { ...t1.rows[1], gross: '51' });
      backend.printWork(workId, 100621, seen);
      await port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId, forced: true, unsent: 1 }));
      off();
    });

    it('🔴 境目: PC が seq=N で止まり、外場の直しが N+1 → 1 か所（同じ位置なら 0・A #980 変異 seq+1）', async () => {
      const { port, backend, events, off, workId, tab } = await backThenEdit('76');
      await port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      const at = backend.cursorOf(workId);   // 直しが付いた位置（N+1）
      backend.printWork(workId, 100625, { epoch: at.epoch, seq: at.seq - 1 });   // PC はそのひとつ手前 N まで
      await port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId, forced: true, unsent: 1 }));
      off();
    });

    it('取り込んだ後に同じ行をもう一度直した → その行は入っていない（最後の直しで比べる）', async () => {
      const { port, backend, events, off, workId, tab } = await backThenEdit('73');
      const t1 = await port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      const seen = backend.cursorOf(workId);
      await port.saveRow(t1, { ...t1.rows[0], gross: '119' });
      backend.printWork(workId, 100622, seen);
      await port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId, forced: true, unsent: 1 }));
      off();
    });

    it('PC が位置を送らなかった（旧い PC）→ 戻された後の直しを全部数える', async () => {
      const { port, backend, events, off, workId, tab } = await backThenEdit('74');
      const t1 = await port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      await port.saveRow(t1, { ...t1.rows[1], gross: '51' });
      backend.printWork(workId, 100623, null);
      await port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId, forced: true, unsent: 2 }));
      off();
    });

    it('外場で消した行も位置で比べる（取り込み済みなら数えない）', async () => {
      const { port, backend, events, off, workId, tab } = await backThenEdit('75');
      await port.removeRow(tab, tab.rows[1]);
      backend.printWork(workId, 100624, 'now');
      await port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId, forced: true, unsent: 0 }));
      off();
    });
  });

  describe('🔴 強制印刷の知らせを落とさない（#960 Codex P1）', () => {
    /** 付帯事実の口だけを落とせる網（ほかは偽の後端へ） */
    async function setupWith(memory?: FieldPortMemory, backend = createFakeFieldBackend({ now: () => NOW })) {
      const net = { extrasDown: false, extrasEmpty: false };
      const fetchImpl = ((url: RequestInfo | URL, init?: RequestInit) => {
        const isExtras = String(url).includes('shared-work/extras');
        if (isExtras && net.extrasDown) return Promise.resolve(new Response('{}', { status: 503 }));
        if (isExtras && net.extrasEmpty) {   // この班次の来場ではない（後端が事実を返さない）
          return backend.fetchImpl(url, init).then(async (r) => {
            const body = await r.json() as { result?: object };
            return new Response(JSON.stringify({ ...body, result: { ...body.result, items: [] } }), { status: r.status, headers: { 'content-type': 'application/json' } });
          });
        }
        return backend.fetchImpl(url, init);
      }) as typeof fetch;
      const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW, ...(memory ? { memory } : {}) });
      await rt.pair(backend.pairingCode);
      return { backend, rt, port: rt.port, net };
    }
    const flush = () => new Promise((r) => setTimeout(r, 0));

    it('消えた回に付帯事実が読めなければ「印刷済み」と決めない → 読めた回に強制印刷として知らせる', async () => {
      const { port, backend, net } = await setupWith();
      const events: FieldPortEvent[] = [];
      const off = port.subscribe((e) => events.push(e), () => undefined);
      const sent = await port.send(await port.saveRow(await port.createWork('55'), row()));
      backend.returnWork(sent.workId!);
      await port.pollNow();
      backend.printWork(sent.workId!, 100610);
      net.extrasDown = true;
      await port.pollNow();
      expect(events.filter((e) => e.kind === 'printed')).toEqual([]);
      net.extrasDown = false;
      await port.pollNow();
      expect(events.filter((e) => e.kind === 'printed')).toEqual([{ kind: 'printed', workId: sent.workId, vehicleNo: '55', forced: true, unsent: 0, printedAt: expect.any(Number), slipNo: 100610 }]);
      off();
    });

    it('付帯事実が読めないまま 5 回続いたら従来の推し量り（普通の印刷済み）で閉じる', async () => {
      const { port, backend, net } = await setupWith();
      const events: FieldPortEvent[] = [];
      const off = port.subscribe((e) => events.push(e), () => undefined);
      const sent = await port.send(await port.saveRow(await port.createWork('54'), row()));
      backend.printWork(sent.workId!, 100611);
      net.extrasDown = true;
      for (let i = 0; i < 5; i += 1) await port.pollNow();
      expect(events.some((e) => e.kind === 'printed')).toBe(false);
      await port.pollNow();
      expect(events.filter((e) => e.kind === 'printed')).toEqual([{ kind: 'printed', workId: sent.workId, vehicleNo: '54', slipNo: null }]);
      off();
    });

    it('🔴 画面を作り直しても（再読み込み）、その間に強制印刷された来場を拾い、直した数も言う', async () => {
      const memory = memoryFieldPortMemory();
      const first = await setupWith(memory);
      const off1 = first.port.subscribe(() => undefined, () => undefined);
      const sent = await first.port.send(await first.port.saveRow(await first.port.saveRow(await first.port.createWork('53'), row()), row({ key: 'tmp-2', gross: '50' })));
      first.backend.returnWork(sent.workId!);
      await first.port.pollNow();
      let tab = (await first.port.openTabs())[0];
      tab = await first.port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      await first.port.saveRow(tab, { ...tab.rows[1], gross: '51' });
      await first.port.pollNow();   // 直した数を覚える
      off1();
      first.rt.dispose();
      first.backend.printWork(sent.workId!, 100612);   // 外場の画面が無い間に内場が強制印刷

      const again = await setupWith(memory, first.backend);
      const events: FieldPortEvent[] = [];
      const off2 = again.port.subscribe((e) => events.push(e), () => undefined);
      await again.port.pollNow();
      expect(events).toContainEqual({ kind: 'printed', workId: sent.workId, vehicleNo: '53', forced: true, unsent: 2, printedAt: expect.any(Number), slipNo: 100612 });
      off2();
    });

    it('🔴 画面を作り直しても、直した所ごとの位置を覚えていて、PC が取り込んだ分は数えない（V164）', async () => {
      const memory = memoryFieldPortMemory();
      const first = await setupWith(memory);
      const off1 = first.port.subscribe(() => undefined, () => undefined);
      const sent = await first.port.send(await first.port.saveRow(await first.port.saveRow(await first.port.createWork('63'), row()), row({ key: 'tmp-2', gross: '50' })));
      first.backend.returnWork(sent.workId!);
      await first.port.pollNow();
      let tab = (await first.port.openTabs())[0];
      tab = await first.port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      const seen = first.backend.cursorOf(sent.workId!);   // PC はここまで取り込んだ
      await first.port.saveRow(tab, { ...tab.rows[1], gross: '51' });
      await first.port.pollNow();
      expect(memory.state.tracked.find((t) => t.workId === sent.workId)?.edits).toBeDefined();
      off1();
      first.rt.dispose();

      // 作り直した画面がまず同じ戻しを読み直す（同じ戻しなら直した所は消さない）→ その後に内場が強制印刷
      const again = await setupWith(memory, first.backend);
      const events: FieldPortEvent[] = [];
      const off2 = again.port.subscribe((e) => events.push(e), () => undefined);
      await again.port.pollNow();
      again.backend.printWork(sent.workId!, 100613, seen);
      await again.port.pollNow();
      expect(events).toContainEqual({ kind: 'printed', workId: sent.workId, vehicleNo: '63', forced: true, unsent: 1, printedAt: expect.any(Number), slipNo: 100613 });
      off2();
    });

    it('位置が取れなかった直しは「入っていない」側で数える（PC が全部取り込んでいても）', async () => {
      const memory = memoryFieldPortMemory();
      const first = await setupWith(memory);
      const off1 = first.port.subscribe(() => undefined, () => undefined);
      const sent = await first.port.send(await first.port.saveRow(await first.port.saveRow(await first.port.createWork('65'), row()), row({ key: 'tmp-2', gross: '50' })));
      first.backend.returnWork(sent.workId!);
      await first.port.pollNow();
      let tab = (await first.port.openTabs())[0];
      tab = await first.port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      await first.port.saveRow(tab, { ...tab.rows[1], gross: '51' });
      await first.port.pollNow();
      off1();
      first.rt.dispose();
      // 1 か所目は位置が取れなかったことにする（覚え書きの値を null に）
      const kept = memory.state.tracked.find((t) => t.workId === sent.workId)!;
      const [firstKey] = Object.keys(kept.edits!);
      memory.save({ ...memory.state, tracked: memory.state.tracked.map((t) => t.workId === sent.workId ? { ...t, edits: { ...t.edits, [firstKey]: null } } : t) });

      const again = await setupWith(memory, first.backend);
      const events: FieldPortEvent[] = [];
      const off2 = again.port.subscribe((e) => events.push(e), () => undefined);
      await again.port.pollNow();
      again.backend.printWork(sent.workId!, 100615, 'now');
      await again.port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId: sent.workId, forced: true, unsent: 1 }));
      off2();
    });

    /** 戻された後に 2 か所直して画面を閉じ、覚え書きを位置の無い旧い形（unsent だけ）にする */
    async function legacyMemoryAfterTwoEdits(vehicleNo: string) {
      const memory = memoryFieldPortMemory();
      const first = await setupWith(memory);
      const off1 = first.port.subscribe(() => undefined, () => undefined);
      const sent = await first.port.send(await first.port.saveRow(await first.port.saveRow(await first.port.createWork(vehicleNo), row()), row({ key: 'tmp-2', gross: '50' })));
      first.backend.returnWork(sent.workId!);
      await first.port.pollNow();
      let tab = (await first.port.openTabs())[0];
      tab = await first.port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      await first.port.saveRow(tab, { ...tab.rows[1], gross: '51' });
      await first.port.pollNow();
      off1();
      first.rt.dispose();
      memory.save({ ...memory.state, tracked: memory.state.tracked.map((t) => t.workId === sent.workId ? { workId: t.workId, vehicleNo: t.vehicleNo, unsent: 2, at: t.at } : t) });
      return { memory, backend: first.backend, workId: sent.workId! };
    }

    it('🔴 旧い覚え書き（数だけ）の直しは、新しく直しても消えない —— 戻しが閉じるまで一緒に数える（Codex P2 #980）', async () => {
      const { memory, backend, workId } = await legacyMemoryAfterTwoEdits('66');
      const again = await setupWith(memory, backend);
      const events: FieldPortEvent[] = [];
      const off2 = again.port.subscribe((e) => events.push(e), () => undefined);
      await again.port.pollNow();
      const tab = (await again.port.openTabs())[0];
      await again.port.saveRow(tab, { ...tab.rows[0], gross: '119' });   // 新しい直し（位置つき）
      await again.port.pollNow();
      backend.printWork(workId, 100616, null);   // 旧い PC（位置なし）→ 全部
      await again.port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId, forced: true, unsent: 3 }));
      off2();
    });

    it('🔴 旧い覚え書きの数は、新しく直した後に画面をもう一度作り直しても残る（PC が新しい直しまで取り込んでいても旧い分は数える）', async () => {
      const { memory, backend, workId } = await legacyMemoryAfterTwoEdits('67');
      const second = await setupWith(memory, backend);
      const off2 = second.port.subscribe(() => undefined, () => undefined);
      await second.port.pollNow();
      const tab = (await second.port.openTabs())[0];
      await second.port.saveRow(tab, { ...tab.rows[0], gross: '119' });
      await second.port.pollNow();
      off2();
      second.rt.dispose();

      const third = await setupWith(memory, backend);
      const events: FieldPortEvent[] = [];
      const off3 = third.port.subscribe((e) => events.push(e), () => undefined);
      await third.port.pollNow();
      backend.printWork(workId, 100617, 'now');   // PC は新しい直しまで取り込んだ —— 位置の無い旧い 2 か所は比べられないので数える
      await third.port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId, forced: true, unsent: 2 }));
      off3();
    });

    it('旧い覚え書きの数も、別の戻しが開いたら数えない（前の戻しの直し）', async () => {
      const { memory, backend, workId } = await legacyMemoryAfterTwoEdits('68');
      const second = await setupWith(memory, backend);
      const off2 = second.port.subscribe(() => undefined, () => undefined);
      await second.port.pollNow();
      const tab = (await second.port.openTabs())[0];
      await second.port.saveRow(tab, { ...tab.rows[0], gross: '119' });   // 覚え書きに戻しの id が付く（旧い 2 か所＋新しい 1 か所）
      await second.port.pollNow();
      off2();
      second.rt.dispose();
      backend.cancelReturn(workId);
      backend.returnWork(workId);   // 画面の無い間に取り消して、もう一度戻した（別の戻し）

      const third = await setupWith(memory, backend);
      const events: FieldPortEvent[] = [];
      const off3 = third.port.subscribe((e) => events.push(e), () => undefined);
      await third.port.pollNow();
      backend.printWork(workId, 100618, null);
      await third.port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId, forced: true, unsent: 0 }));
      off3();
    });

    it('作り直した画面で別の戻しが開いていたら、前の戻しで直した所は数えない', async () => {
      const memory = memoryFieldPortMemory();
      const first = await setupWith(memory);
      const off1 = first.port.subscribe(() => undefined, () => undefined);
      const sent = await first.port.send(await first.port.saveRow(await first.port.createWork('64'), row()));
      first.backend.returnWork(sent.workId!);
      await first.port.pollNow();
      const tab = (await first.port.openTabs())[0];
      await first.port.saveRow(tab, { ...tab.rows[0], gross: '118' });
      await first.port.pollNow();
      off1();
      first.rt.dispose();
      first.backend.cancelReturn(sent.workId!);
      first.backend.returnWork(sent.workId!);   // 画面の無い間に取り消して、もう一度戻した（別の戻し）

      const again = await setupWith(memory, first.backend);
      const events: FieldPortEvent[] = [];
      const off2 = again.port.subscribe((e) => events.push(e), () => undefined);
      await again.port.pollNow();
      again.backend.printWork(sent.workId!, 100614, null);
      await again.port.pollNow();
      expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId: sent.workId, forced: true, unsent: 0 }));
      off2();
    });

    it('🔴「わかった」を押すまで、作り直した画面にも同じ知らせを出す（押したら出さない）', async () => {
      const memory = memoryFieldPortMemory();
      const first = await setupWith(memory);
      const off1 = first.port.subscribe(() => undefined, () => undefined);
      const sent = await first.port.send(await first.port.saveRow(await first.port.createWork('52'), row()));
      first.backend.returnWork(sent.workId!);
      await first.port.pollNow();
      first.backend.printWork(sent.workId!, 100613);
      await first.port.pollNow();
      off1();

      const second = await setupWith(memory, first.backend);
      const seen: FieldPortEvent[] = [];
      const off2 = second.port.subscribe((e) => seen.push(e), () => undefined);
      await flush();
      expect(seen).toContainEqual(expect.objectContaining({ kind: 'printed', workId: sent.workId, vehicleNo: '52', forced: true, slipNo: 100613 })); // 作り直した画面の小札も「№N 印刷済み」
      second.port.ackForced!(sent.workId!);
      off2();

      const third = await setupWith(memory, first.backend);
      const later: FieldPortEvent[] = [];
      const off3 = third.port.subscribe((e) => later.push(e), () => undefined);
      await flush();
      await third.port.pollNow();
      expect(later.some((e) => e.kind === 'printed')).toBe(false);
      off3();
    });

    it('前の画面から引き継いだだけの来場は、事実が無ければ黙って捨てる（別の班次の来場を「印刷済み」と言わない）', async () => {
      const memory = memoryFieldPortMemory();
      const first = await setupWith(memory);
      const off1 = first.port.subscribe(() => undefined, () => undefined);
      const sent = await first.port.send(await first.port.saveRow(await first.port.createWork('51'), row()));
      await first.port.pollNow();
      off1();
      first.backend.printWork(sent.workId!, 100614);   // 作業そのものは final で読める

      const again = await setupWith(memory, first.backend);
      again.net.extrasEmpty = true;                    // でも付帯事実はこの班次の分として返ってこない
      const events: FieldPortEvent[] = [];
      const off2 = again.port.subscribe((e) => events.push(e), () => undefined);
      await again.port.pollNow();
      expect(events.some((e) => e.kind === 'printed')).toBe(false);
      expect(memory.state.tracked.map((t) => t.workId)).not.toContain(sent.workId);
      off2();
    });
  });

  it('🔴 戻した札を内場が「この来場を終わらせる」で閉じたら deleted（office）で知らせる（大王 10-24 問答卡）', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const a = await port.send(await port.saveRow(await port.createWork('125'), row()));
    await port.pollNow();
    backend.finishWork(a.workId!, { by: '佐藤', kind: 'OFFICE' });
    await port.pollNow();
    expect(events.filter((e) => e.kind === 'deleted')).toEqual([{ kind: 'deleted', workId: a.workId, vehicleNo: '125', office: true }]);
    off();
  });

  it('🔴 内場の管理者が消した来場は deleted で知らせる・外場が自分で消した来場と内場の終了（消した記録なし）は黙る（D 草稿 v5）', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const a = await port.send(await port.saveRow(await port.createWork('88'), row()));
    const b = await port.saveRow(await port.createWork('89'), row());
    await port.pollNow();
    backend.finishWork(a.workId!, { by: '鈴木' });
    backend.finishWork(b.workId!);
    await port.pollNow();
    expect(events.filter((e) => e.kind === 'deleted')).toEqual([{ kind: 'deleted', workId: a.workId, vehicleNo: '88' }]);
    expect(events.some((e) => e.kind === 'printed')).toBe(false);
    off();
  });

  it('タブは送信時刻と「内場で開いた」を持つ（20 分の札・削除の ⚠）', async () => {
    const { port, backend } = await setup();
    const sent = await port.send(await port.saveRow(await port.createWork('70'), row()));
    backend.registerPcTab(sent.workId!);
    const tabs = await port.recheck();
    expect(tabs.find((t) => t.workId === sent.workId)).toMatchObject({ sentAtMs: expect.any(Number), pcOpened: true });
  });

  it('戻されていない普通の印刷は強制印刷と言わない（取り消された戻しも）', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const sent = await port.send(await port.saveRow(await port.createWork('66'), row()));
    backend.returnWork(sent.workId!);
    await port.pollNow();
    backend.cancelReturn(sent.workId!);
    await port.pollNow();
    backend.printWork(sent.workId!, 100602);
    await port.pollNow();
    expect(events).toContainEqual({ kind: 'printed', workId: sent.workId, vehicleNo: '66', slipNo: 100602 });
    off();
  });

  it('履歴は後端の日付ごと: 印刷済み・送信済み・入力中・事務所で終了も出る（新しい順）', async () => {
    const { port, backend } = await setup();
    const a = await port.send(await port.saveRow(await port.createWork('11'), row()));
    const b = await port.saveRow(await port.createWork('22'), row({ gross: '30.5' }));
    const c = await port.createWork('33');
    backend.printWork(a.workId!, 100700);
    backend.finishWork(c.workId!);
    const hist = await port.history('2026-10-18');
    expect(hist.map((h) => [h.vehicleNo, h.outcome])).toEqual(expect.arrayContaining([['11', 'printed'], ['22', 'weighing'], ['33', 'ended']]));
    // 時刻はその来場が最後にどうなったか（送っていない来場は作った時刻）・伝票番号と日付も渡す（D 草稿 v5）
    expect(hist.find((h) => h.vehicleNo === '22')).toMatchObject({ sentAt: expect.stringMatching(/^\d\d:\d\d$/), itemCount: 1, netTotal: 30.5, slipNo: null, dateJst: '2026-10-18' });
    expect(hist.find((h) => h.vehicleNo === '11')).toMatchObject({ sentAt: '10:23', slipNo: 100700, voided: false });
    expect(hist[0].vehicleNo).toBe('11'); // 送った時刻のあるものが新しい（作成時刻より後）
    expect(b.workId).toBeTruthy();
    const q = backend.requests.filter((r) => r.path === 'shared-work/history');
    expect(q.at(-1)!.body).toEqual({ wireVersion: 'field-launch/1', deviceKey: backend.receipt.deviceKey, date: '2026-10-18' });
  });

  it('🔴 履歴は後端の 1 回の上限を超えても next の札で続きを読み、その日の全部を出す（Codex 査読 P2）', async () => {
    const { port, backend } = await setup();
    for (const plate of ['11', '22', '33']) await port.createWork(plate);
    backend.historyPage.size = 1;
    const hist = await port.history('2026-10-18');
    expect(hist.map((h) => h.vehicleNo).sort()).toEqual(['11', '22', '33']);
    const q = backend.requests.filter((r) => r.path === 'shared-work/history').map((r) => r.body);
    expect(q).toHaveLength(3);
    expect(q[0]).not.toHaveProperty('after');
    expect(typeof q[1].after).toBe('string');
  });
});

describe('一覧の読み直しの回数（10-22 DT3 実測: 開いた来場 8 台を 3 秒ごとに全部読み、1 分に 187 回＋同数の事前確認）', () => {
  async function clocked() {
    let t = NOW;
    const backend = createFakeFieldBackend({ now: () => t });
    const inits: { path: string; init?: RequestInit }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      inits.push({ path: url.pathname, init });
      return backend.fetchImpl(input, init);
    }) as typeof fetch;
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => t });
    await rt.pair(backend.pairingCode);
    const snapshots = () => backend.requests.filter((r) => r.path === 'shared-work/business-snapshot-v2').length;
    return { backend, rt, port: rt.port, inits, snapshots, advance: (ms: number) => { t += ms; } };
  }

  it('版の変わらない来場は読み直さない・変わった来場だけ読む・15 秒を超えたら読み直す', async () => {
    const { port, snapshots, advance } = await clocked();
    const off = port.subscribe(() => undefined, () => undefined);
    // 行の無い来場 2 台（自分の書き込みの借りは 60 秒残り、その間は版が同じでも毎回読む＝次の試験）
    const a = await port.createWork('1234');
    await port.createWork('5678');
    await port.pollNow();
    let before = snapshots();
    await port.pollNow();
    expect(snapshots() - before).toBe(0);
    await port.amendPlate(a, { region: '姫路', plateClass: '400', kana: 'あ' }); // 版が進む（借りは取らない）
    before = snapshots();
    await port.pollNow();
    expect(snapshots() - before).toBe(1);
    advance(15_000);
    before = snapshots();
    await port.pollNow();
    expect(snapshots() - before).toBe(2);
    off();
  });

  it('内場が行を借りている来場は毎回読む（借りは時刻で切れて版が進まない）', async () => {
    const { port, backend, snapshots } = await clocked();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const saved = await port.saveRow(await port.createWork('1234'), row());
    backend.officeHolds(saved.workId!, saved.rows[0].lineId!);
    await port.pollNow();
    const before = snapshots();
    await port.pollNow();
    expect(snapshots() - before).toBe(1);
    const tabs = events.filter((e): e is Extract<FieldPortEvent, { kind: 'tabs' }> => e.kind === 'tabs').at(-1)!.tabs;
    expect(tabs[0].officeBusyRowKeys).toEqual([saved.rows[0].key]);
    off();
  });

  it('POST に cache: no-store を付けない（付けると Chromium が CORS の事前確認を毎回送る）', async () => {
    const { port, inits } = await clocked();
    const off = port.subscribe(() => undefined, () => undefined);
    await port.saveRow(await port.createWork('1234'), row());
    await port.pollNow();
    const posts = inits.filter((r) => r.init?.method === 'POST');
    expect(posts.length).toBeGreaterThan(3);
    expect(posts.filter((r) => r.init?.cache === 'no-store').map((r) => r.path)).toEqual([]);
    off();
  });
});

describe('🔴 後端へ届かずに結果が分からなくなった書き込み（2.2 DT3 10-25 問題 A: 送信で問い合わせ続けるだけで送り直さず、来場が送れない）', () => {
  /** 指定の命令の business-write を 1 回だけ 500 で落とす（後端へは届かない） */
  async function lostOnce(command: string) {
    const backend = createFakeFieldBackend({ now: () => NOW });
    let armed = true;
    const fetchImpl: typeof fetch = async (input, init) => {
      if (armed && String(input).includes('business-write') && typeof init?.body === 'string' && init.body.includes(`"${command}"`)) {
        armed = false;
        return new Response('', { status: 500 });
      }
      return backend.fetchImpl(input, init);
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    await rt.port.catalog();
    return { backend, rt, port: rt.port };
  }

  it('来場を作る要求が届かなかったら、問い合わせて後端が「分からない」と答えたら同じ要求を送り直す → 1 台だけできる', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    let armed = true;
    const fetchImpl: typeof fetch = async (input, init) => {
      if (armed && String(input).includes('shared-work/create')) { armed = false; return new Response('', { status: 500 }); }
      return backend.fetchImpl(input, init);
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    await expectPortError(rt.port.createWork('8606'), /FIELD_/);
    expect(backend.works.size).toBe(0); // 前提: 後端は受け取っていない
    const tabs = await rt.port.recheck();
    expect(tabs.map((t) => t.vehicleNo)).toEqual(['8606']);
    expect(backend.works.size).toBe(1);
  });

  it('completeReading が届かなかった行は、問い合わせて後端が「分からない」と答えたら同じ要求を送り直す（二重に計上しない）→ 送信できる', async () => {
    const { backend, port } = await lostOnce('completeReading');
    const tab = await port.createWork('8606');
    await expectPortError(port.saveRow(tab, row({ key: 'a' })), /FIELD_/);
    expect(backend.writes('completeReading')).toHaveLength(0); // 前提: 後端は受け取っていない（画面も後端も 0 行のまま 5 分以上問い合わせ続けた）
    const t = (await port.recheck()).find((x) => x.vehicleNo === '8606')!;
    expect(t.rows.map((r) => r.gross)).toEqual(['120']);
    expect(backend.writes('appendReading')).toHaveLength(1);
    expect(backend.writes('completeReading')).toHaveLength(1);
    expect((await port.send(t)).status).toBe('sent');
  });

  it('appendReading が届かなかった行は規約が同じ要求を送り直して入る（1 本だけ）', async () => {
    const { backend, port } = await lostOnce('appendReading');
    const t = await port.saveRow(await port.createWork('8606'), row({ key: 'a' }));
    expect(t.rows.map((r) => r.gross)).toEqual(['120']);
    expect(backend.writes('appendReading')).toHaveLength(1);
  });

  async function typedWhileOffline() {
    const backend = createFakeFieldBackend({ now: () => NOW });
    let offline = false;
    const fetchImpl: typeof fetch = async (input, init) => {
      if (offline) throw new TypeError('Failed to fetch');
      return backend.fetchImpl(input, init);
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const port = rt.port;
    await port.catalog();
    const tab = await port.saveRow(await port.createWork('8606'), row({ key: 'a' }));
    offline = true;
    const b = row({ key: 'b', productId: '102', productName: '鉄くず', gross: '5.5', tare: '0' });
    await expectPortError(port.saveRow(tab, b), /FIELD_/);
    const attempt = port.attemptOf(tab, b); // 画面が行に覚える「試した読取」（#1107）
    expect(attempt).not.toBeNull();
    offline = false;
    return { backend, port, tab, b, attempt, setOffline: (o: boolean) => { offline = o; } };
  }

  it('片付けられない（まだ切れている）間の書き直しは BUSY で待つ。分からない読取に続きを書かない', async () => {
    const { backend, port, tab, b, attempt, setOffline } = await typedWhileOffline();
    setOffline(true);
    const writes = () => backend.requests.filter((r) => r.path.includes('business-write')).length;
    const before = writes();
    await expectPortError(port.saveRow(tab, { ...b, attempt }), 'FIELD_READING_BUSY', true);
    expect(writes()).toBe(before);
  });

  it('🔴 切れている間に打った 2 行目は、つながってから書き直すと後端へ 1 本だけ入る（2.2 DT3 10-25 問題 B: 画面は「2 件入力済」・後端は 1 本）', async () => {
    const { backend, port, b, attempt } = await typedWhileOffline();
    // つながったら：結果の分からない書き込みを片付け（pollNow → recheck）、画面に残った行を書き直す（#1107）
    const after = (await port.recheck()).find((x) => x.vehicleNo === '8606')!;
    const saved = await port.saveRow(after, { ...b, attempt });
    expect(saved.rows.map((r) => r.gross).sort()).toEqual(['120', '5.5']);
    expect(backend.writes('appendReading')).toHaveLength(2);
    expect((await port.send(saved)).status).toBe('sent');
  });

  it('つながってすぐの書き直し（問い合わせより先）でも、その行の読取を片付けてから続きを書く → 2 行・送信できる', async () => {
    const { backend, port, tab, b, attempt } = await typedWhileOffline();
    const saved = await port.saveRow(tab, { ...b, attempt });
    expect(saved.rows.map((r) => r.gross).sort()).toEqual(['120', '5.5']);
    expect(backend.writes('completeReading')).toHaveLength(2);
    expect((await port.send(saved)).status).toBe('sent');
  });
});

describe('🔴 読取を作った直後の読み直しで止まった行（8606 2026-10-25: 2 行が画面にだけ残り伝票から抜けた）', () => {
  it('同じ行の「もう一度」はその読取を読み直して続きから書く（作り直さない・BUSY で止めない）→ 新しい来場も作れる', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    let appends = 0, broken = 0;
    // 2 本目の appendReading が通った直後の読み直しを 1 回だけ落とす（本番は陳旧な姿で止まった）
    const fetchImpl: typeof fetch = async (input, init) => {
      if (broken > 0 && String(input).includes('snapshot')) { broken -= 1; throw new TypeError('network'); }
      const res = await backend.fetchImpl(input, init);
      if (typeof init?.body === 'string' && init.body.includes('"appendReading"') && ++appends === 2) broken = 1;
      return res;
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const port = rt.port;
    await port.catalog();
    let tab = await port.createWork('8606');
    tab = await port.saveRow(tab, row({ key: 'a' }));
    await expectPortError(port.saveRow(tab, row({ key: 'b', gross: '5.5' })), /FIELD_/);

    tab = await port.saveRow(tab, row({ key: 'b', gross: '5.5' }));
    expect(tab.rows.map((r) => r.gross).sort()).toEqual(['120', '5.5']); // 偽後端は lineId（乱数）順に並べる
    expect(backend.writes('appendReading')).toHaveLength(2); // 止まった読取を使った（記録されない読取を増やさない）

    const next = await port.saveRow(await port.createWork('71'), row({ key: 'x' }));
    expect(next.rows).toHaveLength(1);
  });

  it('記録は後端に入ったが直後の読み直しで止まった行の「もう一度」は、その読取に結ぶ（二重に作らない・Codex #1101）', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    let broken = 0, armed = true;
    // completeReading が通った直後の読み直しを 1 回だけ落とす
    const fetchImpl: typeof fetch = async (input, init) => {
      if (broken > 0 && String(input).includes('snapshot')) { broken -= 1; throw new TypeError('network'); }
      const res = await backend.fetchImpl(input, init);
      if (armed && typeof init?.body === 'string' && init.body.includes('"completeReading"')) { armed = false; broken = 1; }
      return res;
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const port = rt.port;
    await port.catalog();
    let tab = await port.createWork('8606');
    await expectPortError(port.saveRow(tab, row({ key: 'a' })), /FIELD_/);

    tab = await port.saveRow(tab, row({ key: 'a' }));
    expect(tab.rows.map((r) => r.gross)).toEqual(['120']);
    expect(backend.writes('appendReading')).toHaveLength(1);
    // 直した値で「もう一度」は、その読取の修正になる（新しい行を作らない）
    tab = await port.saveRow(tab, row({ key: 'a', gross: '130' }));
    expect(tab.rows.map((r) => r.gross)).toEqual(['130']);
    expect(backend.writes('appendReading')).toHaveLength(1);
  });

  /** 1 本目の appendReading（または completeReading）の直後の読み直しを 1 回だけ落とす端末 */
  async function stuckAfter(command: 'appendReading' | 'completeReading') {
    const backend = createFakeFieldBackend({ now: () => NOW });
    let broken = 0, armed = true;
    const fetchImpl: typeof fetch = async (input, init) => {
      if (broken > 0 && String(input).includes('snapshot')) { broken -= 1; throw new TypeError('network'); }
      const res = await backend.fetchImpl(input, init);
      if (armed && typeof init?.body === 'string' && init.body.includes(`"${command}"`)) { armed = false; broken = 1; }
      return res;
    };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    await rt.port.catalog();
    const tab = await rt.port.createWork('8606');
    await expectPortError(rt.port.saveRow(tab, row({ key: 'a' })), /FIELD_/);
    return { backend, port: rt.port, tab };
  }

  it('記録後に止まった行を、値を直してから「もう一度」→ 直した重量が修正で入る（A #1101 ①）', async () => {
    const { backend, port, tab } = await stuckAfter('completeReading');
    const saved = await port.saveRow(tab, row({ key: 'a', gross: '135' }));
    expect(saved.rows.map((r) => r.gross)).toEqual(['135']);
    expect(backend.writes('appendReading')).toHaveLength(1);
  });

  it('止まった行の品目を替えてから「もう一度」→ その読取の品目を替えて続きから書く（BUSY で錠さない・A #1101 ②③）', async () => {
    const { backend, port, tab } = await stuckAfter('appendReading');
    const saved = await port.saveRow(tab, row({ key: 'a', productId: '102', productName: '鉄くず', gross: '860' }));
    expect(saved.rows).toHaveLength(1);
    expect(saved.rows[0]).toMatchObject({ productId: '102', gross: '860' });
    expect(backend.writes('appendReading')).toHaveLength(1);
    expect((await port.saveRow(await port.createWork('71'), row({ key: 'x' }))).rows).toHaveLength(1);
  });

  it('記録後に止まった行の品目を替えてから「もう一度」→ その読取の修正で品目が替わる（二重にしない）', async () => {
    const { backend, port, tab } = await stuckAfter('completeReading');
    const saved = await port.saveRow(tab, row({ key: 'a', productId: '102', productName: '鉄くず', gross: '860' }));
    expect(saved.rows).toHaveLength(1);
    expect(saved.rows[0]).toMatchObject({ productId: '102', gross: '860' });
    expect(backend.writes('appendReading')).toHaveLength(1);
  });

  it('止まった行をそのままに別の行を書く → 止まった読取は元の行のもの。どちらの行も入り、重ならない', async () => {
    const { backend, port, tab } = await stuckAfter('appendReading');
    let t = await port.saveRow(tab, row({ key: 'b', productId: '102', productName: '鉄くず', gross: '860' }));
    t = await port.saveRow(t, row({ key: 'a' }));
    expect(t.rows.map((r) => r.gross).sort()).toEqual(['120', '860']);
    expect(backend.writes('appendReading')).toHaveLength(2);
  });

  it('記録後に止まったまま別の行を書く → 止まった読取は元の行に結ばれ、元の行の「もう一度」は作り直さない', async () => {
    const { backend, port, tab } = await stuckAfter('completeReading');
    let t = await port.saveRow(tab, row({ key: 'b', productId: '102', productName: '鉄くず', gross: '860' }));
    t = await port.saveRow(t, row({ key: 'a' }));
    expect(t.rows.map((r) => r.gross).sort()).toEqual(['120', '860']);
    expect(backend.writes('appendReading')).toHaveLength(2);
    expect(backend.writes('correctReading')).toHaveLength(0); // 元の行の読取を別の行の値へ書き換えない
  });

  /** 止まった後に画面を作り直した（切れて・再読み込み）。端末に覚えた行は試した読取（attempt）だけを持って戻る */
  async function reopened(backend: ReturnType<typeof createFakeFieldBackend>) {
    const again = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await again.pair(backend.pairingCode);
    return { rt: again, port: again.port, tab: (await again.port.openTabs()).find((t) => t.vehicleNo === '8606')! };
  }

  it('🔴 記録まで後端に入ってから止まり、画面を作り直した → 覚えた読取に結び、作り直さない（二重に計上しない・A 10-25 ①）', async () => {
    const { backend, port, tab } = await stuckAfter('completeReading');
    const attempt = port.attemptOf(tab, row({ key: 'a' }));
    expect(attempt).toEqual(expect.any(String));
    const re = await reopened(backend);
    expect(re.tab.rows.map((r) => r.readingId)).toEqual([attempt]);
    const saved = await re.port.saveRow(re.tab, row({ key: 'draft:1', attempt }));
    expect(saved.rows.map((r) => r.gross)).toEqual(['120']);
    expect(backend.writes('appendReading')).toHaveLength(1);
    // 作り直した後に値を直していれば、その読取の修正で入る
    const fixed = await re.port.saveRow(saved, row({ key: 'draft:2', attempt, gross: '135' }));
    expect(fixed.rows.map((r) => r.gross)).toEqual(['135']);
    expect(backend.writes('appendReading')).toHaveLength(1);
  });

  it('記録の前に止まって画面を作り直した → 後端に記録が無いので新しく 1 本だけ作る', async () => {
    const { backend, port, tab } = await stuckAfter('appendReading');
    const attempt = port.attemptOf(tab, row({ key: 'a' }));
    expect(attempt).toEqual(expect.any(String));
    const re = await reopened(backend);
    expect(re.tab.rows).toHaveLength(0);
    const saved = await re.port.saveRow(re.tab, row({ key: 'draft:1', attempt }));
    expect(saved.rows.map((r) => r.gross)).toEqual(['120']);
    expect(saved.rows[0].readingId).not.toBe(attempt);
  });

  it.each(['FIELD_READING_UNAVAILABLE', 'FIELD_READING_BUSY'])('🔴 次の読取を作る前に断られた行（%s）は、前の行の読取を「試した読取」にしない（A #1107 後続）', async (code) => {
    const { backend, rt, port } = await setup();
    await port.catalog();
    const tab = await port.saveRow(await port.createWork('8606'), row({ key: 'a' }));
    const a = tab.rows[0].readingId!;
    // 規約は読取を作る前に同期で断る（端末の読取はまだ前の行 a のまま）
    vi.spyOn(rt.connection, 'startAdditionalReading').mockRejectedValueOnce(Object.assign(new Error(code), { code }));
    await expectPortError(port.saveRow(tab, row({ key: 'b', gross: '5.5' })), /FIELD_/);
    expect(rt.connection.getReadingController()?.getSnapshot().readingId).toBe(a); // 前提: 止まっている読取は a
    expect(port.attemptOf(tab, row({ key: 'b', gross: '5.5' }))).toBeNull(); // a を b の物と覚えると、画面は a の行を隠し、作り直した画面は b の値で a を直す
    const saved = await port.saveRow(tab, row({ key: 'b', gross: '5.5' }));
    expect(saved.rows.map((r) => r.gross).sort()).toEqual(['120', '5.5']);
    expect(backend.writes('correctReading')).toHaveLength(0);
  });

  it('前の行が画面を作り直す前に書いた行（この端末が作っていない読取）でも、断られた次の行の試しにしない', async () => {
    const { backend, port } = await setup();
    await port.catalog();
    await port.saveRow(await port.createWork('8606'), row({ key: 'a' }));
    const re = await reopened(backend);
    const fixedA = await re.port.saveRow(re.tab, { ...re.tab.rows[0], gross: '130' }); // 作り直した画面で a を直す → 端末の読取は a
    const a = fixedA.rows[0].readingId!;
    const rt2 = re.rt;
    expect(rt2.connection.getReadingController()?.getSnapshot().readingId).toBe(a);
    vi.spyOn(rt2.connection, 'startAdditionalReading').mockRejectedValueOnce(Object.assign(new Error('FIELD_READING_BUSY'), { code: 'FIELD_READING_BUSY' }));
    await expectPortError(re.port.saveRow(fixedA, row({ key: 'b', gross: '5.5' })), /FIELD_/);
    expect(re.port.attemptOf(fixedA, row({ key: 'b', gross: '5.5' }))).toBeNull();
  });

  it('止まった読取がこの端末に残っている間は、覚えた読取へ直接結ばず片付けに任せる（直すと錠のかかった読取を書いて断られる）', async () => {
    const { backend, port, tab } = await stuckAfter('completeReading');
    const attempt = port.attemptOf(tab, row({ key: 'a' }))!;
    // 覚えから戻った形（別の key・試した読取つき）の行を、止まったままの同じ端末から書く
    const saved = await port.saveRow(tab, row({ key: 'draft:1', attempt, gross: '135' }));
    expect(saved.rows.find((r) => r.readingId === attempt)?.gross).toBe('120'); // 止まった読取は元の行 a に結ばれ、値はそのまま
    expect(backend.writes('correctReading')).toHaveLength(0);
    expect((await port.saveRow(await port.createWork('71'), row({ key: 'x' }))).rows).toHaveLength(1); // 止まった読取は片付いた
  });

  it('試した読取は書けた行・試していない行には無い', async () => {
    const { port, tab } = await setup().then(async ({ port }) => ({ port, tab: await port.createWork('9') }));
    expect(port.attemptOf(tab, row({ key: 'z' }))).toBeNull();
    const t = await port.saveRow(tab, row({ key: 'z' }));
    expect(port.attemptOf(t, row({ key: 'z' }))).toBe(t.rows[0].readingId);
  });
});

describe('extras.byField（誰が・大王 11-10 卡答 A）', () => {
  it('後端が送った byField を来場のタブへそのまま載せる／旧い後端（無い）は null', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    const net = { byField: null as null | { written: string[]; busyLines: string[]; deleted: string[] } };
    const fetchImpl = ((url: RequestInfo | URL, init?: RequestInit) => {
      if (!String(url).includes('shared-work/extras') || !net.byField) return backend.fetchImpl(url, init);
      return backend.fetchImpl(url, init).then(async (r) => {
        const body = await r.json() as { result?: { items?: object[] } };
        const items = (body.result?.items ?? []).map((it) => ({ ...it, byField: net.byField }));
        return new Response(JSON.stringify({ ...body, result: { ...body.result, items } }), { status: r.status, headers: { 'content-type': 'application/json' } });
      });
    }) as typeof fetch;
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const port = rt.port;
    let last: FieldTab[] = [];
    const off = port.subscribe((e) => { if (e.kind === 'tabs') last = e.tabs; }, () => undefined);
    const sent = await port.saveRow(await port.createWork('55'), row());
    await port.pollNow();
    expect(last.find((t) => t.workId === sent.workId)?.byField ?? null).toBeNull();
    net.byField = { written: ['r-1'], busyLines: ['l-2'], deleted: ['r-3'] };
    await port.pollNow();
    expect(last.find((t) => t.workId === sent.workId)?.byField).toEqual({ written: ['r-1'], busyLines: ['l-2'], deleted: ['r-3'] });
    off();
  });

  function withByField(backend: ReturnType<typeof createFakeFieldBackend>, net: { byField: null | { written: string[]; busyLines: string[]; deleted: string[] } }) {
    return ((url: RequestInfo | URL, init?: RequestInit) => {
      if (!String(url).includes('shared-work/extras') || !net.byField) return backend.fetchImpl(url, init);
      return backend.fetchImpl(url, init).then(async (r) => {
        const body = await r.json() as { result?: { items?: object[] } };
        const items = (body.result?.items ?? []).map((it) => ({ ...it, byField: net.byField }));
        return new Response(JSON.stringify({ ...body, result: { ...body.result, items } }), { status: r.status, headers: { 'content-type': 'application/json' } });
      });
    }) as typeof fetch;
  }

  it('別の平板がいま触っている行（byField.busyLines）は「使用中」に入る —— 外場の借りはどれも holderRef が「現場」で自分と見分けられない（#1494 Codex）', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    const net = { byField: null as null | { written: string[]; busyLines: string[]; deleted: string[] } };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: withByField(backend, net), timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const port = rt.port;
    let last: FieldTab[] = [];
    const off = port.subscribe((e) => { if (e.kind === 'tabs') last = e.tabs; }, () => undefined);
    const sent = await port.saveRow(await port.createWork('55'), row());
    const r0 = sent.rows[0];
    await port.pollNow();
    expect(last.find((t) => t.workId === sent.workId)?.officeBusyRowKeys).toEqual([]);
    net.byField = { written: [], busyLines: [r0.lineId!], deleted: [] };
    await port.pollNow();
    expect(last.find((t) => t.workId === sent.workId)?.officeBusyRowKeys).toEqual([r0.key]);
    off();
  });

  it('続けてぶつかって直しを止めた（COEDIT_STOPPED）ら、付帯事実を読み直して「誰と」を付ける —— 前に読めた作者は古い（#1494 Codex）', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    const net = { byField: null as null | { written: string[]; busyLines: string[]; deleted: string[] } };
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: withByField(backend, net), timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const port = rt.port;
    const saved = await port.saveRow(await port.createWork('55'), row());
    const r0 = saved.rows[0];
    await port.pollNow();   // ここで読めた作者は「内場」（byField なし）
    net.byField = { written: [r0.readingId!], busyLines: [], deleted: [] };   // その後、別の平板が書いた
    backend.refuseNextWrites('VERSION_CONFLICT', 20);
    const err = await port.saveRow(saved, { ...r0, gross: '130' }).then(() => null, (e: unknown) => e as { code?: string; by?: string });
    expect(err?.code).toBe('FIELD_READING_COEDIT_STOPPED');
    expect(err?.by).toBe('field');
  });
});

describe('🔴 終わった来場を毎秒読み続けない（本番 11-10 nginx: 定稿・削除の後も business-snapshot-v2 が毎分 56 回）', () => {
  /** 1 秒の読み直し（fieldWorkPolling）だけ手で回せる時計。ほかの待ち（通信の締め切り・借りの更新）は動かさない */
  function manualClock() {
    let next = 1;
    const due = new Map<number, () => void>();
    const timers = {
      setTimeout: ((fn: () => void, ms?: number) => { const id = next++; if (ms === 1000) due.set(id, fn); return id; }) as unknown as typeof setTimeout,
      clearTimeout: ((id: number) => { due.delete(id); }) as unknown as typeof clearTimeout,
    };
    const tick = async () => { const fns = [...due.values()]; due.clear(); for (const f of fns) f(); for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
    return { timers, tick, armed: () => due.size };
  }
  async function setup() {
    const backend = createFakeFieldBackend({ now: () => NOW });
    const reads: string[] = [];
    const fetchImpl = ((url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('business-snapshot-v2')) reads.push(String(init?.body ?? ''));
      return backend.fetchImpl(url, init);
    }) as typeof fetch;
    const clock = manualClock();
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: clock.timers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const off = rt.port.subscribe(() => undefined, () => undefined);
    const saved = await rt.port.saveRow(await rt.port.createWork('55'), row());
    await rt.port.pollNow();
    return { backend, rt, port: rt.port, clock, reads, off, workId: saved.workId! };
  }
  const readsOf = (reads: string[], workId: string) => reads.filter((b) => b.includes(workId)).length;

  it('開いている来場は 1 秒ごとに読む（今までどおり）', async () => {
    const { clock, reads, workId, off } = await setup();
    const before = readsOf(reads, workId);
    await clock.tick();
    await clock.tick();
    expect(readsOf(reads, workId)).toBe(before + 2);
    off();
  });

  it('内場が印刷して終わった来場: 一覧から消えたら 1 秒の読み直しを止める', async () => {
    const { backend, port, clock, reads, workId, off } = await setup();
    backend.printWork(workId, 100700);
    await port.pollNow();
    const before = readsOf(reads, workId);
    await clock.tick();
    await clock.tick();
    await clock.tick();
    expect(readsOf(reads, workId)).toBe(before);
    off();
  });

  it('作った直後でまだ一覧に載っていない来場は手放さない（作る前に読み始めた一覧が後から返る）', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    let hold: Promise<Response> | null = null;
    let open: (() => void) | null = null;
    const fetchImpl = ((url: RequestInfo | URL, init?: RequestInit) => {
      const r = backend.fetchImpl(url, init); // 後端はこの時点の姿で答える
      if (String(url).includes('shared-work/list') && hold === null && open === null) return r;
      if (String(url).includes('shared-work/list') && hold === null) { const gate = new Promise<void>((g) => { const o = open!; open = () => { o(); g(); }; }); hold = gate.then(() => r); return hold; }
      return r;
    }) as typeof fetch;
    const clock = manualClock();
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: clock.timers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const off = rt.port.subscribe(() => undefined, () => undefined);
    await rt.port.pollNow();
    open = () => undefined;                      // 次の一覧を止める
    const polling = rt.port.pollNow();           // 作る前の一覧を読み始める
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    const made = await rt.port.createWork('66');
    open!();                                      // 作る前の一覧（新しい来場は無い）が今返る
    await polling;
    expect(rt.connection.getController()?.getSnapshot().workId).toBe(made.workId);
    off();
  });

  it('内場の管理者が消した来場も同じ（削除の後に読み続けない）', async () => {
    const { backend, port, clock, reads, workId, off } = await setup();
    backend.finishWork(workId, { by: 'admin', kind: 'ADMIN' });
    await port.pollNow();
    const before = readsOf(reads, workId);
    await clock.tick();
    await clock.tick();
    expect(readsOf(reads, workId)).toBe(before);
    off();
  });
});
