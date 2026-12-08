/**
 * 演示套件（DEMO_MODE・2026-12-09）の判断。JSX に書かない（frontend.md）。
 *
 * <p>本番は後端が常に {@code {demoMode:false}} を返す＝ここの判断はどれも「出さない」になり、画面は 1 文字も変わらない。</p>
 */

/** 公開口の応答を読む。形が違えば本番扱い（false）—— 迷ったら出さない */
export function parseDemoStatus(body: unknown): boolean {
  return typeof body === 'object' && body !== null && (body as { demoMode?: unknown }).demoMode === true;
}

/** 「デモをリセット」を出すか: デモ環境で、管理者だけ（後端も ADMIN・デモ以外は 404） */
export function canSeeDemoReset(demo: boolean, role: string | null | undefined): boolean {
  return demo && role === 'ADMIN';
}

/** 「仮スキャン（デモ）」を出すか: デモ環境で、受付が走っている伝票だけ（受付の無い伝票では読ませる先が無い） */
export function canDemoTestScan(demo: boolean, sessionId: string | null | undefined): boolean {
  return demo && typeof sessionId === 'string' && sessionId.length > 0;
}

/** 確認の窓に並べる 3 行（数が 0 の行も出す —— 「消すものが無い」ことも見せる） */
export function demoResetLines(p: { slips: number; idDocuments: number; customers: number }):
  { key: 'demo.reset.slips' | 'demo.reset.docs' | 'demo.reset.customers'; count: number }[] {
  return [
    { key: 'demo.reset.slips', count: Math.max(0, p.slips | 0) },
    { key: 'demo.reset.docs', count: Math.max(0, p.idDocuments | 0) },
    { key: 'demo.reset.customers', count: Math.max(0, p.customers | 0) },
  ];
}
