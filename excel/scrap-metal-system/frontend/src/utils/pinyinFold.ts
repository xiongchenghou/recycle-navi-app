/**
 * 拼音のあいまい音を折り畳む。
 *
 * <p>南方口音では zh/ch/sh と z/c/s の区別が付かないことが多く（そり舌音の脱落）、
 * -ing/-eng も -in/-en と混同されやすい。索引を作る側と引く側の**両方**で同じ折り畳みを
 * 掛けることで、`si` と打っても `shi` で登録された姓が引ける。</p>
 *
 * <p>⚠️ <b>この規則は `scripts/generate-surname-dict.mjs` 内に同じものが複製されている</b>
 * （生成スクリプトは Node 単体で完結させるため import できない）。二つが食い違うと
 * 索引側と検索側で折り畳み結果がずれ、正しいはずの姓が引けなくなる。
 * `surnameDictData.test.ts` の「fold 不動点」テストが、生成済み辞書の全キーに対して
 * `foldPinyin(key) === key` を検証することで、この2実装の乖離を検出する。</p>
 *
 * <p>ang は畳まない（an と衝突すると却って別の姓と混ざる実害が大きい）。
 * 文字列全体に対して連結後に畳むので、音節をまたいだ誤畳みは検索側にも同じ形で起き、
 * 結果として両側で対称に効く。</p>
 *
 * <p>⚠️ <b>1回の置換では不動点に届かないことがある。</b> 例えば「崩岡」(beng+gang)は
 * 連結すると `benggang`。`eng→en` を1回適用すると `b` + `en` + `ggang` = `bengang` になるが、
 * 置換で出来た `en` の直後にもとの `g` が続くため、**また `eng` という並びが生まれる**
 * （`bengang` は e-n-g を含む）。`String.replace` は置換後の文字列を再走査しないので、
 * 1回きりの適用ではこれを取りこぼす。**変化が無くなるまで繰り返す**ことで確実に畳み切る。</p>
 */
function foldPinyinOnce(s: string): string {
  let out = s.toLowerCase();
  out = out.replace(/ü/g, 'u').replace(/v/g, 'u');
  out = out.replace(/zh/g, 'z').replace(/ch/g, 'c').replace(/sh/g, 's');
  out = out.replace(/ing/g, 'in').replace(/eng/g, 'en');
  return out;
}

export function foldPinyin(s: string): string {
  let prev = s;
  let next = foldPinyinOnce(prev);
  while (next !== prev) {
    prev = next;
    next = foldPinyinOnce(prev);
  }
  return next;
}
