/**
 * 保存済みの列順と、現在の列定義をすり合わせる。
 *
 * <p><b>なぜ要るのか</b>: 取引履歴は列をドラッグで並べ替えられ、順序を localStorage に
 * 持っている。以前の復元は「保存された配列の長さが現在の列数と一致するか」で妥当性を
 * 見ていたため、<b>列を 1 本足すだけで全利用者の並び順が既定に戻っていた</b>。
 * 毎日使う画面で自分の並びが黙って消えるのは、機能追加の巻き添えとしては重い。</p>
 *
 * <p>方針: 保存された順序は<b>可能な限り尊重する</b>。消えた列は捨て、新しく増えた列は
 * 既定の定義での位置に挿し込む（末尾送りにしない — 「操作」列が最後にある画面で
 * 新しい列が操作より後ろに来ると顔が変わる）。</p>
 */

/**
 * @param saved   localStorage から読んだ順序。**何が入っていてもよい** —
 *                配列でない・数値が混ざる・知らない id、どれも「既定の並び」へ倒す。
 *                列順は好みの設定であって、読めないことが画面を出さない理由にはならない
 * @param defined 現在の列定義の順序（正本）
 * @returns 表示に使う列 id の並び。defined と同じ集合であることを保証する
 */
export function mergeColumnOrder(saved: unknown,
                                 defined: readonly string[]): string[] {
  if (!Array.isArray(saved) || saved.length === 0) return [...defined];

  const definedSet = new Set(defined);
  // 保存側に残っている既知の列だけを、保存された順で拾う（重複も落とす）
  const kept: string[] = [];
  const keptSet = new Set<string>();
  for (const id of saved) {
    if (typeof id === 'string' && definedSet.has(id) && !keptSet.has(id)) {
      kept.push(id);
      keptSet.add(id);
    }
  }
  if (kept.length === 0) return [...defined];

  // 新しく増えた列を、既定の並びでの「直前の列」の後ろへ挿し込む。
  // 直前が見つからなければ既定での位置に応じて先頭へ。
  const result = [...kept];
  for (let i = 0; i < defined.length; i++) {
    const id = defined[i];
    if (keptSet.has(id)) continue;
    let insertAt = 0;
    for (let j = i - 1; j >= 0; j--) {
      const prevIdx = result.indexOf(defined[j]);
      if (prevIdx >= 0) {
        insertAt = prevIdx + 1;
        break;
      }
    }
    result.splice(insertAt, 0, id);
    keptSet.add(id);
  }
  return result;
}
