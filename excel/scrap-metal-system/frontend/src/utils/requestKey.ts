/**
 * 保存の冪等キー（M3/V21）。
 *
 * タブが伝票の新規保存を初めて試みるときに発行し、保存が成功するまで
 * 同じ値で再送する。瞬断・後端再起動で「サーバーは保存済み・ブラウザはエラー」に
 * なっても、再送は後端で同じ伝票に引き当てられ、2枚目の番号を焼かない。
 *
 * 成功したら破棄する（markTabSaved が null に戻す）— 次の新しい伝票は新しいキー。
 */
export function newClientRequestKey(): string {
  // crypto.randomUUID は https / localhost（secure context）で利用可能。
  // 万一使えない環境（社内 http 直アクセス等）でも保存を止めないためのフォールバック付き。
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
