import type { Deadline } from '../jobs/deadline';
import type { DeviceConfigurationValidation } from '../deviceConfiguration';

/**
 * スキャン経路の抽象。eSCL と WIA の両方がこれを満たすので、
 * `runner.ts` はどちらが動いているかを知らずに書ける（＝ハードウェア無しで試験できる）。
 */

export interface ScanRequest {
  jobId: number;
  /** 実際に使う解像度。再スキャン時は SCAN_FALLBACK_DPI が入る。 */
  dpi: number;
  /** WIA はここへ直接書く。eSCL は記憶上に受けるので使わない。 */
  outPath: string;
  deadline: Deadline;
}

export interface ScanResult {
  data: Buffer;
  mime: string;
  /**
   * この画像が乗っていた原稿台の幅(mm)。申告する機器（eSCL の `MaxWidth`）だけが載せる。
   * 領域を無視する機種で札を切り出すとき、`画像の幅px / この値` が px/mm になる
   * ＝ 機器ごとの校正が要らない。
   */
  platenWidthMm?: number;
  /** ログ用の補足（ドライバの読み戻し値など）。個人情報を入れないこと。 */
  info?: Record<string, unknown>;
}

export interface HealthResult {
  ok: boolean;
  /** 個人情報を含まない短い理由。ERROR 申告のときに poll へは載せない（ログのみ）。 */
  detail?: string;
  model?: string;
}

export interface HealthCheckOptions {
  /**
   * 高い確認（WIA の機器列挙 = PowerShell 起動）を省く。
   * job の最中に true で渡る — 同じ機器へ 2 つの WIA セッションを開かせないため。
   */
  skipExpensive?: boolean;
}

export interface ScannerBackend {
  readonly name: 'escl' | 'wia';
  healthCheck(opts?: HealthCheckOptions): Promise<HealthResult>;
  /** 原稿を読まずに、指定DPIとカラー走査を受け付けるか確認する。 */
  validateConfiguration?(): Promise<DeviceConfigurationValidation>;
  scan(req: ScanRequest): Promise<ScanResult>;
}
