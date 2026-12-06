/**
 * iPad の証件読み取りの非同期の芯（1.3 分診 e・2026-09-26）。
 *
 * <h2>🔴 読み終えた時点で受付が替わっていたら、何も渡さない</h2>
 *
 * <p>読み取りは最長 48 秒待つ（{@code READING_TIMEOUT_MS}）。その間に PC が取り消して次の客を
 * 同じ iPad へ送ると、画面は新しい客へ切り替わる（受付切替の効果が途中経過を全部捨てる）。
 * 以前は<b>遅れて戻った前の客の読み取り</b>が、その後で新しい客の確認頁へ氏名・住所を書き、
 * 写しの番号（{@code expectedIntakeId}）を前の客のもので上書きしていた —— 新しい客の読みは
 * 「別の写し」として捨てられ、客が「確認」を押すと前の客の申告が新しい受付に載る。</p>
 *
 * <p>だから<b>受付を確かめる所を 1 か所にまとめる</b>: 写しの番号を渡す時・結果を返す時・失敗を返す時。
 * 頁は {@code STALE} なら何もしない。判断をここ（純関数）に置くのは、4,000 行の頁に描画試験が無いから。</p>
 */
export type CounterIdReadOutcome<Doc, Reading> =
  /** 読み終えた時点で受付が替わっていた（または頁が閉じた）。何も書かない */
  | { kind: 'STALE' }
  /** 模擬の読み取り（実機の無い机） */
  | { kind: 'FAKE'; doc: Doc }
  /**
   * 証件が映っていない・切り抜けない（置き直し）。頁の出口は同じだが、原因は分けて残す
   * （2026-10-17 1.1 依頼: 「撮れなかった」のか「撮れたが札が見当たらなかった」のかが後から追えない）
   */
  | { kind: 'NO_FRAME'; reason: CounterNoFrameReason }
  /** 読み取りの結果（状態の解釈は頁の役目） */
  | { kind: 'READ'; reading: Reading }
  /** 上げる所で落ちた（置き直し） */
  | { kind: 'FAILED' };

/** NO_IMAGE ＝ 枠そのものが取れない（映像が来ていない・撮影が null）／NOT_CROPPED ＝ 撮れたが黒い台の上に札が見当たらない */
export type CounterNoFrameReason = 'NO_IMAGE' | 'NOT_CROPPED';

export interface CounterIdFrame {
  cropped: boolean;
  imageBase64: string;
  mime: 'image/jpeg' | 'image/png';
}

export async function readForSession<Doc, Reading, Frame extends CounterIdFrame>(opts: {
  /** この読み取りを始めた受付がまだ画面の受付か（頁が生きているかも含めて） */
  isCurrent: () => boolean;
  fake: boolean;
  readFake: () => Promise<Doc>;
  /** 撮影。引数は「まだこの受付か」—— 札を探している間に替わったら止めるために渡す */
  capture: (keepGoing: () => boolean) => Frame | null | Promise<Frame | null>;
  readReal: (frame: Frame, onUploaded: (intakeId: number) => void) => Promise<Reading>;
  /** 写しの番号を覚える口。受付が替わっていたら呼ばない */
  onUploaded: (intakeId: number) => void;
}): Promise<CounterIdReadOutcome<Doc, Reading>> {
  const stale = { kind: 'STALE' } as const;
  try {
    if (opts.fake) {
      const doc = await opts.readFake();
      return opts.isCurrent() ? { kind: 'FAKE', doc } : stale;
    }
    const frame = await opts.capture(opts.isCurrent);
    // 探している間に受付が替わった便は、前の客の札を次の客の受付へ上げない
    if (!opts.isCurrent()) return stale;
    if (!frame || !frame.cropped) {
      const reason: CounterNoFrameReason = frame ? 'NOT_CROPPED' : 'NO_IMAGE';
      return opts.isCurrent() ? { kind: 'NO_FRAME', reason } : stale;
    }
    const reading = await opts.readReal(frame, (intakeId) => {
      if (opts.isCurrent()) opts.onUploaded(intakeId);
    });
    return opts.isCurrent() ? { kind: 'READ', reading } : stale;
  } catch {
    return opts.isCurrent() ? { kind: 'FAILED' } : stale;
  }
}
