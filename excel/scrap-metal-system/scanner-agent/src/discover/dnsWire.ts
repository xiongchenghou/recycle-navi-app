/**
 * DNS のワイヤ形式（mDNS が話す言葉）を読み書きする純関数だけの層。
 *
 * ここを別ファイルにしてあるのは、**探索の唯一検証できる部分**だからです。
 * ソケットを開いて実際に複合機を掴めたかは実機が無いと確かめられませんが、
 * 「機器が返してくるバイト列を正しく読めるか」はここで完全に固定できます。
 *
 * 外部依存を足していません（実行時依存は fast-xml-parser / pdf-lib の 2 つのまま）。
 * mdns 系のライブラリを入れなかった理由: この用途で要るのは PTR/SRV/TXT/A の
 * 読み書きだけで 200 行に収まり、**事務所の PC で動く常駐物の依存を増やすほうが高くつく**。
 *
 * 🔴 <b>これは網から届く信用できないバイト列を読む場所です。</b>
 * 壊れた・悪意ある応答で無限ループや巨大確保をしないことを、テストで固定しています
 * （圧縮ポインタの輪・範囲外オフセット・長さ詐称）。
 */

/** 使う分だけ。数字は RFC 1035 / RFC 2782。 */
export const DNS_TYPE = {
  A: 1,
  PTR: 12,
  TXT: 16,
  SRV: 33,
  AAAA: 28,
} as const;

export interface DnsQuestion {
  name: string;
  type: number;
  class: number;
}

export interface DnsRecord {
  name: string;
  type: number;
  /** キャッシュフラッシュ bit（0x8000）は落としてある。 */
  class: number;
  ttl: number;
  /** 型ごとに解けたもの。解けない型は undefined（生バイトは持ち回らない）。 */
  ptr?: string;
  srv?: { priority: number; weight: number; port: number; target: string };
  txt?: string[];
  a?: string;
}

export interface DnsMessage {
  id: number;
  flags: number;
  questions: DnsQuestion[];
  answers: DnsRecord[];
}

/**
 * 圧縮ポインタを追ってよい回数の上限。
 *
 * 🔴 これが無いと、自分を指すポインタ 1 個で**常駐プロセスが固まります**
 * （事務所の PC で無人で動くので、固まると誰も気づかない）。
 * 正常な応答は数個しか辿らないので、128 は実用上いくらでも余裕がある。
 */
const MAX_POINTER_HOPS = 128;

/** 1 つのラベルの上限（RFC 1035 §2.3.4）。超える長さは壊れた応答。 */
const MAX_LABEL = 63;
/** 名前全体の上限（同）。 */
const MAX_NAME = 255;

export class DnsParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DnsParseError';
  }
}

/**
 * 名前を読む。戻り値の `next` は<b>この名前の直後</b>の位置。
 *
 * ⚠️ 圧縮ポインタを踏んだら、`next` は**ポインタの直後**であってジャンプ先ではない。
 * ここを間違えると、以降のレコードを全部ずれた位置から読むことになる。
 */
export function readName(buf: Buffer, offset: number): { name: string; next: number } {
  const labels: string[] = [];
  let pos = offset;
  let next = -1;
  let hops = 0;
  let total = 0;

  for (;;) {
    if (pos < 0 || pos >= buf.length) throw new DnsParseError('name runs past the end');
    const len = buf[pos] as number;

    if (len === 0) {
      if (next < 0) next = pos + 1;
      break;
    }

    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) throw new DnsParseError('truncated compression pointer');
      const target = ((len & 0x3f) << 8) | (buf[pos + 1] as number);
      if (next < 0) next = pos + 2;
      if (++hops > MAX_POINTER_HOPS) throw new DnsParseError('compression pointer loop');
      // 前方（自分より後ろ）を指すポインタは正当な圧縮では起こらない。
      // 輪を作る一番安い手なので、hops の上限とは別に塞ぐ。
      if (target >= pos) throw new DnsParseError('compression pointer does not point backwards');
      pos = target;
      continue;
    }

    if ((len & 0xc0) !== 0) throw new DnsParseError('unknown label type');
    if (len > MAX_LABEL) throw new DnsParseError('label too long');
    if (pos + 1 + len > buf.length) throw new DnsParseError('label runs past the end');

    total += len + 1;
    if (total > MAX_NAME) throw new DnsParseError('name too long');

    labels.push(buf.subarray(pos + 1, pos + 1 + len).toString('utf8'));
    pos += 1 + len;
  }

  return { name: labels.join('.'), next };
}

