import dgram from 'node:dgram';
import { decodeMessage, DNS_TYPE, encodeQuery, type DnsRecord } from './dnsWire';

/**
 * 網の中から複合機を探す（mDNS / DNS-SD）。
 *
 * <h2>なぜ代理側でやるのか</h2>
 * <p>板の §5.5 の結論そのままです ——<b>ブラウザからは作れません</b>。
 * 網内へ mDNS を投げる手段が無く、HTTPS のページから `http://192.168.x.x` は
 * 混在コンテンツで遮断され、通っても CORS で応答を読めない。だから探索は
 * 事務所の PC 側（＝ここ）で走らせ、画面は結果を「見る」側を持ちます。</p>
 *
 * <h2>この層の分け方</h2>
 * <ul>
 *   <li>{@link aggregate} … <b>純関数</b>。届いたレコードを「人が選べる 1 台」へ畳む。
 *       実機が無くても完全に検証できるので、判断はすべてこちら側に置いてある</li>
 *   <li>{@link discover} … ソケットを開くだけの薄い殻。<b>実機が無いと検証できない</b></li>
 * </ul>
 *
 * ⚠️ <b>自動で決めないこと。</b> 見つかった中から選ぶのは人です
 * （板 §5.5 の 2 番）。隣の事務所の複合機を掴む事故は、探索の精度では防げません。
 */

/** DNS-SD のサービス名。`s` 付きは TLS 版。 */
export const SERVICE_TYPES = {
  uscan: '_uscan._tcp.local',
  uscans: '_uscans._tcp.local',
  ipp: '_ipp._tcp.local',
  ipps: '_ipps._tcp.local',
} as const;

export type ServiceKind = keyof typeof SERVICE_TYPES;

export interface DiscoveredService {
  kind: ServiceKind;
  /** 機器が名乗る表示名（例: `EPSON PX-M791FT`）。 */
  instance: string;
  /** SRV の指す名前（例: `EPSON1A2B3C.local`）。 */
  host: string;
  port: number;
  /** A レコードで引けた IPv4。引けなければ undefined。 */
  address?: string;
  /** TXT の `ty`（機種名）。 */
  model?: string;
  /** TXT の `rs`（資源パス。eSCL なら大抵 `eSCL`、IPP なら `ipp/print`）。 */
  resourcePath?: string;
}

/** 人が 1 つ選ぶための単位。同じ機械の scan と print をまとめてある。 */
export interface DiscoveredMachine {
  /** 同一機の判定キー。IP が引けていればそれ、無ければ SRV の host 名。 */
  key: string;
  /** 画面と一覧に出す名前。 */
  label: string;
  address?: string;
  /** `SCANNER_URL` にそのまま書ける形（末尾スラッシュも `/eSCL` も付けない）。 */
  scannerUrl?: string;
  /** `PRINTER_IPP_URL` にそのまま書ける形。 */
  printerIppUrl?: string;
  services: DiscoveredService[];
}

export const DEFAULT_WAIT_MS = 3000;

export interface DiscoverOptions {
  /** 応答を待つ時間。既定 3 秒（機器は 1 秒以内に返すが、混んだ網では遅れる）。 */
  waitMs?: number;
  /** 探すサービス。既定は 4 種すべて。 */
  kinds?: ServiceKind[];
}

/** TXT の `key=value` を辞書へ。`=` の無い項目は値なしの旗として空文字で持つ。 */
export function parseTxt(txt: string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of txt ?? []) {
    const eq = entry.indexOf('=');
    // 鍵は大小を区別しない（RFC 6763 §6.4）。機種によって `ty` と `TY` が混ざる。
    if (eq < 0) out[entry.toLowerCase()] = '';
    else out[entry.slice(0, eq).toLowerCase()] = entry.slice(eq + 1);
  }
  return out;
}

function kindOf(serviceName: string): ServiceKind | undefined {
  for (const [kind, name] of Object.entries(SERVICE_TYPES)) {
    if (serviceName === name) return kind as ServiceKind;
  }
  return undefined;
}

