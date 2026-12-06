import client from './client';
import type { CompanySettings } from '../types';

export interface CompanyNavigationDefaults {
  order: string[];
  mobileOrder: string[];
}

export type ScannerPrintColorMode = 'color' | 'monochrome';

export interface ScannerConfiguration {
  scanDpi: 200 | 300 | 600;
  printColorMode: ScannerPrintColorMode;
  version: number;
  updatedAt: string;
  agentOnline: boolean;
  agentStatus: 'READY' | 'BUSY' | 'ERROR' | null;
  agentVersion: string | null;
  scannerModel: string | null;
  remoteConfigSupported: boolean;
  appliedVersion: number | null;
  configError: string | null;
}

export interface ScannerConfigurationUpdate {
  scanDpi: ScannerConfiguration['scanDpi'];
  printColorMode: ScannerPrintColorMode;
}

/** V92: 身分証の読み取りエンジン。鍵そのものは来ない —— 有無だけ。 */
export type IdDocumentOcrProvider = 'anthropic' | 'google';

export interface IdDocumentOcrProviderConfig {
  provider: IdDocumentOcrProvider;
  /** NULL = 初期値のまま誰も切り替えていない */
  updatedAt: string | null;
  updatedBy: string | null;
  anthropicConfigured: boolean;
  googleConfigured: boolean;
  /** 画面で選ばれているモデル（V107）。NULL = 設定ファイルの既定のまま */
  model: string | null;
  /**
   * 選ばせてよいモデルの一覧。<b>後端が配る</b> ——
   * DB の CHECK ではなくアプリが持っているので、前端に写しを置くと必ずずれる。
   */
  knownModels: string[];
}

export interface IdDocumentOcrProviderUpdate {
  provider: IdDocumentOcrProvider;
  /**
   * モデル（V107）。<b>省略 = 触らない</b>、空文字 = 設定ファイルの既定へ戻す。
   * 「言及しない」と「既定へ戻す」を同じ値で表さない —— エンジンだけ変えたい便で
   * モデルが黙って戻るのを避けるため。
   */
  model?: string;
}

/**
 * 「看车牌」・F8 のナンバー読み取りモデル（V234）。選べる一覧 {@code choices} は後端が配る
 * （前端に写しを置くとずれる）。model が null＝設定ファイルの既定で、実際に使うのは effectiveModel。
 * Jackson の non_null で null は消えるので任意にしてある。
 */
export interface YardPlateReaderConfig {
  model?: string | null;
  effectiveModel: string;
  choices: string[];
  configured: boolean;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export const companySettingsApi = {
  get: () => client.get<CompanySettings>('/company-settings'),
  save: (data: CompanySettings) => client.put<CompanySettings>('/company-settings', data),
  getNavigationDefaults: () => client.get<CompanyNavigationDefaults>('/company-settings/navigation-defaults'),
  saveNavigationDefaults: (data: CompanyNavigationDefaults) =>
    client.put<CompanyNavigationDefaults>('/company-settings/navigation-defaults', data),
  getScannerConfiguration: () =>
    client.get<ScannerConfiguration>('/company-settings/scanner-configuration'),
  saveScannerConfiguration: (data: ScannerConfigurationUpdate) =>
    client.put<ScannerConfiguration>('/company-settings/scanner-configuration', data),
  getIdDocumentOcrProvider: () =>
    client.get<IdDocumentOcrProviderConfig>('/company-settings/id-document-ocr-provider'),
  saveIdDocumentOcrProvider: (data: IdDocumentOcrProviderUpdate) =>
    client.put<IdDocumentOcrProviderConfig>('/company-settings/id-document-ocr-provider', data),
  getYardPlateReader: () =>
    client.get<YardPlateReaderConfig>('/company-settings/yard-plate-reader'),
  saveYardPlateReader: (data: { model: string }) =>
    client.put<YardPlateReaderConfig>('/company-settings/yard-plate-reader', data),
  getMonthlyTarget: (month: string) =>
    client.get<MonthlyPurchaseTarget>('/company-settings/monthly-target', { params: { month } }),
  saveMonthlyTarget: (data: { month: string; purchaseAmount: number | null }) =>
    client.put<MonthlyPurchaseTarget>('/company-settings/monthly-target', data),
};

/** 月ごとの仕入目標（V174・日報メールの進み % に使う）。purchaseAmount が null＝未設定。 */
export interface MonthlyPurchaseTarget {
  month: string;
  purchaseAmount?: number | null;
  updatedBy?: string | null;
  updatedAt?: string | null;
}
