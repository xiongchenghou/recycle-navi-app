import { DNS_TYPE, writeName } from '../dnsWire';

/**
 * mDNS の応答を<b>実際のバイト列として</b>組み立てる道具。
 *
 * 🔴 手で書いた JSON をパーサへ渡すテストにしないこと —— それは
 * 「自分の思う形」を確かめているだけで、**機器が実際に返すバイト列**は 1 byte も通らない。
 * ここで組むのは本物と同じワイヤ形式（圧縮ポインタを含む）です。
 */

export interface RecordSpec {
  name: string;
  type: number;
  /** 既定 1 (IN)。キャッシュフラッシュ bit を立てた 0x8001 も渡せる。 */
  class?: number;
  ttl?: number;
  rdata: Buffer;
}

export function rdataPtr(target: string): Buffer {
  return writeName(target);
}

export function rdataSrv(port: number, target: string, priority = 0, weight = 0): Buffer {
  const head = Buffer.alloc(6);
  head.writeUInt16BE(priority, 0);
  head.writeUInt16BE(weight, 2);
  head.writeUInt16BE(port, 4);
  return Buffer.concat([head, writeName(target)]);
}

export function rdataTxt(entries: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) {
    const raw = Buffer.from(e, 'utf8');
    parts.push(Buffer.from([raw.length]), raw);
  }
  // 空の TXT は 1 byte の 0 が入る（RFC 6763 §6.1）
  return parts.length > 0 ? Buffer.concat(parts) : Buffer.from([0]);
}

export function rdataA(ip: string): Buffer {
  return Buffer.from(ip.split('.').map((n) => Number(n)));
}

/** 応答メッセージを 1 通組み立てる（全部 answer 欄に入れる）。 */
export function buildResponse(records: RecordSpec[]): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(0x8400, 2); // QR=1 AA=1
  header.writeUInt16BE(0, 4); // qdcount
  header.writeUInt16BE(records.length, 6); // ancount

  const body = records.map((r) => {
    const name = writeName(r.name);
    const mid = Buffer.alloc(10);
    mid.writeUInt16BE(r.type, 0);
    mid.writeUInt16BE(r.class ?? 1, 2);
    mid.writeUInt32BE(r.ttl ?? 120, 4);
    mid.writeUInt16BE(r.rdata.length, 8);
    return Buffer.concat([name, mid, r.rdata]);
  });

  return Buffer.concat([header, ...body]);
}

/**
 * EPSON PX-M791FT 相当の応答（現場の実機と同じ機種名）。
 * scan(_uscan) と print(_ipp) を 1 台が両方名乗る、いちばん普通の形。
 */
export function epsonResponse(): Buffer {
  const SCAN = 'EPSON PX-M791FT._uscan._tcp.local';
  const PRINT = 'EPSON PX-M791FT._ipp._tcp.local';
  const HOST = 'EPSON1A2B3C.local';
  return buildResponse([
    { name: '_uscan._tcp.local', type: DNS_TYPE.PTR, rdata: rdataPtr(SCAN) },
    { name: '_ipp._tcp.local', type: DNS_TYPE.PTR, rdata: rdataPtr(PRINT) },
    { name: SCAN, type: DNS_TYPE.SRV, rdata: rdataSrv(80, HOST) },
    { name: SCAN, type: DNS_TYPE.TXT, rdata: rdataTxt(['txtvers=1', 'rs=eSCL', 'ty=EPSON PX-M791FT', 'cs=color,grayscale']) },
    { name: PRINT, type: DNS_TYPE.SRV, rdata: rdataSrv(631, HOST) },
    { name: PRINT, type: DNS_TYPE.TXT, rdata: rdataTxt(['txtvers=1', 'rs=ipp/print', 'ty=EPSON PX-M791FT']) },
    // キャッシュフラッシュ bit を立てた A（実機はこの形で返す）
    { name: HOST, type: DNS_TYPE.A, class: 0x8001, rdata: rdataA('192.168.1.50') },
  ]);
}