/** `EPSON PX-M791FT._uscan._tcp.local` → `EPSON PX-M791FT` */
function instanceOf(fqdn: string, serviceName: string): string | undefined {
  const suffix = `.${serviceName}`;
  if (!fqdn.endsWith(suffix)) return undefined;
  const head = fqdn.slice(0, -suffix.length);
  return head.length > 0 ? head : undefined;
}

/**
 * 届いたレコードを「人が選べる 1 台」へ畳む。**純関数**。
 *
 * <p>⚠️ 機種によって SRV / TXT / A を answer に入れるものと additional に入れるものが
 * あるので、{@link decodeMessage} の時点で区別せず 1 本にしてある。ここでも区別しない。</p>
 *
 * <p>⚠️ <b>SRV が無いサービスは捨てる。</b> PTR だけ返して SRV を別便で送る機種があり、
 * その状態で一覧へ出すと「名前は出るが繋ぎ先が無い」行になる —— 現場では
 * 「選んだのに動かない」に化けるので、繋ぎ先が判っているものだけ見せる。</p>
 */
export function aggregate(records: DnsRecord[]): DiscoveredMachine[] {
  // ① instance 名 → どのサービスか
  const ptrs = new Map<string, ServiceKind>();
  for (const r of records) {
    if (r.type !== DNS_TYPE.PTR || !r.ptr) continue;
    const kind = kindOf(r.name);
    if (kind) ptrs.set(r.ptr, kind);
  }

  // ② 名前 → A（機種が複数の IP を持つことがあるので最初の 1 つを採る）
  const addresses = new Map<string, string>();
  for (const r of records) {
    if (r.type === DNS_TYPE.A && r.a && !addresses.has(r.name)) addresses.set(r.name, r.a);
  }

  // ③ instance 名 → TXT
  const txts = new Map<string, Record<string, string>>();
  for (const r of records) {
    if (r.type === DNS_TYPE.TXT && r.txt) txts.set(r.name, parseTxt(r.txt));
  }

  const services: DiscoveredService[] = [];
  for (const r of records) {
    if (r.type !== DNS_TYPE.SRV || !r.srv) continue;

    // PTR が来ていなくても、名前の尻尾からサービス種別は判る
    //（PTR を落とした応答でも拾えるように、こちらを主にする）
    let kind = ptrs.get(r.name);
    let instance: string | undefined;
    if (kind) {
      instance = instanceOf(r.name, SERVICE_TYPES[kind]);
    } else {
      for (const [k, name] of Object.entries(SERVICE_TYPES)) {
        const got = instanceOf(r.name, name);
        if (got !== undefined) {
          kind = k as ServiceKind;
          instance = got;
          break;
        }
      }
    }
    if (!kind || instance === undefined) continue;

    const txt = txts.get(r.name) ?? {};
    const address = addresses.get(r.srv.target);
    const model = txt['ty'];
    const resourcePath = txt['rs'];

    services.push({
      kind,
      instance,
      host: r.srv.target,
      port: r.srv.port,
      ...(address === undefined ? {} : { address }),
      ...(model === undefined || model === '' ? {} : { model }),
      ...(resourcePath === undefined || resourcePath === '' ? {} : { resourcePath }),
    });
  }

  // ④ 同じ機械の scan と print をまとめる
  const machines = new Map<string, DiscoveredMachine>();
  for (const s of services) {
    const key = s.address ?? s.host;
    const existing = machines.get(key);
    const machine: DiscoveredMachine = existing ?? {
      key,
      label: s.model ?? s.instance,
      ...(s.address === undefined ? {} : { address: s.address }),
      services: [],
    };
    machine.services.push(s);

    // 表示名は「機種名 > 名乗り」。機種名のほうが現場の呼び名に近い。
    if (s.model && machine.label !== s.model) machine.label = s.model;

    const target = s.address ?? s.host;
    if ((s.kind === 'uscan' || s.kind === 'uscans') && machine.scannerUrl === undefined) {
      // ⚠️ `SCANNER_URL` は「末尾のスラッシュも /eSCL も付けない」約束（.env.example）。
      //    資源パスは代理側が組み立てるので、ここでは origin だけを渡す。
      const scheme = s.kind === 'uscans' ? 'https' : 'http';
      const port = (scheme === 'http' && s.port === 80) || (scheme === 'https' && s.port === 443)
        ? ''
        : `:${s.port}`;
      machine.scannerUrl = `${scheme}://${target}${port}`;
    }
    if ((s.kind === 'ipp' || s.kind === 'ipps') && machine.printerIppUrl === undefined) {
      const scheme = s.kind === 'ipps' ? 'ipps' : 'ipp';
      // rs が無い機種は `ipp/print` が事実上の既定。
      const path = (s.resourcePath ?? 'ipp/print').replace(/^\/+/, '');
      machine.printerIppUrl = `${scheme}://${target}:${s.port}/${path}`;
    }

    machines.set(key, machine);
  }

  // 並びを決めておく（現場で読み上げる一覧なので、実行ごとに順が変わると照合できない）
  return [...machines.values()].sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
}

