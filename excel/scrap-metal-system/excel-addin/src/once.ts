/**
 * 同時に何本呼ばれても中身は 1 回だけ走らせる（走っている間に来た呼び出しは同じ結果を待つ）。
 * 失敗したら次の呼び出しでやり直す。起動直後は 品目・名簿・未同期 の書き込みが同時に来るので、
 * 工作簿の下ごしらえ（表を作る）が 2 回走ると「同じ名前の表が既にある」で落ちる（11-17 実機）
 */
export function once(f: () => Promise<void>): () => Promise<void> {
  let p: Promise<void> | null = null;
  let done = false;
  return () => {
    if (done) return Promise.resolve();
    p ??= f().then(() => { done = true; }, (e) => { p = null; throw e; });
    return p;
  };
}

/**
 * 1 本ずつ走らせる。走っている間に呼ばれたら重ねずに覚えておき、終わってから 1 回だけやり直す（その時の最新で）。
 * 11-18 新しいブック: 起動の online() と初回取り込み（スナップショット）が同時に名簿を書き、同じ表へ 2 本の
 *  rows.add が重なって「同じ名前または識別子を持つリソースが既に存在します」で落ちた。f は自分で例外を受けること
 */
export function serial(f: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  return () => {
    if (running) { again = true; return running; }
    running = (async () => {
      try { do { again = false; await f(); } while (again); } finally { running = null; }
    })();
    return running;
  };
}
