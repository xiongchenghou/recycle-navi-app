import { describe, expect, it } from 'vitest';
import { buildResponse, epsonResponse, rdataA, rdataPtr, rdataSrv, rdataTxt } from './__fixtures__/dnsFixtures';
import { decodeMessage, DNS_TYPE, DnsParseError, encodeQuery, readName, writeName } from './dnsWire';

/**
 * DNS ワイヤ形式の読み書き。
 *
 * 🔴 <b>ここは網から届く信用できないバイト列を読む場所</b>なので、
 * 「正しい応答を読めるか」と同じ重さで「壊れた応答で固まらないか」を見る。
 * 常駐プロセスが無人の事務所 PC で固まると、誰も気づけない。
 */
describe('DNS wire format', () => {
  it('round-trips a name', () => {
    const buf = writeName('EPSON PX-M791FT._uscan._tcp.local');
    expect(readName(buf, 0).name).toBe('EPSON PX-M791FT._uscan._tcp.local');
  });

  it('asks for every service in one packet', () => {
    const q = encodeQuery(['_uscan._tcp.local', '_ipp._tcp.local']);
    expect(q.readUInt16BE(0)).toBe(0); // mDNS の id は 0
    expect(q.readUInt16BE(4)).toBe(2); // qdcount

    const first = readName(q, 12);
    expect(first.name).toBe('_uscan._tcp.local');
    expect(q.readUInt16BE(first.next)).toBe(DNS_TYPE.PTR);
    expect(q.readUInt16BE(first.next + 2)).toBe(1); // 既定はマルチキャスト応答
  });

  /**
   * 5353 を握れなかったときの逃げ道。QU bit を立てないと応答はマルチキャスト宛に飛び、
   * 空きポートで待っている我々には**届かない＝0 台に見える**。
   */
  it('sets the QU bit when a unicast reply is required', () => {
    const q = encodeQuery(['_ipp._tcp.local'], { unicastResponse: true });
    const first = readName(q, 12);
    expect(q.readUInt16BE(first.next + 2)).toBe(0x8001);
  });

  it('reads a real-shaped response: PTR / SRV / TXT / A', () => {
    const msg = decodeMessage(epsonResponse());
    const srv = msg.answers.find((r) => r.type === DNS_TYPE.SRV && r.name.includes('_uscan'));
    expect(srv?.srv).toEqual({ priority: 0, weight: 0, port: 80, target: 'EPSON1A2B3C.local' });

    const txt = msg.answers.find((r) => r.type === DNS_TYPE.TXT && r.name.includes('_uscan'));
    expect(txt?.txt).toContain('rs=eSCL');

    const a = msg.answers.find((r) => r.type === DNS_TYPE.A);
    expect(a?.a).toBe('192.168.1.50');
  });

  /**
   * mDNS はキャッシュフラッシュを class の最上位 bit で伝える（RFC 6762 §10.2）。
   * 落とさないと class が 0x8001 になり「IN ではない」と誤判定して、
   * **実機の A レコードを丸ごと捨てる**（＝IP が引けず「繋ぎ先不明」になる）。
   */
  it('masks the cache-flush bit out of the class', () => {
    const msg = decodeMessage(epsonResponse());
    const a = msg.answers.find((r) => r.type === DNS_TYPE.A);
    expect(a?.class).toBe(1);
  });

  it('follows a compression pointer', () => {
    // 手で組む: 名前を 1 度書き、2 つ目のレコードはそこを指すポインタで書く
    const name = writeName('printer.local');
    const header = Buffer.alloc(12);
    header.writeUInt16BE(0x8400, 2);
    header.writeUInt16BE(1, 6); // ancount = 1
    const nameAt = 12;
    const pointer = Buffer.from([0xc0, nameAt]); // 12 を指す
    const mid = Buffer.alloc(10);
    mid.writeUInt16BE(DNS_TYPE.A, 0);
    mid.writeUInt16BE(1, 2);
    mid.writeUInt32BE(120, 4);
    mid.writeUInt16BE(4, 8);
    // レコード 1 本目の名前は「実体」、その後ろにポインタを置いて読ませる
    const buf = Buffer.concat([header, name, mid, rdataA('10.0.0.9')]);

    expect(decodeMessage(buf).answers[0]?.a).toBe('10.0.0.9');
    // ポインタ単体も解ける
    expect(readName(Buffer.concat([buf, pointer]), buf.length).name).toBe('printer.local');
  });

  describe('malformed input never hangs or over-reads', () => {
    it('rejects a self-referencing compression pointer', () => {
      // 12 バイト目に「12 を指す」ポインタ = 自分自身の輪
      const buf = Buffer.concat([Buffer.alloc(12), Buffer.from([0xc0, 12])]);
      expect(() => readName(buf, 12)).toThrow(DnsParseError);
    });

    it('rejects a forward-pointing compression pointer', () => {
      // 前方を指すポインタは正当な圧縮では起こらず、輪を作る一番安い手
      const buf = Buffer.concat([Buffer.alloc(12), Buffer.from([0xc0, 20]), Buffer.alloc(8)]);
      expect(() => readName(buf, 12)).toThrow(DnsParseError);
    });

    it('rejects a label that runs past the end', () => {
      const buf = Buffer.from([200, 0x41, 0x42]); // 「200 バイト続く」と嘘をつく
      expect(() => readName(buf, 0)).toThrow(DnsParseError);
    });

    it('rejects a TXT string that lies about its length', () => {
      const bad = buildResponse([{ name: 'x.local', type: DNS_TYPE.TXT, rdata: Buffer.from([200, 0x41]) }]);
      expect(() => decodeMessage(bad)).toThrow(DnsParseError);
    });

    it('rejects an A record that is not 4 bytes', () => {
      const bad = buildResponse([{ name: 'x.local', type: DNS_TYPE.A, rdata: Buffer.from([1, 2, 3]) }]);
      expect(() => decodeMessage(bad)).toThrow(DnsParseError);
    });

    it('stops when the header claims more records than the packet holds', () => {
      const buf = buildResponse([{ name: 'x.local', type: DNS_TYPE.A, rdata: rdataA('1.2.3.4') }]);
      buf.writeUInt16BE(50, 6); // ancount を詐称
      // 落ちも固まりもせず、読めた分だけ返す
      expect(decodeMessage(buf).answers).toHaveLength(1);
    });

    it('rejects a message shorter than a header', () => {
      expect(() => decodeMessage(Buffer.alloc(4))).toThrow(DnsParseError);
    });
  });

  it('keeps records it cannot decode instead of dropping them', () => {
    // 知らない型（AAAA=28 の rdata を解いていない）でも record 自体は返す
    const buf = buildResponse([
      { name: 'x.local', type: 28, rdata: Buffer.alloc(16) },
      { name: '_ipp._tcp.local', type: DNS_TYPE.PTR, rdata: rdataPtr('p._ipp._tcp.local') },
    ]);
    const msg = decodeMessage(buf);
    expect(msg.answers).toHaveLength(2);
    expect(msg.answers[1]?.ptr).toBe('p._ipp._tcp.local');
  });

  it('reads a TXT entry that has no value', () => {
    const buf = buildResponse([{ name: 'x.local', type: DNS_TYPE.TXT, rdata: rdataTxt(['air=none', 'flag']) }]);
    expect(decodeMessage(buf).answers[0]?.txt).toEqual(['air=none', 'flag']);
  });

  it('reads an SRV with a non-default port', () => {
    const buf = buildResponse([{ name: 'x._ipp._tcp.local', type: DNS_TYPE.SRV, rdata: rdataSrv(8443, 'h.local') }]);
    expect(decodeMessage(buf).answers[0]?.srv?.port).toBe(8443);
  });
});