const MDNS_ADDRESS = '224.0.0.251';
const MDNS_PORT = 5353;

/**
 * 最初の 1 通に加えて、この時点でも投げ直す（ミリ秒）。
 *
 * 🔴 <b>1 秒以上あける</b>のが肝。mDNS の応答側は<b>1 秒以内の同じ問い合わせ</b>を
 * 重複とみなして黙る（RFC 6762 §7.3）ので、間隔を詰めると再送した意味が消える。
 * 既定の待ち 3 秒に対して 1.0s / 2.0s の 2 回 ＝ 合計 3 通。
 */
export const QUERY_AT_MS = [1000, 2000];

/**
 * 探索が<b>どう動いたか</b>の記録。
 *
 * 🔴 <b>0 件には 4 通りの意味があり、件数では見分けがつきません</b>
 * （網に機器が無い／ファイアウォールがマルチキャストを落とした／ポートを握れなかった／
 * そもそも投げていない）。事務所で初めて走らせる人に「0 件でした」だけを見せると、
 * 次に何をすればいいか分かりません。だから<b>何秒・どの口から・何通投げて・何が返ったか</b>
 * を必ず持ち帰る。
 */
export interface DiscoverReport {
  machines: DiscoveredMachine[];
  /** 実際に待った時間。 */
  waitedMs: number;
  /** 投げた問い合わせの数（再送を含む）。0 なら 1 通も出ていない。 */
  queriesSent: number;
  /** 掴めた口。`undefined` は<b>どの口も開けなかった</b>（権限・他プロセス）。 */
  boundPort?: number;
  /** 5353 を握れず、空きポート + QU bit の逃げ道を使ったか。 */
  usedUnicastFallback: boolean;
  /** 届いたパケット数。0 なら「誰も答えていない」。 */
  packetsReceived: number;
  /** 読めたレコード数。 */
  recordsDecoded: number;
  /** 読めなかったパケット数（壊れた応答）。 */
  decodeFailures: number;
}

/**
 * 網へ問い合わせて、返ってきたものを畳んで返す。
 *
 * ⚠️ <b>実機が無いと検証できない層です。</b> ここが行うのは
 * 「ソケットを開く・投げる・待つ」だけで、判断は {@link aggregate} に置いてあります。
 *
 * <p>5353 に bind するのは、多くの機種が<b>マルチキャストで</b>返すため。
 * Windows で Bonjour（mDNSResponder）が同じ口を握っていることがあるので
 * `reuseAddr` を付け、それでも駄目なら**空きポートへ落ちて**ユニキャスト応答だけでも拾う
 * —— 0 台で終わるより、拾える機種だけでも出したほうが現場は進む。</p>
 */
