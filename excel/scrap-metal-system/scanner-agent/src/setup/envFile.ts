/**
 * `.env` を書き換える純関数。
 *
 * 🔴 <b>ここが導入器でいちばん危険な場所です。</b>
 * `.env` には <b>`SCANNER_AGENT_KEY`（大王が手で貼った共有鍵）</b>が入っており、
 * 導入器が探索結果を書き戻すときにこれを消すと、**代理は起動した瞬間から全 403**、
 * しかもログは 5 分に 1 行へ間引かれているので「静かに死ぬ」形になります。
 * だから丸ごと書き直さず、**知っている鍵だけを差し替え、他の行は 1 文字も触らない**。
 *
 * 併せて `config.ts` の解析規則に合わせてあります:
 *   - `#` で始まる行はコメント。**値の後ろにコメントは書けない**（共有鍵に `#` が入りうるため）
 *   - `export KEY=値` の形も受ける
 *   - BOM と CRLF はメモ帳が付ける。**保ったまま返す**（現場はメモ帳で開く）
 */

/** 既定でコメントアウトされている行を「有効化」する対象。 */
export interface EnvUpdate {
  [key: string]: string;
}

const KEY_RE = /^(\s*)(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

/**
 * その行が有効な代入なら鍵を返す。コメント行なら undefined。
 *
 * ⚠️ <b>`#` の判定を足さないこと。</b> {@link KEY_RE} は鍵の先頭に `[A-Za-z_]` を
 * 要求するので、`#KEY=v` も `  # KEY=v` も `##K=v` も既に弾かれる。
 * 一度 `startsWith('#')` の門を書いたが、<b>変異させても 1 件も赤くならなかった</b>
 * ＝ 到達しない死んだ門だったので外した（落ちない門は飾りで、しかも誤った安心を作る）。
 */
function keyOf(line: string): string | undefined {
  const m = KEY_RE.exec(line);
  return m?.[2];
}

/** コメントアウトされた代入行（`#SCANNER_URL=...`）の鍵。 */
function commentedKeyOf(line: string): string | undefined {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith('#')) return undefined;
  const m = KEY_RE.exec(trimmed.replace(/^#+\s*/, ''));
  return m?.[2];
}

/**
 * 既存の `.env` の本文へ更新を当てる。
 *
 * <p>順に試す: ①有効な行が在れば<b>その場で</b>値だけ差し替える
 * ②コメントアウトされた同じ鍵の行が在れば、<b>その直後へ</b>有効な行を足す
 * （雛形の説明文とコメント行を残したまま、どこに何が入ったか読める形にする）
 * ③どちらも無ければ末尾へ足す。</p>
 *
 * <p>⚠️ <b>与えられていない鍵は 1 文字も触りません。</b></p>
 */
export function applyEnvUpdates(original: string, updates: EnvUpdate): string {
  const bom = original.charCodeAt(0) === 0xfeff ? '﻿' : '';
  const body = bom ? original.slice(1) : original;
  // 現場はメモ帳で開くので、元の改行を保つ（混在していれば CRLF に寄せる）
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const lines = body.split(/\r?\n/);

  const remaining = new Map(Object.entries(updates));

  // ① 有効な行をその場で差し替え
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const key = keyOf(line);
    if (key === undefined || !remaining.has(key)) continue;
    const indent = KEY_RE.exec(line)?.[1] ?? '';
    const hadExport = /^\s*export\s+/.test(line);
    lines[i] = `${indent}${hadExport ? 'export ' : ''}${key}=${remaining.get(key) as string}`;
    remaining.delete(key);
  }

  // ② コメントアウトされた同じ鍵の直後へ足す（後ろから入れて添字をずらさない）
  for (let i = lines.length - 1; i >= 0; i--) {
    const key = commentedKeyOf(lines[i] as string);
    if (key === undefined || !remaining.has(key)) continue;
    lines.splice(i + 1, 0, `${key}=${remaining.get(key) as string}`);
    remaining.delete(key);
  }

  // ③ 残りは末尾へ
  if (remaining.size > 0) {
    if (lines.length > 0 && (lines[lines.length - 1] as string).trim() !== '') lines.push('');
    lines.push('# ── 導入器が書いた行（npm run setup）───────────────────────────────');
    for (const [k, v] of remaining) lines.push(`${k}=${v}`);
  }

  return bom + lines.join(eol);
}

/** `.env` から鍵を 1 つ読む（導入器が「もう鍵が入っているか」を見るため）。 */
export function readEnvValue(content: string, key: string): string | undefined {
  const body = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  for (const line of body.split(/\r?\n/)) {
    if (keyOf(line) !== key) continue;
    const eq = line.indexOf('=');
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2) {
      const head = value[0];
      const tail = value[value.length - 1];
      if ((head === '"' && tail === '"') || (head === "'" && tail === "'")) value = value.slice(1, -1);
    }
    return value;
  }
  return undefined;
}
