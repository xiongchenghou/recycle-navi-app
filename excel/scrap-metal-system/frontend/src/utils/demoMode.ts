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

/**
 * PIN の強制設定をどう扱うか（PinGate の ① だけが読む）。
 *
 * <p>デモ環境では、PIN を持たないアカウントに <b>/set-pin を強制しない</b>（来訪者が触る前に設定画面で
 * 足止めされるため・2026-12-20 演示机验收で判明）。本番（demo=false）は従来どおり 'set-pin'。</p>
 *
 * <p>デモか否かの答えが<b>まだ来ていない</b>（null）間は 'wait'＝何も描かない。先に /set-pin へ送ると
 * 答えが来ても戻れない。待つのは PIN の無いアカウントだけ（PIN のある人・停止中は従来どおり素通り）。</p>
 *
 * @returns null＝強制設定の対象外 / 'set-pin'＝送る / 'wait'＝答え待ち / 'skip'＝デモなので送らない
 */
export function pinSetupStep(hasPin: boolean, paused: boolean, demo: boolean | null):
  null | 'set-pin' | 'wait' | 'skip' {
  if (hasPin || paused) return null;
  if (demo === null) return 'wait';
  return demo ? 'skip' : 'set-pin';
}

/**
 * デモ環境で PIN を持たない人には、守る画面でも PIN を聞かない（聞いても答えられる PIN が無い）。
 * 自分で PIN を設定した人は本番と同じく聞かれる。本番（demo≠true）は常に false。
 */
export function demoSkipsPinPrompt(hasPin: boolean, demo: boolean | null): boolean {
  return demo === true && !hasPin;
}
