/** 速度目標（設計 §速度目標）の実測。dev では vite の /__metrics へ送り logs/metrics.jsonl に残す */
export function report(name: string, ms: number, extra: Record<string, unknown> = {}): void {
  const rec = { name, ms: Math.round(ms * 10) / 10, at: new Date().toISOString(), host: hostName(), ...extra };
  console.info('[metric]', rec);
  // 実測用ビルド（VITE_METRIC_BEACON=1）だけ: Excel の中では console が見えないので /api の転送ログに残す。普段のビルドでは何もしない
  if (import.meta.env.VITE_METRIC_BEACON) {
    try { void fetch(`/api/__metric?n=${encodeURIComponent(name)}&ms=${rec.ms}&x=${encodeURIComponent(JSON.stringify(extra))}`, { keepalive: true }); } catch { /* 計測は営業を止めない */ }
  }
  if (!import.meta.env.DEV) return;
  try {
    void fetch('/__metrics', { method: 'POST', body: JSON.stringify(rec), keepalive: true });
  } catch {
    /* 計測は営業を止めない */
  }
}

function hostName(): string {
  try {
    const d = (globalThis as any).Office?.context?.diagnostics;
    return d ? `${d.host}/${d.platform}/${d.version}` : 'browser';
  } catch {
    return 'browser';
  }
}
