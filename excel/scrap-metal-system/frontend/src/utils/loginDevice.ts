/**
 * この端末の目印（ログインの締め出しを「この端末だけ」にするため・大王 2026-11-16 問答卡「全按推荐」②）。
 *
 * <p>秘密ではない乱数。店の端末は全部同じ出口 IP なので、IP だけでは端末を分けられない。
 * 作り直されても後端は ID 全体の 20 回で止めるので、ここを守りにはしていない。
 * 形は後端 {@code LoginLockService.DEVICE_ID} と同じ（英数・_・- の 8〜64 字）。</p>
 */
const KEY = 'login_device_id';
const SHAPE = /^[A-Za-z0-9_-]{8,64}$/;

let memo: string | null = null;

function makeId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // 下へ落ちる
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export function loginDeviceId(): string {
  if (memo) return memo;
  try {
    const stored = localStorage.getItem(KEY);
    if (stored && SHAPE.test(stored)) {
      memo = stored;
      return stored;
    }
  } catch {
    // 私的窓など。この画面が開いている間だけの目印で続ける
  }
  const id = makeId();
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // 同上
  }
  memo = id;
  return id;
}

/** 試験用 */
export function resetLoginDeviceIdMemoForTest(): void {
  memo = null;
}
