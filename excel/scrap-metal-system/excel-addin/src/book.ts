/**
 * 工作簿（伝票台帳・_顧客・_品目・_端末・印刷）への読み書きの約束。
 * 本物は excelBook.ts（Office.js）。ブラウザで開いたときとテストは MemoryBook（式の列も同じ式の木で算出）。
 */
import { AMOUNT, DUST, KIND_SALE, NET, SLIP_TOTAL, TAX, evaluate, type LedgerColumn } from './formulas';
import type { CachedCustomer, CachedProduct, Row, RowChange } from './ledger';
import type { Here } from './deviceIdentity';
import type { SlipKey } from './provisional';

export interface ProductCache extends CachedProduct { unitPrice: number; dustRate: number; salePrice?: number | null }
/** idMissing: 証件の写しが無い個人（断網の候補に「証件未登録」・roster.ts） */
export interface CustomerCache extends CachedCustomer { region?: string; salesTaxRate?: number | null; idMissing?: boolean }

/**
 * serverDay: 拉回で届いた変更の時刻から分かったサーバーの日付（JST・前日分を外す切れ目・rollOff.ts）
 * keepNos: 台帳から外した仮番（端末記号ごとの最大）。次の仮番が同じ番号を出さない
 */
export interface PullMark { cursor?: string; okAt?: string; serverDay?: string; keepNos?: string[] }

export interface Book {
  readLedger(): Promise<Row[]>;
  appendRows(rows: Row[]): Promise<void>;
  applyChanges(ch: RowChange[]): Promise<void>;
  /** 1 枚（組）の行を消して、同じ所に新しい行を入れる（行数が違ってもよい・Web の直しの拉回 webPull.ts） */
  replaceSlipRows(idx: number[], rows: Row[]): Promise<void>;
  /** 拉回の游標と、最後に取れた時刻（HH:mm）。_端末 B5:B6 */
  readPull(): Promise<PullMark>;
  /** 台帳の行を消す（前日までの伝票を外す・rollOff.ts）。idx は小さい順。log は消す前に _端末 へ残す記録 */
  removeRows(idx: number[], log: string): Promise<void>;
  writePull(p: PullMark): Promise<void>;
  /** 端末ID と、端末ID を発行した場所・PC（deviceIdentity.ts）。仮番の端末記号はこの端末ID から */
  readDevice(): Promise<{ deviceId?: string; place?: string; machine?: string }>;
  writeDevice(deviceId: string, at?: Here): Promise<void>;
  readCustomers(): Promise<CustomerCache[]>;
  writeCustomers(list: CustomerCache[], at: string): Promise<void>;
  readProducts(): Promise<ProductCache[]>;
  writeProducts(list: ProductCache[], at: string): Promise<void>;
  /** 印刷シートにこの伝票を出す（断網で後端の PDF が取れないとき） */
  showPrint(slipNo: SlipKey): Promise<void>;
  /** 工作簿ファイルを保存する。保存できた＝true（一度も保存していない新規ブック・取消は false）。autoSave.ts */
  saveFile?(): Promise<boolean>;
  /** 台帳の「Web で替わった」紫の底を消す（日が替わった時・main.ts dailyWebFill）。メモリ版は色が無いので無し */
  clearWebFill?(): Promise<void>;
  /** 伝票台帳で今選んでいるセルの行（表の中の何行目・0 始まり）。台帳の外なら undefined（「この伝票を直す」） */
  activeLedgerRow?(): Promise<number | undefined>;
  /** 台帳が変わったら呼ぶ（人が手で書いた・面板が書いた）。手書きの伝票を早く見つけるため（handWatch.ts）。メモリ版は無し */
  onLedgerChanged?(cb: () => void): void;
}

const blank = (v: unknown) => v == null || String(v).trim() === '';

/** メモリ上の工作簿。式の列（顧客・単価・ダスト率・金額…）は Excel と同じ規則で読むたびに算出する */
export class MemoryBook implements Book {
  rows: Row[] = [];
  red = new Set<string>();
  deviceId?: string;
  bound?: Here;
  customers: CustomerCache[] = [];
  products: ProductCache[] = [];
  productsAt = '';
  printed?: SlipKey;
  pull: PullMark = {};
  constructor(private onChange: (b: MemoryBook) => void = () => undefined) {}

