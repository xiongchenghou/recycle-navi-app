/** 設定変更時の無人能力確認。個人情報や接続先は detail に入れない。 */
export type DeviceConfigurationValidation =
  | { ok: true }
  | { ok: false; code: string; detail: string };