export async function discover(opts: DiscoverOptions = {}): Promise<DiscoverReport> {
  const waitMs = opts.waitMs ?? DEFAULT_WAIT_MS;
  const kinds = opts.kinds ?? (Object.keys(SERVICE_TYPES) as ServiceKind[]);
  const names = kinds.map((k) => SERVICE_TYPES[k]);

  const records: DnsRecord[] = [];
  const started = Date.now();

  // 5353 を握れれば本命（機器はマルチキャストで返すので、これが一番よく拾える）。
  // 握れなければ空きポート + QU bit の逃げ道へ。**0 台で終わるより拾えるだけ拾う。**
  let stats = await listen({ port: MDNS_PORT, unicast: false, names, waitMs, records });
  let usedUnicastFallback = false;
  if (!stats.bound) {
    usedUnicastFallback = true;
    const fallback = await listen({ port: 0, unicast: true, names, waitMs, records });
    stats = { ...fallback, packets: stats.packets + fallback.packets };
  }

  return {
    machines: aggregate(records),
    waitedMs: Date.now() - started,
    queriesSent: stats.queriesSent,
    ...(stats.boundPort === undefined ? {} : { boundPort: stats.boundPort }),
    usedUnicastFallback,
    packetsReceived: stats.packets,
    recordsDecoded: records.length,
    decodeFailures: stats.decodeFailures,
  };
}

interface ListenStats {
  bound: boolean;
  boundPort?: number;
  queriesSent: number;
  packets: number;
  decodeFailures: number;
}

/**
 * 問い合わせを投げて待つ。
 *
 * 🔴 <b>1 回では取りこぼします（実測）。</b> 事務所と同型の網で 3 回試して
 * 1 台 / <b>0 台</b> / 1 台 —— mDNS の応答側は<b>同じ問い合わせへの重複応答を
 * 抑止する</b>（RFC 6762 §7.3）うえ、UDP なので単純に落ちもする。
 * 導入器は<b>1 回しか走らない</b>ので、ここで取りこぼすと現場は
 * 「見つかりません」を見て WIA へ倒し、<b>間違った設定のまま完了してしまう</b>。
 * だから待っている間に {@link QUERY_AT_MS} の時点で投げ直す（RFC 6762 §5.2 の再送）。
 *
 * @returns どう動いたか。`bound` が false なら呼び出し側が別のやり方を試す。
 */
function listen(args: {
  port: number;
  unicast: boolean;
  names: string[];
  waitMs: number;
  records: DnsRecord[];
}): Promise<ListenStats> {
  return new Promise<ListenStats>((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let bound = false;
    let done = false;
    let boundPort: number | undefined;
    let queriesSent = 0;
    let packets = 0;
    let decodeFailures = 0;

    const finish = () => {
      if (done) return;
      done = true;
      try {
        socket.close();
      } catch {
        /* 既に閉じている */
      }
      resolve({
        bound,
        ...(boundPort === undefined ? {} : { boundPort }),
        queriesSent,
        packets,
        decodeFailures,
      });
    };

    socket.on('message', (msg) => {
      packets++;
      try {
        // 🔴 網から来た信用できないバイト列。壊れていても**探索ごと落とさない**
        //    （1 台の壊れた機器が、他の機器を全部見えなくするのを防ぐ）。
        args.records.push(...decodeMessage(msg).answers);
      } catch {
        // 数える。黙って捨てると「壊れた機器が居る」ことが誰にも見えない。
        decodeFailures++;
      }
    });

    // bind に失敗（5353 を Bonjour が握っている等）したらここへ来る。
    // 例外にせず「駄目だった」を返し、呼び出し側に逃げ道を選ばせる。
    socket.on('error', () => finish());

    socket.bind(args.port, () => {
      bound = true;
      try {
        boundPort = socket.address().port;
      } catch {
        /* 取れなくても致命ではない */
      }
      try {
        socket.addMembership(MDNS_ADDRESS);
      } catch {
        /* 参加できなくても（QU bit を立てていれば）ユニキャスト応答は拾える */
      }

      const query = encodeQuery(args.names, { unicastResponse: args.unicast });
      const send = () => {
        if (done) return;
        queriesSent++;
        // 送信できない状態（網が落ちた等）でも探索ごと落とさない。
        socket.send(query, MDNS_PORT, MDNS_ADDRESS, () => undefined);
      };
      send();
      for (const at of QUERY_AT_MS) {
        if (at < args.waitMs) setTimeout(send, at).unref();
      }

      setTimeout(() => finish(), args.waitMs).unref();
    });
  });
}
