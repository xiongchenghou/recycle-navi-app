import { describe, expect, it } from 'vitest';
import {
  buildResponse,
  epsonResponse,
  rdataA,
  rdataPtr,
  rdataSrv,
  rdataTxt,
} from './__fixtures__/dnsFixtures';
import { decodeMessage, DNS_TYPE } from './dnsWire';
import { aggregate, DEFAULT_WAIT_MS, parseTxt, QUERY_AT_MS } from './mdns';

/** 応答バイト列 → レコード配列（実機と同じ経路を通す）。 */
function recordsOf(...packets: Buffer[]) {
  return packets.flatMap((p) => decodeMessage(p).answers);
}

/**
 * 探索結果を「人が選べる 1 台」へ畳む判断。
 *
 * ここが探索の**唯一検証できる部分**（ソケットは実機が無いと確かめられない）なので、
 * 現場で効く判断はすべてこちら側に置いてある。
 */
describe('mDNS aggregation', () => {
  it('folds one machine that advertises both scanning and printing', () => {
    const machines = aggregate(recordsOf(epsonResponse()));

    expect(machines).toHaveLength(1);
    const m = machines[0];
    expect(m?.label).toBe('EPSON PX-M791FT');
    expect(m?.address).toBe('192.168.1.50');
    // .env へそのまま貼れる形（末尾スラッシュも /eSCL も付けない ＝ .env.example の約束）
    expect(m?.scannerUrl).toBe('http://192.168.1.50');
    expect(m?.printerIppUrl).toBe('ipp://192.168.1.50:631/ipp/print');
  });

  /**
   * 🔴 現場でいちばん起きる事故は「隣の事務所の機器を掴む」こと。
   * だから探索は**候補を全部見せる**（勝手に 1 つへ絞らない・板 §5.5 の 2 番）。
   */
  it('keeps every machine separate so a human can choose', () => {
    const other = buildResponse([
      { name: '_uscan._tcp.local', type: DNS_TYPE.PTR, rdata: rdataPtr('Brother MFC._uscan._tcp.local') },
      { name: 'Brother MFC._uscan._tcp.local', type: DNS_TYPE.SRV, rdata: rdataSrv(80, 'BRW99.local') },
      { name: 'Brother MFC._uscan._tcp.local', type: DNS_TYPE.TXT, rdata: rdataTxt(['rs=eSCL', 'ty=Brother MFC-J5630CDW']) },
      { name: 'BRW99.local', type: DNS_TYPE.A, rdata: rdataA('192.168.1.77') },
    ]);

    const machines = aggregate(recordsOf(epsonResponse(), other));
    expect(machines.map((m) => m.label)).toEqual(['Brother MFC-J5630CDW', 'EPSON PX-M791FT']);
    expect(machines.map((m) => m.address)).toEqual(['192.168.1.77', '192.168.1.50']);
  });

  /**
   * 🔴 SRV が無い ＝ 繋ぎ先が判らない。名前だけ一覧へ出すと、現場では
   * 「選んだのに動かない」に化ける。**繋ぎ先が判っているものだけ見せる。**
   */
  it('drops a service that announced a name but no address to connect to', () => {
    const ptrOnly = buildResponse([
      { name: '_ipp._tcp.local', type: DNS_TYPE.PTR, rdata: rdataPtr('Ghost._ipp._tcp.local') },
    ]);
    expect(aggregate(recordsOf(ptrOnly))).toEqual([]);
  });

  /** PTR を落とした応答でも、名前の尻尾からサービス種別は判る。 */
  it('recognises a service from the SRV name even without a PTR', () => {
    const noPtr = buildResponse([
      { name: 'Solo._uscan._tcp.local', type: DNS_TYPE.SRV, rdata: rdataSrv(8080, 'solo.local') },
      { name: 'solo.local', type: DNS_TYPE.A, rdata: rdataA('10.0.0.5') },
    ]);
    const m = aggregate(recordsOf(noPtr))[0];
    expect(m?.scannerUrl).toBe('http://10.0.0.5:8080');
  });

  it('omits the port when it is the scheme default', () => {
    const onEighty = buildResponse([
      { name: 'A._uscan._tcp.local', type: DNS_TYPE.SRV, rdata: rdataSrv(80, 'a.local') },
      { name: 'a.local', type: DNS_TYPE.A, rdata: rdataA('10.0.0.1') },
    ]);
    expect(aggregate(recordsOf(onEighty))[0]?.scannerUrl).toBe('http://10.0.0.1');
  });

  it('uses https for the TLS variant of the scan service', () => {
    const tls = buildResponse([
      { name: 'S._uscans._tcp.local', type: DNS_TYPE.SRV, rdata: rdataSrv(443, 's.local') },
      { name: 's.local', type: DNS_TYPE.A, rdata: rdataA('10.0.0.2') },
    ]);
    expect(aggregate(recordsOf(tls))[0]?.scannerUrl).toBe('https://10.0.0.2');
  });

  it('honours the resource path the printer advertises', () => {
    const odd = buildResponse([
      { name: 'P._ipp._tcp.local', type: DNS_TYPE.SRV, rdata: rdataSrv(631, 'p.local') },
      { name: 'P._ipp._tcp.local', type: DNS_TYPE.TXT, rdata: rdataTxt(['rs=printers/main']) },
      { name: 'p.local', type: DNS_TYPE.A, rdata: rdataA('10.0.0.3') },
    ]);
    expect(aggregate(recordsOf(odd))[0]?.printerIppUrl).toBe('ipp://10.0.0.3:631/printers/main');
  });

  /**
   * A レコードが来ない機器がある（別便で送る・IPv6 だけ返す）。
   * その場合でも **`.local` 名で繋げる**ので捨てない —— Windows は mDNS 名を解決できる。
   */
  it('falls back to the .local hostname when no A record arrived', () => {
    const noA = buildResponse([
      { name: 'N._uscan._tcp.local', type: DNS_TYPE.SRV, rdata: rdataSrv(80, 'noaddr.local') },
    ]);
    const m = aggregate(recordsOf(noA))[0];
    expect(m?.address).toBeUndefined();
    expect(m?.scannerUrl).toBe('http://noaddr.local');
    expect(m?.key).toBe('noaddr.local');
  });

  it('prefers the advertised model name over the instance name', () => {
    const named = buildResponse([
      { name: 'Front Desk Copier._ipp._tcp.local', type: DNS_TYPE.SRV, rdata: rdataSrv(631, 'x.local') },
      { name: 'Front Desk Copier._ipp._tcp.local', type: DNS_TYPE.TXT, rdata: rdataTxt(['ty=EPSON PX-M791FT']) },
      { name: 'x.local', type: DNS_TYPE.A, rdata: rdataA('10.0.0.4') },
    ]);
    expect(aggregate(recordsOf(named))[0]?.label).toBe('EPSON PX-M791FT');
  });

  it('is stable across runs (the list is read aloud on site)', () => {
    const once = aggregate(recordsOf(epsonResponse()));
    const twice = aggregate(recordsOf(epsonResponse()));
    expect(once).toEqual(twice);
  });

  it('survives a duplicate announcement without listing the machine twice', () => {
    // 機器は同じ応答を数回投げる（RFC 6762 の再送）
    expect(aggregate(recordsOf(epsonResponse(), epsonResponse()))).toHaveLength(1);
  });

  /**
   * 🔴 <b>実機で捕まえた欠陥の護り。</b> 1 通しか投げない実装は、同型の網での実測で
   * 3 回中 1 回「0 台」になった（応答側が 1 秒以内の同じ問い合わせを重複として黙るため・
   * RFC 6762 §7.3）。導入器は 1 回しか走らないので、取りこぼすと現場は
   * 「見つかりません」を見て WIA へ倒し、<b>間違った設定のまま完了する</b>。
   * 再送を入れて 8/8 になった。
   */
  describe('query retransmission (実機で 3 回中 1 回落ちていた)', () => {
    it('sends more than once', () => {
      expect(QUERY_AT_MS.length).toBeGreaterThan(0);
    });

    it('spaces the retries at least 1s apart, or the responder stays silent', () => {
      // 1 秒未満に詰めると重複抑止に当たり、再送した意味が丸ごと消える
      for (const at of QUERY_AT_MS) expect(at).toBeGreaterThanOrEqual(1000);
    });

    it('fits every retry inside the default wait window', () => {
      // 待ち時間より後ろに置いた再送は 1 通も飛ばない（在るつもりで無い）
      for (const at of QUERY_AT_MS) expect(at).toBeLessThan(DEFAULT_WAIT_MS);
    });
  });

  describe('TXT parsing', () => {
    it('is case-insensitive on keys (機種で ty と TY が混ざる)', () => {
      expect(parseTxt(['TY=EPSON', 'RS=eSCL'])).toEqual({ ty: 'EPSON', rs: 'eSCL' });
    });

    it('keeps a value that itself contains =', () => {
      expect(parseTxt(['adminurl=http://x/?a=b'])).toEqual({ adminurl: 'http://x/?a=b' });
    });

    it('treats a bare entry as a flag', () => {
      expect(parseTxt(['mopria'])).toEqual({ mopria: '' });
    });

    it('handles no TXT at all', () => {
      expect(parseTxt(undefined)).toEqual({});
    });
  });
});
