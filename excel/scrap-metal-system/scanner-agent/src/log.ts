import nodeFs from 'node:fs';
import path from 'node:path';
import type { LogLevel } from './config';

/**
 * JSON-lines のログ。日付でファイルを分け、保持日数を過ぎたものを消す。依存ゼロ。
 *
 * pino / pino-roll を使わない理由: pino-roll は **worker thread の transport** で動く。
 * Windows サービスが止まるとき、worker thread の書き込みは黙って落ちる。
 * 無人 PC で唯一の手掛かりがログなので、同期書き込みのほうが正しい工学的選択。
 *
 * 2つの防御:
 *   - `redact` に渡した文字列（＝共有鍵）はどこに現れても伏せる
 *   - `customerName` 系のフィールドは**呼び出し側が渡しても捨てる**（5.3）
 */

export interface LogFs {
  mkdirSync(p: string, opts: { recursive: true }): void;
  appendFileSync(p: string, data: string): void;
  readdirSync(p: string): string[];
  unlinkSync(p: string): void;
}

export interface LoggerOptions {
  dir: string;
  level: LogLevel;
  retentionDays: number;
  redact: string[];
  now?: () => Date;
  fs?: LogFs;
  /** 既定は stdout。NSSM がこちらを別ファイルに拾う。 */
  mirror?: (line: string) => void;
}

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
  /** 保持日数を過ぎたログを消す。起動時と日付が変わったときに呼ぶ。 */
  prune(): void;
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** 個人情報が載りうるので、名前が来ても記録しない。 */
const DENY_FIELDS = new Set(['customername', 'customer_name', 'name', 'address', 'birthdate', 'docno']);

const FILE_PREFIX = 'agent-';
const FILE_SUFFIX = '.log';

/**
 * ログを画面（標準出力）へも写すか。
 *
 * 🔴 Windows の見える窓（ログオン時のタスクで node が開く黒い窓）へは写さない。
 * 窓の中をクリックすると「簡易編集モード」の選択が始まり、選択中は窓への書き込みが止まる。
 * node の画面書き込みは同期なので、次の 1 行を書こうとした所で<b>代理ごと止まる</b>（poll も印刷も）。
 * ログはファイルに全部あるので、窓へ写さなくても失うものは無い。
 * NSSM（サービス）は標準出力がファイルなので従来どおり写す。手元で画面に出したいときは LOG_CONSOLE=1。
 */
export function consoleMirrorWanted(platform: string, stdoutIsTTY: boolean, env: Readonly<Record<string, string | undefined>>): boolean {
  if (env.LOG_CONSOLE === '1') return true;
  return !(platform === 'win32' && stdoutIsTTY);
}

/**
 * 🔴 標準出力・標準エラーへの書き込み失敗で代理を落とさない。
 * 2026-10-15 15:36 事務所 PC 実測: 窓を隠して起動した代理で、伝票の描画中に PDF.js が console.warn を書き、
 * 読み手の居ない出力先へ `write EPIPE` → uncaughtException → exit(1)。タスクは起こし直さず、代理が消えた。
 * 画面への出力は飾り（ログはファイルに全部ある）なので、出力先が壊れたら黙って捨てる。
 */
export function guardStdio(streams: ReadonlyArray<Pick<NodeJS.EventEmitter, 'on'>>): void {
  for (const s of streams) s.on('error', () => { /* 出力先が無い・壊れた —— 捨てる */ });
}

export function createLogger(opts: LoggerOptions): Logger {
  const fs = opts.fs ?? (nodeFs as unknown as LogFs);
  const now = opts.now ?? (() => new Date());
  const mirror = opts.mirror ?? ((line: string) => process.stdout.write(line + '\n'));
  const min = ORDER[opts.level];
  const secrets = opts.redact.filter((s) => s.length >= 4);

  let dirReady = false;
  let lastFile = '';
  function ensureDir(): void {
    if (dirReady) return;
    fs.mkdirSync(opts.dir, { recursive: true });
    dirReady = true;
  }

  function scrub(value: unknown, seen: WeakSet<object>): unknown {
    if (typeof value === 'string') return redact(value);
    if (value instanceof Error) return { message: redact(value.message), stack: redact(value.stack ?? '') };
    if (value === null || typeof value !== 'object') return value;
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    if (Array.isArray(value)) return value.map((v) => scrub(v, seen));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (DENY_FIELDS.has(k.toLowerCase())) continue;
      out[k] = scrub(v, seen);
    }
    return out;
  }

  function redact(s: string): string {
    let out = s;
    for (const secret of secrets) out = out.split(secret).join('***');
    return out;
  }

  function write(level: LogLevel, msg: string, fields?: LogFields): void {
    if (ORDER[level] < min) return;
    let line: string;
    try {
      const body = scrub({ ...(fields ?? {}) }, new WeakSet()) as Record<string, unknown>;
      line = JSON.stringify({ ts: now().toISOString(), level, msg: redact(msg), ...body });
    } catch {
      line = JSON.stringify({ ts: now().toISOString(), level, msg: redact(msg), fieldsError: true });
    }
    try {
      mirror(line);
    } catch {
      /* stdout が閉じていても本体は止めない */
    }
    try {
      ensureDir();
      const file = fileFor(opts.dir, now());
      // 日付が変わった ＝ 新しいファイルへ移る瞬間。ここで古い分を捨てる。
      // 起動時にしか掃除しないと、営業時間中つけっぱなしの PC では
      // **一度も掃除されない**（このプロセスは何週間も動き続ける）。
      if (lastFile !== '' && lastFile !== file) {
        self.prune();
      }
      lastFile = file;
      fs.appendFileSync(file, line + '\n');
    } catch {
      // ログが書けないことでエージェントを止めない。stdout 側には出ている。
    }
  }

  const self: Logger = {
    debug: (m, f) => write('debug', m, f),
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f),
    prune() {
      try {
        ensureDir();
        const cutoff = now().getTime() - opts.retentionDays * 86_400_000;
        for (const name of fs.readdirSync(opts.dir)) {
          if (!name.startsWith(FILE_PREFIX) || !name.endsWith(FILE_SUFFIX)) continue;
          const stamp = name.slice(FILE_PREFIX.length, name.length - FILE_SUFFIX.length);
          const at = Date.parse(`${stamp}T00:00:00Z`);
          if (Number.isFinite(at) && at < cutoff) fs.unlinkSync(path.join(opts.dir, name));
        }
      } catch {
        /* 消せなくても稼働は続ける */
      }
    },
  };
  return self;
}

function fileFor(dir: string, at: Date): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, '0');
  const d = String(at.getDate()).padStart(2, '0');
  return path.join(dir, `${FILE_PREFIX}${y}-${m}-${d}${FILE_SUFFIX}`);
}