  private computed(): Row[] {
    const out = this.rows.map((r) => ({ ...r }));
    for (const r of out) {
      if (!blank(r.顧客入力)) r.顧客 = r.顧客入力;
      else if (blank(r.車号)) r.顧客 = '';
      else {
        const hits = this.customers.filter((c) => c.plateNo === String(r.車号));
        r.顧客 = hits.length === 1 ? hits[0].name : hits.length === 0 ? '' : `※${hits.length}人該当・名前を入れて`;
      }
      const p = this.products.find((x) => x.name === r.品名);
      r.ダスト率 = !blank(r.ダスト率入力) ? Number(r.ダスト率入力) : p?.dustRate ?? 0;
      r.単価 = !blank(r.単価入力) ? Number(r.単価入力) : (String(r.区分 ?? '').trim() === KIND_SALE ? p?.salePrice : p?.unitPrice) ?? 0;
      r.単価時点 = blank(r.品名) || !blank(r.単価入力) || !p ? '' : `単価は${this.productsAt}時点`;
      const env = { get: (c: string) => r[c as LedgerColumn] as number, sumBy: () => 0 };
      r.ダスト引 = evaluate(DUST, env);
      r.正味 = evaluate(NET, env);
      r.金額 = evaluate(AMOUNT, env);
    }
    for (const r of out) {
      const sum = out.filter((x) => x.伝票番号 === r.伝票番号).reduce((a, x) => a + Number(x.金額), 0);
      const env = { get: (c: string) => r[c as LedgerColumn] as number, sumBy: () => sum };
      r.伝票合計 = evaluate(SLIP_TOTAL, env);
      r.消費税 = evaluate(TAX, env);
    }
    return out;
  }

  async readLedger() { return this.computed(); }
  async appendRows(rows: Row[]) { this.rows.push(...rows.map((r) => ({ ...r }))); this.onChange(this); }
  async applyChanges(ch: RowChange[]) {
    for (const c of ch) {
      Object.assign(this.rows[c.idx], c.set);
      if (c.clearRed) for (const k of [...this.red]) if (k.startsWith(`${c.idx}:`)) this.red.delete(k);
      for (const col of c.red ?? []) this.red.add(`${c.idx}:${col}`);
    }
    this.onChange(this);
  }
  async replaceSlipRows(idx: number[], rows: Row[]) {
    const at = Math.min(...idx);
    for (const i of [...idx].sort((a, b) => b - a)) this.rows.splice(i, 1);
    this.red = new Set([...this.red].filter((k) => !idx.includes(Number(k.split(':')[0]))));
    this.rows.splice(at, 0, ...rows.map((r) => ({ ...r })));
    this.onChange(this);
  }
  rollLog?: string;
  async removeRows(idx: number[], log: string) {
    this.rollLog = log;
    for (const i of [...idx].sort((a, b) => b - a)) this.rows.splice(i, 1);
    const gone = new Set(idx);
    this.red = new Set([...this.red].flatMap((k) => {
      const [i, col] = k.split(':');
      return gone.has(Number(i)) ? [] : [`${Number(i) - idx.filter((x) => x < Number(i)).length}:${col}`];
    }));
    this.onChange(this);
  }
  async readPull() { return { ...this.pull }; }
  async writePull(p: PullMark) { this.pull = { ...p }; this.onChange(this); }
  async readDevice() { return { deviceId: this.deviceId, ...this.bound }; }
  async writeDevice(deviceId: string, at?: Here) {
    this.deviceId = deviceId; if (at) this.bound = { ...at }; this.onChange(this);
  }
  async readCustomers() { return this.customers; }
  async writeCustomers(list: CustomerCache[]) { this.customers = list; this.onChange(this); }
  async readProducts() { return this.products; }
  async writeProducts(list: ProductCache[], at: string) { this.products = list; this.productsAt = at; this.onChange(this); }
  async showPrint(slipNo: SlipKey) { this.printed = slipNo; }
  async saveFile() { return true; }
  /** 試験用: 選んでいる行 */
  active?: number;
  async activeLedgerRow() { return this.active; }

  toJSON() {
    return { rows: this.rows, red: [...this.red], pull: this.pull, deviceId: this.deviceId, customers: this.customers, products: this.products, productsAt: this.productsAt };
  }
  static from(o: any, onChange?: (b: MemoryBook) => void): MemoryBook {
    const b = new MemoryBook(onChange);
    if (o) Object.assign(b, { ...o, red: new Set(o.red ?? []) });
    return b;
  }
}
