/**
 * 偽の外場ポート（草稿・截图・描画テスト用）。車番・品目はすべて作り物で、本物の顧客や伝票は一切入れない。
 * 本番の画面では使わない（FieldPage は本物のポートを受け取る）。
 */
import type { FieldCatalogItem, FieldHistoryEntry, FieldPlateCandidate, FieldPort, FieldPortEvent, FieldUsualProduct } from './fieldPort';
import type { FieldPlateValue, FieldRow, FieldTab } from './fieldModel';

export const FAKE_CATALOG: FieldCatalogItem[] = [
  { id: '1', name: '込銅（上）', nameZh: '杂铜（上）', nameEn: 'Mixed copper (top)', nameVi: 'Đồng tạp (loại 1)', category: '銅類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '2', name: '鉄くず（H2）', nameZh: '废铁（H2）', nameEn: 'Iron scrap (H2)', nameVi: 'Sắt vụn (H2)', category: '鉄類', unit: 'kg', defaultDustRate: '5', defaultDeduction: null },
  { id: '3', name: 'アルミ缶', nameZh: '铝罐', nameEn: 'Aluminium cans', nameVi: 'Lon nhôm', category: 'アルミ', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '4', name: 'ステンレス', nameZh: '不锈钢', nameEn: 'Stainless steel', nameVi: 'Inox', category: 'ステンレス', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '5', name: '真鍮', nameZh: '黄铜', nameEn: 'Brass', nameVi: 'Đồng thau', category: '真鍮類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '6', name: 'モーター', nameZh: '电机', nameEn: 'Motors', nameVi: 'Mô tơ', category: 'モーター', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '7', name: 'バッテリー', category: 'バッテリー', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '8', name: 'ピカ線', category: '銅類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '9', name: '並銅', category: '銅類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '10', name: '銅込（下）', category: '銅類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '11', name: 'ヘビー（HS）', category: '鉄類', unit: 'kg', defaultDustRate: '5', defaultDeduction: null },
  { id: '12', name: '新断', category: '鉄類', unit: 'kg', defaultDustRate: '5', defaultDeduction: null },
  { id: '13', name: '鋳物', category: '鉄類', unit: 'kg', defaultDustRate: '5', defaultDeduction: null },
  { id: '14', name: 'ダライ粉', category: '鉄類', unit: 'kg', defaultDustRate: '5', defaultDeduction: null },
  { id: '15', name: 'アルミサッシ', category: 'アルミ', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '16', name: 'アルミ鋳物', category: 'アルミ', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '17', name: 'アルミホイール', category: 'アルミ', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '18', name: '雑線（被覆線）', category: '線類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '19', name: 'VA線', category: '線類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '20', name: '込真鍮', category: '真鍮類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '21', name: '砲金', category: '砲金類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '22', name: 'SUS304', category: 'ステンレス', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '23', name: '銅管', category: 'パイプ管類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '24', name: '雑品（家電）', category: '雑品類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '25', name: 'エアコン室外機', category: '雑品類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
  { id: '26', name: '基板', category: '雑品類', unit: 'kg', defaultDustRate: '0', defaultDeduction: null },
];

export type FakeScenario = 'new' | 'input' | 'plate' | 'sent' | 'back' | 'lock' | 'off' | 'hist' | 'live';

const r = (key: string, productId: string, gross: string, dustRate = '0'): FieldRow => {
  const p = FAKE_CATALOG.find((x) => x.id === productId)!;
  return { key, readingId: key, lineId: `L-${key}`, productId, productName: p.name, gross, tare: '0', dustRate, deduction: '0' };
};
const plate = (region: string, plateClass: string, kana: string): FieldPlateValue => ({ region, plateClass, kana });
const tab = (key: string, vehicleNo: string, over: Partial<FieldTab> = {}): FieldTab => ({
  key, workId: key, vehicleNo, plate: plate('', '', ''), rows: [], remark: '', status: 'input',
  dirtySinceSend: false, officeBusyRowKeys: [], officeChangedCells: [], ...over,
});

export function fakeTabsFor(s: FakeScenario): FieldTab[] {
  const main = tab('w1234', '1234', {
    plate: plate('姫路', '400', 'あ'),
    rows: [r('a', '1', '120'), r('b', '2', '860', '5'), r('c', '3', '35.5')],
    customerLabel: '山田 太郎', // 内場が付けた客の名（虚構・任務 3）
  });
  const t56 = tab('w56', '56', { status: 'sent', plate: plate('姫路', '480', 'さ'), rows: [r('d', '4', '210')], customerLabel: '株式会社サンプル金属リサイクル 姫路営業所' });
  const t0 = tab('w0', '0', { rows: [r('e', '6', '48')] });
  switch (s) {
    case 'sent': return [{ ...main, status: 'sent' }, t56, t0];
    case 'back': return [{ ...main, status: 'back', remark: '荷台の奥にもう少しあります' }, t56, t0];
    case 'lock': return [t56, t0];
    case 'live': return [{
      ...main,
      rows: [{ ...main.rows[0], gross: '125' }, ...main.rows.slice(1)],
      officeBusyRowKeys: ['b'], officeChangedCells: ['a:gross'],
    }, t56, t0];
    default: return [main, t56, t0];
  }
}

const delay = (ms: number) => new Promise((res) => setTimeout(res, ms));

/** 見本の「この車のいつもの」: 1234 は 4 品（残り 2 つは全店で補う）・他の車番は全店だけ */
/** 試し用の主档の分類（PC の既定の並び・色なし＝外場の色板）。タイヤは kg の品目が無いので枡が出ない */
const FAKE_CATEGORIES = ['鉄類', '銅類', 'アルミ', '線類', '真鍮類', '砲金類', 'ステンレス', 'モーター', 'バッテリー', 'パイプ管類', '雑品類', 'タイヤ']
  .map((name) => ({ name, color: '' }));
/** 試し用の「よく使う備考」（PC の▼の見本） */
const FAKE_REMARKS = ['雨濡れあり', '異物混入あり', '後日精算', '計量のみ', '袋込み', '油付き'];
const FAKE_USUAL: Record<string, FieldUsualProduct[]> = {
  '1234': [{ productId: '1', count: 5 }, { productId: '2', count: 4 }, { productId: '18', count: 2 }, { productId: '3', count: 1 }],
};
/** 全店の常用（手袋版 ③ の 12 枡を埋められる数・後端 v=2 は ≤24 返す） */
const FAKE_USUAL_SHOP: FieldUsualProduct[] = [
  { productId: '2', count: 412 }, { productId: '1', count: 380 }, { productId: '12', count: 251 },
  { productId: '3', count: 198 }, { productId: '8', count: 150 }, { productId: '24', count: 97 },
  { productId: '11', count: 88 }, { productId: '9', count: 76 }, { productId: '15', count: 64 },
  { productId: '22', count: 51 }, { productId: '4', count: 43 }, { productId: '19', count: 37 },
  { productId: '5', count: 30 }, { productId: '25', count: 22 },
];
/** 見本の車番候補（D 草稿の 6 種と 1 種・虚構） */
const FAKE_PLATE_CANDS: Record<string, FieldPlateCandidate[]> = {
  '10': [['湘南', '483', 'ぬ'], ['湘南', '400', 'さ'], ['相模', '100', 'ち'], ['横浜', '830', 'せ'], ['湘南', null, null], ['品川', '500', 'あ']]
    .map(([region, cls, kana]) => ({ number: '10', region, class: cls, kana })),
  '88': [{ number: '88', region: '湘南', class: '483', kana: 'ぬ' }],
};

export function createFakeFieldPort(scenario: FakeScenario = 'input'): FieldPort {
  // 本物と同じく作成順（来場日＃番号）を持たせる。後から作った来場ほど大きい（同じ車の ①② の順が本物と揃う）
  const order = (n: number) => `2026-10-24#${String(n).padStart(6, '0')}`;
  let tabs = fakeTabsFor(scenario).map((t, i) => (t.createdOrder === undefined ? { ...t, createdOrder: order(i + 1) } : t));
  let seq = 0;
  const listeners = new Set<(e: FieldPortEvent) => void>();
  const onlines = new Set<(o: boolean) => void>();
  const emit = () => listeners.forEach((l) => l({ kind: 'tabs', tabs }));
  const put = (t: FieldTab): FieldTab => {
    tabs = tabs.map((x) => (x.key === t.key ? t : x));
    emit();
    return t;
  };
  const edited = (t: FieldTab): FieldTab => ({ ...t, dirtySinceSend: t.status === 'back' ? true : t.dirtySinceSend });
  return {
    async catalog() { return FAKE_CATALOG; },
    async openTabs() { return tabs; },
    async createWork(vehicleNo) {
      await delay(80);
      const t = tab(`n${++seq}`, vehicleNo, { createdOrder: order(100 + seq) });
      tabs = [...tabs, t];
      emit();
      return t;
    },
    async amendPlate(t, p, no = t.vehicleNo) { await delay(60); return put(edited({ ...t, plate: p, vehicleNo: no })); },
    async plateCandidates(vehicleNo, { signal }) {
      await delay(120);
      if (signal.aborted) return { aborted: true };
      return { ok: true, number: vehicleNo, items: FAKE_PLATE_CANDS[vehicleNo] ?? [] };
    },
    async usualProducts(vehicleNo, { signal }) {
      await delay(120);
      if (signal.aborted) return { aborted: true };
      return { ok: true, number: vehicleNo, vehicle: FAKE_USUAL[vehicleNo] ?? [], shop: FAKE_USUAL_SHOP };
    },
    async productCategories({ signal }) {
      if (signal.aborted) return { aborted: true };
      return { ok: true, categories: FAKE_CATEGORIES };
    },
    async commonRemarks({ signal }) {
      if (signal.aborted) return { aborted: true };
      return { ok: true, remarks: FAKE_REMARKS };
    },
    async saveRow(t, row) {
      await delay(60);
      const key = row.readingId ? row.key : `x${++seq}`;
      const saved = { ...row, key, readingId: key, lineId: row.lineId ?? `L-${key}` };
      const rows = row.readingId ? t.rows.map((x) => (x.key === row.key ? saved : x)) : [...t.rows.filter((x) => x.key !== row.key), saved];
      return put(edited({ ...t, rows }));
    },
    async removeRow(t, row) { await delay(60); return put(edited({ ...t, rows: t.rows.filter((x) => x.key !== row.key) })); },
    async saveRemark(t, remark) { return put(edited({ ...t, remark })); },
    async send(t) { await delay(120); return put({ ...t, status: 'sent', dirtySinceSend: false }); },
    async discard(t) { tabs = tabs.filter((x) => x.key !== t.key); emit(); },
    async recheck() { return tabs; },
    async history(): Promise<FieldHistoryEntry[]> {
      return [
        { workId: 'h1', sentAt: '09:12', vehicleNo: '812', plate: plate('姫路', '400', 'え'), itemCount: 3, netTotal: 972.5 },
        { workId: 'h2', sentAt: '10:05', vehicleNo: '0', plate: plate('', '', ''), itemCount: 1, netTotal: 210 },
        { workId: 'h3', sentAt: '10:40', vehicleNo: '78', plate: plate('姫路', '480', 'さ'), itemCount: 2, netTotal: 330 },
      ];
    },
    subscribe(listener, onOnline) {
      listeners.add(listener);
      onlines.add(onOnline);
      onOnline(scenario !== 'off');
      return () => { listeners.delete(listener); onlines.delete(onOnline); };
    },
  };
}
