import os from 'node:os';
import { ApiError, type AgentConfig, type HeartbeatResult, type ModuleStatus, type StoreApi } from './api';
import { ALL_MODULES, decidePrintScan, heartbeatStale, IMPLEMENTED_MODULES, type ModuleState } from './decide';
import type { KeyStore } from './keyStore';
import type { LegacyState } from './legacy';
import { buildScannerEnv, type PrintScanRunner } from './printScan';
import type { StorePaths } from './paths';
import type { AppSettings } from './settings';

/**
 * 店舗アプリの守護の本体（第 2 期・大王 2026-11-11 裁定 269〔仮番〕）。
 *
 * <ol>
 *   <li>鍵が無い → 登録の顔（本機の画面で 6 桁を打つ）</li>
 *   <li>鍵がある → 心跳。版が変わったら設定を取り直す。サーバーが ACTIVE と言ったモジュールだけ動かす</li>
 *   <li>鍵が効かない（401＝作廃・別の PC へ移された）→ 鍵を捨てて全部止め、登録の顔へ戻る</li>
 *   <li>サーバーに届かない → 45 秒（租約の長さ）を過ぎたら子を止める。届けば戻す</li>
 * </ol>
 */
export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
}

export interface DaemonDeps {
  api: StoreApi;
  keys: KeyStore;
  runner: PrintScanRunner;
  paths: StorePaths;
  settings: AppSettings;
  version: string;
  legacy: () => Promise<LegacyState>;
  log: Logger;
  now?: () => number;
  hostname?: () => string;
}

export interface DaemonView {
  enrolled: boolean;
  terminalName: string | null;
  lastHeartbeatAt: number | null;
  lastError: string | null;
  modules: Record<string, { state: ModuleState; message?: string }>;
}

export class StoreDaemon {
  private key: string | null = null;
  private config: AgentConfig | null = null;
  private heartbeat: HeartbeatResult | null = null;
  private lastOkAt: number | null = null;
  private lastError: string | null = null;
  private moduleStates: DaemonView['modules'] = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private ticking = false;

  constructor(private readonly deps: DaemonDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  async boot(): Promise<void> {
    this.key = await this.deps.keys.load();
    this.deps.log.info(this.key ? '登録済みの鍵を読みました' : '未登録です（本機の画面で 6 桁を打ってください）');
    await this.tick();
  }

  view(): DaemonView {
    return {
      enrolled: this.key !== null,
      terminalName: this.config?.name ?? null,
      lastHeartbeatAt: this.lastOkAt,
      lastError: this.lastError,
      modules: { ...this.moduleStates },
    };
  }

  /** 本機の画面から 6 桁を受ける。成功したら鍵を保存してすぐ心跳 */
  async enroll(code: string): Promise<void> {
    const clean = code.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(clean)) throw new ApiError(400, '6 桁の数字を入れてください');
    const name = ((this.deps.hostname ?? os.hostname)() || 'PC').slice(0, 32);
    const r = await this.deps.api.enroll(clean, name);
    await this.deps.keys.save(r.terminalKey);
    this.key = r.terminalKey;
    this.config = null;
    this.heartbeat = null;
    this.lastError = null;
    this.deps.log.info(r.rekeyed ? `別の PC から移しました（${r.name}）` : `登録しました（${r.name}）`);
    await this.tick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.deps.runner.stop();
  }

  /** 1 回分。終わったら次を予約する */
  async tick(): Promise<void> {
    if (this.ticking || this.stopped) return;
    this.ticking = true;
    if (this.timer) clearTimeout(this.timer);
    let nextSeconds = 15;
    try {
      if (!this.key) {
        this.deps.runner.stop();
        this.moduleStates = {};
        return;
      }
      try {
        const hb = await this.deps.api.heartbeat(this.key, this.deps.version, this.statusReport());
        this.heartbeat = hb;
        this.lastOkAt = this.now();
        this.lastError = null;
        nextSeconds = hb.heartbeatSeconds > 0 ? hb.heartbeatSeconds : 15;
        if (!this.config || this.config.configRevision !== hb.configRevision) {
          this.config = await this.deps.api.config(this.key);
          this.deps.log.info(`設定を読みました（版 ${this.config.configRevision}）`);
        }
      } catch (e) {
        if (e instanceof ApiError && e.keyRejected) {
          this.deps.log.warn('鍵が効きません（停止されたか、別の PC へ移されました）。登録の顔へ戻ります');
          await this.deps.keys.clear();
          this.key = null;
          this.config = null;
          this.heartbeat = null;
          this.deps.runner.stop();
          this.moduleStates = {};
          this.lastError = 'この PC の登録は取り消されました。もう一度 6 桁で登録してください';
          return;
        }
        this.lastError = e instanceof Error ? e.message : String(e);
        this.deps.log.warn(`心跳に失敗: ${this.lastError}`);
      }
      await this.apply();
    } finally {
      this.ticking = false;
      if (!this.stopped) this.timer = setTimeout(() => { void this.tick(); }, nextSeconds * 1000);
    }
  }

  private async apply(): Promise<void> {
    const states: DaemonView['modules'] = {};
    if (heartbeatStale(this.lastOkAt, this.now())) {
      this.deps.runner.stop();
      for (const m of ALL_MODULES) states[m] = { state: 'OFFLINE', message: 'サーバーにつながりません' };
      this.moduleStates = states;
      return;
    }
    const mod = this.config?.modules.PRINT_SCAN;
    const env = mod?.enabled && this.config ? buildScannerEnv(mod.settings, {
      apiBase: this.deps.settings.apiBase,
      production: this.deps.settings.production,
      hostname: (this.deps.hostname ?? os.hostname)(),
      terminalId: this.config.terminalId,
      logDir: this.deps.paths.scannerLogDir,
      tempDir: this.deps.paths.scannerTempDir,
    }) : null;
    const decision = decidePrintScan({
      config: this.config,
      heartbeat: this.heartbeat,
      legacy: mod?.enabled ? await this.deps.legacy() : 'none',
      env,
    });
    if (decision.run && this.key && env?.ok) {
      this.deps.runner.start(env.content, this.key);
      const r = this.deps.runner;
      states.PRINT_SCAN = { state: r.state === 'STOPPED' ? 'STARTING' : r.state, ...(r.lastError ? { message: r.lastError } : {}) };
    } else {
      this.deps.runner.stop();
      if (!decision.run) states.PRINT_SCAN = { state: decision.state, ...(decision.message ? { message: decision.message } : {}) };
    }
    for (const m of ALL_MODULES) {
      if ((IMPLEMENTED_MODULES as readonly string[]).includes(m)) continue;
      states[m] = this.config?.modules[m]?.enabled
        ? { state: 'NOT_INSTALLED', message: 'この版の店舗アプリにはまだ入っていません（第 3 期）' }
        : { state: 'OFF' };
    }
    this.moduleStates = states;
  }

  private statusReport(): Record<string, ModuleStatus> {
    const out: Record<string, ModuleStatus> = {};
    for (const [m, s] of Object.entries(this.moduleStates)) out[m] = { state: s.state, ...(s.message ? { message: s.message } : {}) };
    return out;
  }
}
