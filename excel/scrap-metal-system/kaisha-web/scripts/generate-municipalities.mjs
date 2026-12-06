#!/usr/bin/env node
/**
 * 総務省「都道府県コード及び市区町村コード」の CSV（data/source/）から
 * src/data/municipalities.generated.ts を作る。依存ゼロ（Node 22 の標準ライブラリだけ）。
 *
 * 出力の形:
 *   MUNICIPALITIES: Record<都道府県2桁, Municipality[]>
 *   Municipality = { code: 5桁, name, kana(全角カタカナ), wardOf?: 市の5桁 }
 *
 * 規則:
 *   - 6 桁の団体コードは 検査数字 を落として 5 桁にする（国税庁 Web-API の address はこの形）
 *   - 都道府県の行（市区町村名が空）は入れない（都道府県一覧は PREFECTURES 定数が持つ）
 *   - 政令指定都市の区は、その市の行の直後に wardOf 付きで並べる
 *   - 半角カタカナは全角へ（濁点・半濁点の合成を含む）。検索とふりがな表示のため
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(here, '..', 'data', 'source', 'soumu-municipality-codes-R6.1.1.csv');
const TARGET = join(here, '..', 'src', 'data', 'municipalities.generated.ts');

// ── 半角カタカナ → 全角カタカナ ──
const HALF = 'ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ';
const FULL = 'ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン';
const DAKUTEN = new Map([
  ['ウ', 'ヴ'], ['カ', 'ガ'], ['キ', 'ギ'], ['ク', 'グ'], ['ケ', 'ゲ'], ['コ', 'ゴ'],
  ['サ', 'ザ'], ['シ', 'ジ'], ['ス', 'ズ'], ['セ', 'ゼ'], ['ソ', 'ゾ'],
  ['タ', 'ダ'], ['チ', 'ヂ'], ['ツ', 'ヅ'], ['テ', 'デ'], ['ト', 'ド'],
  ['ハ', 'バ'], ['ヒ', 'ビ'], ['フ', 'ブ'], ['ヘ', 'ベ'], ['ホ', 'ボ'],
]);
const HANDAKUTEN = new Map([['ハ', 'パ'], ['ヒ', 'ピ'], ['フ', 'プ'], ['ヘ', 'ペ'], ['ホ', 'ポ']]);

function toFullKana(s) {
  let out = '';
  for (const ch of s) {
    if (ch === 'ﾞ') { const prev = out.slice(-1); out = out.slice(0, -1) + (DAKUTEN.get(prev) ?? prev); continue; }
    if (ch === 'ﾟ') { const prev = out.slice(-1); out = out.slice(0, -1) + (HANDAKUTEN.get(prev) ?? prev); continue; }
    const i = HALF.indexOf(ch);
    out += i >= 0 ? FULL[i] : ch;
  }
  return out;
}

// ── CSV（引用符なし・カンマ区切り。総務省の名称にカンマは無い） ──
function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const header = lines[0].split(',');
  return lines.slice(1).map((l) => {
    const cells = l.split(',');
    const row = {};
    header.forEach((h, i) => { row[h] = (cells[i] ?? '').trim(); });
    return row;
  });
}

const rows = parseCsv(readFileSync(SOURCE, 'utf8'));
const byPref = new Map();          // pref2 → Municipality[]
const cityIndex = new Map();       // city5 → { prefKey, position }

for (const r of rows.filter((x) => x.sheet === '団体')) {
  if (!r.municipality) continue;   // 都道府県そのものの行
  const code5 = r.code6.slice(0, 5);
  const pref = code5.slice(0, 2);
  const list = byPref.get(pref) ?? [];
  list.push({ code: code5, name: r.municipality, kana: toFullKana(r.municipality_kana) });
  cityIndex.set(code5, pref);
  byPref.set(pref, list);
}

// 政令指定都市の区。市の行の直後へ差し込む（表示順 = 市 → その区 → 次の市）
// ⚠️ 親の市は<b>政令市シートで直前に現れた市の行</b>で決める。コードから計算してはいけない ——
//    横浜市 14100 の区は 141xx だが、川崎市 14130 の区も 1413x で「先頭 3 桁 + 00」では横浜市に化ける。
const wardsByCity = new Map();
let currentCity = null;
for (const r of rows.filter((x) => x.sheet === '政令市')) {
  const code5 = r.code6.slice(0, 5);
  if (cityIndex.has(code5)) { currentCity = code5; continue; }  // 市そのものの行（団体シートに既にある）
  if (!currentCity) throw new Error('区が市より先に現れた: ' + code5);
  const list = wardsByCity.get(currentCity) ?? [];
  list.push({ code: code5, name: r.municipality, kana: toFullKana(r.municipality_kana), wardOf: currentCity });
  wardsByCity.set(currentCity, list);
}

let wardCount = 0;
for (const [pref, list] of byPref) {
  const merged = [];
  for (const m of list) {
    merged.push(m);
    const wards = wardsByCity.get(m.code);
    if (wards) { merged.push(...wards); wardCount += wards.length; wardsByCity.delete(m.code); }
  }
  byPref.set(pref, merged);
}
if (wardsByCity.size > 0) {
  throw new Error('親の市が見つからない区がある: ' + [...wardsByCity.keys()].join(','));
}

const prefs = [...byPref.keys()].sort();
const total = prefs.reduce((n, p) => n + byPref.get(p).length, 0);

const lines = [];
lines.push('// このファイルは scripts/generate-municipalities.mjs が生成する。手で編集しない。');
lines.push('// 出どころ・更新手順: data/source/SOURCE.md');
lines.push(`// 都道府県 ${prefs.length} / 市区町村 ${total}（うち政令指定都市の区 ${wardCount}）`);
lines.push('');
lines.push('export interface Municipality {');
lines.push('  /** 都道府県 2 桁 + 市区町村 3 桁（JIS X 0402）。国税庁 Web-API の address にそのまま渡す */');
lines.push('  code: string;');
lines.push('  name: string;');
lines.push('  /** 全角カタカナ。検索用 */');
lines.push('  kana: string;');
lines.push('  /** 政令指定都市の区のとき、その市の 5 桁 */');
lines.push('  wardOf?: string;');
lines.push('}');
lines.push('');
lines.push('export const MUNICIPALITIES: Record<string, readonly Municipality[]> = {');
for (const p of prefs) {
  lines.push(`  '${p}': [`);
  for (const m of byPref.get(p)) {
    const ward = m.wardOf ? `, wardOf: '${m.wardOf}'` : '';
    lines.push(`    { code: '${m.code}', name: '${m.name}', kana: '${m.kana}'${ward} },`);
  }
  lines.push('  ],');
}
lines.push('};');
lines.push('');
writeFileSync(TARGET, lines.join('\n'), 'utf8');
console.log(`wrote ${TARGET}: prefectures=${prefs.length} municipalities=${total} wards=${wardCount}`);