/** 名前を書く。問い合わせしか作らないので圧縮はしない（相手は必ず読める）。 */
export function writeName(name: string): Buffer {
  const parts = name.split('.').filter((p) => p.length > 0);
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const raw = Buffer.from(p, 'utf8');
    if (raw.length > MAX_LABEL) throw new DnsParseError(`label too long: ${p}`);
    chunks.push(Buffer.from([raw.length]), raw);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

/**
 * PTR の問い合わせを 1 通にまとめて作る。
 *
 * mDNS なので id は 0（RFC 6762 §18.1）。1 通に複数の質問を載せるのは、
 * **機器に 2 回答えさせるより 1 回のほうが取りこぼしが少ない**ため。
 */
export function encodeQuery(names: string[], opts: { unicastResponse?: boolean } = {}): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0); // id: mDNS は 0
  header.writeUInt16BE(0, 2); // flags: 標準問い合わせ
  header.writeUInt16BE(names.length, 4); // qdcount
  // ancount / nscount / arcount は 0 のまま

  const questions = names.map((n) => {
    const name = writeName(n);
    const tail = Buffer.alloc(4);
    tail.writeUInt16BE(DNS_TYPE.PTR, 0);
    // class 1 (IN)。最上位 bit（QU bit・RFC 6762 §5.4）を立てると
    // 「マルチキャストではなくこちらへ直接返せ」の意味になる。
    // 🔴 **5353 を握れなかったときはこれを立てる**（立てないと応答は
    //    マルチキャスト宛に飛び、空きポートで待っている我々には届かない＝0 台に見える）。
    tail.writeUInt16BE(opts.unicastResponse === true ? 0x8001 : 1, 2);
    return Buffer.concat([name, tail]);
  });

  return Buffer.concat([header, ...questions]);
}

function readRecord(buf: Buffer, offset: number): { record: DnsRecord; next: number } {
  const { name, next: afterName } = readName(buf, offset);
  if (afterName + 10 > buf.length) throw new DnsParseError('record header runs past the end');

  const type = buf.readUInt16BE(afterName);
  const rawClass = buf.readUInt16BE(afterName + 2);
  const ttl = buf.readUInt32BE(afterName + 4);
  const rdlength = buf.readUInt16BE(afterName + 8);
  const rdStart = afterName + 10;
  if (rdStart + rdlength > buf.length) throw new DnsParseError('rdata runs past the end');

  // mDNS はキャッシュフラッシュを class の最上位 bit で伝える（RFC 6762 §10.2）。
  // 落としておかないと class が 0x8001 になり「IN ではない」と誤判定する。
  const record: DnsRecord = { name, type, class: rawClass & 0x7fff, ttl };

  switch (type) {
    case DNS_TYPE.PTR:
      record.ptr = readName(buf, rdStart).name;
      break;
    case DNS_TYPE.SRV: {
      if (rdlength < 7) throw new DnsParseError('SRV rdata too short');
      record.srv = {
        priority: buf.readUInt16BE(rdStart),
        weight: buf.readUInt16BE(rdStart + 2),
        port: buf.readUInt16BE(rdStart + 4),
        target: readName(buf, rdStart + 6).name,
      };
      break;
    }
    case DNS_TYPE.TXT: {
      const out: string[] = [];
      let p = rdStart;
      const end = rdStart + rdlength;
      while (p < end) {
        const len = buf[p] as number;
        // 長さを詐称した TXT で隣のレコードまで読まないこと。
        if (p + 1 + len > end) throw new DnsParseError('TXT string runs past its rdata');
        out.push(buf.subarray(p + 1, p + 1 + len).toString('utf8'));
        p += 1 + len;
      }
      record.txt = out;
      break;
    }
    case DNS_TYPE.A: {
      if (rdlength !== 4) throw new DnsParseError('A rdata is not 4 bytes');
      record.a = `${buf[rdStart]}.${buf[rdStart + 1]}.${buf[rdStart + 2]}.${buf[rdStart + 3]}`;
      break;
    }
    default:
      // 読めない型は素通り。**捨てずに record は返す**（type だけ見たい呼び出し側のため）。
      break;
  }

  return { record, next: rdStart + rdlength };
}

/**
 * 応答を読む。
 *
 * <p>answer / authority / additional を<b>区別せず 1 本にまとめる</b>のは、
 * 機器によって SRV や A を answer に入れるものと additional に入れるものがあり、
 * 探索側にとっては<b>どこに入っていたかに意味が無い</b>ため。</p>
 */
export function decodeMessage(buf: Buffer): DnsMessage {
  if (buf.length < 12) throw new DnsParseError('message shorter than a header');

  const id = buf.readUInt16BE(0);
  const flags = buf.readUInt16BE(2);
  const qdcount = buf.readUInt16BE(4);
  const rrcount = buf.readUInt16BE(6) + buf.readUInt16BE(8) + buf.readUInt16BE(10);

  let pos = 12;
  const questions: DnsQuestion[] = [];
  for (let i = 0; i < qdcount; i++) {
    const { name, next } = readName(buf, pos);
    if (next + 4 > buf.length) throw new DnsParseError('question runs past the end');
    questions.push({ name, type: buf.readUInt16BE(next), class: buf.readUInt16BE(next + 2) & 0x7fff });
    pos = next + 4;
  }

  const answers: DnsRecord[] = [];
  for (let i = 0; i < rrcount; i++) {
    // 件数が実体より多いと申告されている応答で、末尾を越えて読まない。
    if (pos >= buf.length) break;
    const { record, next } = readRecord(buf, pos);
    answers.push(record);
    pos = next;
  }

  return { id, flags, questions, answers };
}
