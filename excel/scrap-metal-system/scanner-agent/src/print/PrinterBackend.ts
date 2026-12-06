import type { DocumentSide } from '../api/types';
import type { Deadline } from '../jobs/deadline';
import type { DeviceConfigurationValidation } from '../deviceConfiguration';

/**
 * 紙のコピーを出す経路の抽象。
 *
 * 🔴 **print は job を失敗させない。** 画像の保管が本体で、紙は副産物。
 * だから失敗は例外ではなく `{printed:false, printError}` として返る。
 * （runner 側は例外も捕まえるが、それは最後の砦であって通常経路ではない）
 *
 * 🔴 **`printCopy:false` のときは backend を呼ばない。** その場合の戻りは
 * `{printed:false}` で **`printError` キーを持たない** — 「失敗した」と
 * 「頼まれていない」を前端が `printError != null` で見分けるため。
 */

export interface PrintRequest {
  jobId: number;
  side: DocumentSide;
  /** スキャンした画像そのもの。 */
  data: Buffer;
  mime: string;
  /** 同じ画像のファイル版。Windows 印刷経路はこちらを使う。 */
  imagePath: string;
  deadline: Deadline;
}

export interface PrintOutcome {
  printed: boolean;
  printError?: string;
}

export interface PrinterBackend {
  readonly name: 'ipp' | 'windows' | 'none';
  /** 紙を出さずに、設定した色モードを受け付けるか確認する。 */
  validateConfiguration?(): Promise<DeviceConfigurationValidation>;
  print(req: PrintRequest): Promise<PrintOutcome>;
}

/** PRINT_BACKEND=none。頼まれても出せないことを黙らずに伝える。 */
export const disabledPrinter: PrinterBackend = {
  name: 'none',
  validateConfiguration: async () => ({ ok: true }),
  print: async () => ({ printed: false, printError: 'print backend disabled (PRINT_BACKEND=none)' }),
};
