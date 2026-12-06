/**
 * 新しい版の知らせ（`AppNewBuildNotice`）の判断。JSX に書かない（並行窓口の作法 6）。
 */

/**
 * 記録に載せる「どの頁で出たか」。路径の先頭の区切りだけ（`/history?plate=…` の検索語や伝票番号は載せない）。
 * `/` は転送前の一瞬なので 'root'。
 */
export function noticePageOf(pathname: string): string {
  const first = pathname.split(/[/?#]/).find(part => part.length > 0);
  return first ? first.slice(0, 40) : 'root';
}
