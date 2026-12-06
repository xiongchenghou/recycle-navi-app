/**
 * 品名検索用の「ゆれ吸収」正規化（ローマ字・越南語の声調）。
 *
 * <p>索引側と検索語側の<b>両方</b>に同じ関数を掛けて同じ形にそろえる。変種を全部列挙しない
 * （`jyo`/`jo`/`zyo` を別々に持つと組み合わせが爆発する）。大王 2026-10-10 の例:
 * `jyouzapin` `jyozapin` が `jouzappin`（上雑品）に当たること。</p>
 *
 * <p>形は訓令式寄り: shi→si / chi→ti / tsu→tu / fu→hu / ji→zi / ja→zya、
 * 長音（ou・oo・uu・aa・ee・ii）は 1 つに畳む。拼音にも同じ関数を掛けるが、
 * 両側が同じ変換を受けるので当たり外れは対称（拼音の `shang` も `syang` になって両側で一致する）。</p>
 */
export function normalizeRomaji(input: string): string {
  let s = input.toLowerCase().replace(/[\s'’\-.]/g, '');
  s = s.replace(/shi/g, 'si').replace(/sh/g, 'sy');
  s = s.replace(/chi/g, 'ti').replace(/ch/g, 'ty');
  s = s.replace(/tsu/g, 'tu').replace(/fu/g, 'hu');
  s = s.replace(/jy/g, 'zy').replace(/ji/g, 'zi').replace(/j(?=[aueo])/g, 'zy');
  s = s.replace(/ou|oo/g, 'o').replace(/uu/g, 'u').replace(/aa/g, 'a').replace(/ee/g, 'e').replace(/ii/g, 'i');
  return s;
}

/** 越南語の声調・変音記号を外す（`đồng` → `dong`）。ASCII はそのまま返る */
export function stripTones(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

/** ASCII の英数字・空白・記号だけか（拼音・ローマ字・英語・越南語（声調抜き）で打っているか） */
export function isAsciiQuery(q: string): boolean {
  return /^[\x20-\x7e]+$/.test(q);
}
