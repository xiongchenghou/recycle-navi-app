#!/usr/bin/env node
/**
 * 拼音→日本姓氏 全量辞書ジェネレータ。
 *
 * 何を作るか: `src/data/surnameDict.txt`（foldedKey\tkanji\tkana 形式、行番順ソート）。
 * 手動では実行しない npm script（`npm run generate:surname-dict`）。ビルドチェーンには入らない
 * ——生成物は git にコミットし、以後はそれを読むだけ。
 *
 * データ源（すべて gitignored な scripts/.cache/ へ落とす）:
 *   - JMnedict.xml.gz  (EDRDG, CC BY-SA 4.0)  … 姓の漢字＋読み
 *   - Unihan.zip       (Unicode Consortium)   … 漢字→拼音（kMandarin / kHanyuPinyin）
 *   - JPVariants.txt   (OpenCC, Apache-2.0)   … 新字体→旧字体（浜→濱 のように読みを継がせる）
 *
 * Node 22+ 標準ライブラリのみ（fetch / node:zlib / node:fs）。npm 依存ゼロ。
 */

import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, '.cache');
const DATA_DIR = path.join(__dirname, '..', 'src', 'data');
const OUT_FILE = path.join(DATA_DIR, 'surnameDict.txt');
const CHARS_OUT_FILE = path.join(DATA_DIR, 'surnameChars.txt');
const REPORT_FILE = path.join(CACHE_DIR, 'report.txt');
const CHARS_TOP_N = 3000;

const SOURCES = {
  jmnedict: 'http://ftp.edrdg.org/pub/Nihongo/JMnedict.xml.gz',
  unihan: 'https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip',
  // key=新字体(jp) value(s)=旧字体/繁体(kyuujitai)。jp2t.json はこの表をそのまま key→value に使う
  // ("Used in configs: jp2t.json")ので、我々が欲しい 日→繁 の向きに**そのまま**使える(反転不要)。
  jpVariants: 'https://raw.githubusercontent.com/BYVoid/OpenCC/master/data/dictionary/JPShinjitaiCharacters.txt',
};

const COMBO_CAP = 24;

// 生成側とランタイム側 (frontend/src/utils/pinyinFold.ts) は同じ規則を持つ。
// 数式データ守衛 (surnameDictData.test.ts の fold 不動点テスト) が両者の乖離を検出する。
//
// ⚠️ 1回の置換では不動点に届かないことがある(例: 「崩岡」beng+gang→benggang→1回適用で
// bengang になるが、置換で出来た en の直後に元の g が続くため eng が再び生まれる)。
// 変化が無くなるまで繰り返して確実に畳み切る。
function foldPinyinOnce(s) {
  let out = s.toLowerCase();
  out = out.replace(/ü/g, 'u').replace(/v/g, 'u');
  out = out.replace(/zh/g, 'z').replace(/ch/g, 'c').replace(/sh/g, 's');
  out = out.replace(/ing/g, 'in').replace(/eng/g, 'en');
  return out;
}

function foldPinyin(s) {
  let prev = s;
  let next = foldPinyinOnce(prev);
  while (next !== prev) {
    prev = next;
    next = foldPinyinOnce(prev);
  }
  return next;
}

/** 声調記号を落とす。NFD 分解 → 結合文字(Mn)除去。ǖǘǚǜ/ü は自然に u へ落ちる。 */
function stripTone(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// ── ダウンロード ──────────────────────────────────────────

async function download(url, cacheName, force) {
  await mkdir(CACHE_DIR, { recursive: true });
  const dest = path.join(CACHE_DIR, cacheName);
  if (!force && existsSync(dest)) {
    const s = await stat(dest);
    if (s.size > 0) {
      console.log(`[cache] ${cacheName} (${(s.size / 1024).toFixed(0)}KB)`);
      return dest;
    }
  }
  console.log(`[download] ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed: ${url} → ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(dest, buf);
  console.log(`[saved] ${cacheName} (${(buf.length / 1024).toFixed(0)}KB)`);
  return dest;
}

// ── 最小 ZIP リーダー(Unihan.zip から Unihan_Readings.txt だけを取り出す) ──
// node:zlib は ZIP コンテナを解けない(deflate ストリームだけ)ので、
// EOCD → 中央ディレクトリ → ローカルヘッダ の順に手で辿る。

function unzipSingleFile(zipBuffer, entryName) {
  const EOCD_SIG = 0x06054b50;
  const CD_SIG = 0x02014b50;
  const LFH_SIG = 0x04034b50;

  // EOCD を末尾からスキャン(コメント欄があるため固定オフセットでは読めない)
  let eocdOffset = -1;
  const searchStart = Math.max(0, zipBuffer.length - 65557); // 22(EOCD最小) + 65535(コメント最大)
  for (let i = zipBuffer.length - 22; i >= searchStart; i--) {
    if (zipBuffer.readUInt32LE(i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('ZIP: EOCD signature not found');

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  let offset = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (zipBuffer.readUInt32LE(offset) !== CD_SIG) {
      throw new Error(`ZIP: central directory signature mismatch at entry ${i}`);
    }
    const compressionMethod = zipBuffer.readUInt16LE(offset + 10);
    const compressedSize = zipBuffer.readUInt32LE(offset + 20);
    const fileNameLen = zipBuffer.readUInt16LE(offset + 28);
    const extraLen = zipBuffer.readUInt16LE(offset + 30);
    const commentLen = zipBuffer.readUInt16LE(offset + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(offset + 42);
    const fileName = zipBuffer.toString('utf8', offset + 46, offset + 46 + fileNameLen);

    if (fileName === entryName) {
      if (zipBuffer.readUInt32LE(localHeaderOffset) !== LFH_SIG) {
        throw new Error('ZIP: local file header signature mismatch');
      }
      const lfhNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
      const lfhExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      const compressed = zipBuffer.subarray(dataStart, dataStart + compressedSize);
      if (compressionMethod === 0) return compressed;
      if (compressionMethod === 8) return zlib.inflateRawSync(compressed);
      throw new Error(`ZIP: unsupported compression method ${compressionMethod}`);
    }

    offset += 46 + fileNameLen + extraLen + commentLen;
  }
  throw new Error(`ZIP: entry not found: ${entryName}`);
}

// ── Unihan 読み ──────────────────────────────────────────

function codePointFromUPlus(s) {
  // "U+4E2D" → 実文字
  return String.fromCodePoint(parseInt(s.slice(2), 16));
}

function parseUnihan(text) {
  // 行式: U+4E2D<TAB>kMandarin<TAB>zhōng
  //       U+884C<TAB>kHanyuPinyin<TAB>10513.020:xíng 10513.100:háng
  const map = new Map(); // char -> {kMandarin: string[], kHanyuPinyin: string[]}
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const [cpField, field, value] = parts;
    if (field !== 'kMandarin' && field !== 'kHanyuPinyin') continue;
    const char = codePointFromUPlus(cpField);
    let entry = map.get(char);
    if (!entry) {
      entry = { kMandarin: [], kHanyuPinyin: [] };
      map.set(char, entry);
    }
    if (field === 'kMandarin') {
      entry.kMandarin.push(...value.trim().split(/\s+/));
    } else {
      // "10513.020:xíng 10513.100:háng" → ["xíng", "háng"]
      for (const token of value.trim().split(/\s+/)) {
        const colonIdx = token.indexOf(':');
        const readings = colonIdx >= 0 ? token.slice(colonIdx + 1) : token;
        entry.kHanyuPinyin.push(...readings.split(','));
      }
    }
  }
  return map;
}

/** OpenCC JPShinjitaiCharacters.txt: 行 = "新字体(key)\t旧字体/繁体(value…space区切り)"。 */
function parseJpVariants(text) {
  const jp2trad = new Map();
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const tabIdx = trimmed.indexOf('\t');
    if (tabIdx < 0) continue;
    const jp = trimmed.slice(0, tabIdx);
    const values = trimmed.slice(tabIdx + 1).split(' ').filter(Boolean);
    if (!jp || values.length === 0) continue;
    const list = values.filter((v) => v !== jp); // 自己参照(互換用の第一候補)は除く
    if (list.length > 0) jp2trad.set(jp, list);
  }
  return jp2trad;
}

// 国字・稀少字などUnihanに読みが無い字の手動補完。
// 初回生成後、report.txt の missingChars を見てここへ追記し、再実行する。
const MANUAL_READINGS = {
  峠: ['qia'],
  辻: ['shi'],
  畑: ['tian'],
  雫: ['nuo'],
  凪: ['zhi'],
  籾: ['ren'],
  桝: ['sheng'],
  柾: ['zheng'],
  枠: ['kuang'],
  糀: ['hua'],
  // 初回生成の report.txt(missing-reading)から追加。1回のみの出現(㞍)は
  // Unihan に一切の読み手がかりが無いため、0.03%枠内として無理に埋めない。
  﨑: ['qi'], // 崎(U+5D0E)の互換漢字。同じ読み qí を継がせる
  𠮷: ['ji'], // 吉(U+5409)の異体字(有名な例: 𠮷野家)。同じ読み jí
  㔟: ['shi'], // 勢(U+52E2)の異体字。同じ読み shì
};

function readingsOf(char, unihan, jp2trad, missingChars) {
  if (char === '々') return null; // 呼び出し側で「前字を繰り返す」処理
  if (char === 'ヶ') return ['ge'];

  const collected = [];
  const pushAll = (arr) => {
    for (const r of arr) if (r && !collected.includes(r)) collected.push(r);
  };

  const own = unihan.get(char);
  if (own) {
    pushAll(own.kMandarin);
    pushAll(own.kHanyuPinyin);
  }
  const variants = jp2trad.get(char) || [];
  for (const v of variants) {
    const ve = unihan.get(v);
    if (ve) {
      pushAll(ve.kMandarin);
      pushAll(ve.kHanyuPinyin);
    }
  }
  if (MANUAL_READINGS[char]) pushAll(MANUAL_READINGS[char]);

  if (collected.length === 0) {
    missingChars.set(char, (missingChars.get(char) || 0) + 1);
    return null;
  }
  // 声調を落として重複除去(順序保持 = kMandarin 優先のまま)
  const stripped = [];
  for (const r of collected) {
    const s = stripTone(r).toLowerCase();
    if (/^[a-z]+$/.test(s) && !stripped.includes(s)) stripped.push(s);
  }
  return stripped.length > 0 ? stripped : null;
}

// ── 文字の許容判定(keb に混ざってはいけない文字を弾く) ──────

function isAllowedKanjiChar(cp) {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK統一漢字
    (cp >= 0x3400 && cp <= 0x4dbf) || // 拡張A
    (cp >= 0xf900 && cp <= 0xfaff) || // 互換漢字
    (cp >= 0x20000 && cp <= 0x2fa1f) || // 拡張B以降
    cp === 0x3005 || // 々
    cp === 0x30f6 // ヶ
  );
}

function isAllowedKanji(kanji) {
  for (const ch of kanji) {
    if (!isAllowedKanjiChar(ch.codePointAt(0))) return false;
  }
  return true;
}

// ── カタカナ→ひらがな ──────────────────────────────────

function kataToHira(s) {
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    out += cp >= 0x30a1 && cp <= 0x30f6 ? String.fromCodePoint(cp - 0x60) : ch;
  }
  return out;
}

function xmlDecode(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

// ── JMnedict エントリ処理 ──────────────────────────────

function extractAll(re, text, groupIdx = 1) {
  const out = [];
  let m;
  re.lastIndex = 0;
  while ((m = re.exec(text))) out.push(m[groupIdx]);
  return out;
}

function processEntry(entryXml, kanjiMap, stats) {
  if (!/<name_type>&surname;<\/name_type>/.test(entryXml)) return;

  const kebs = extractAll(/<keb>([^<]+)<\/keb>/g, entryXml).map(xmlDecode);
  if (kebs.length === 0) {
    stats.kanaOnly++;
    return;
  }

  const rEleBlocks = extractAll(/<r_ele>([\s\S]*?)<\/r_ele>/g, entryXml);
  const rEles = rEleBlocks.map((block) => {
    const rebMatch = /<reb>([^<]+)<\/reb>/.exec(block);
    const restrs = extractAll(/<re_restr>([^<]+)<\/re_restr>/g, block).map(xmlDecode);
    return { reb: rebMatch ? xmlDecode(rebMatch[1]) : null, restrs };
  });

  for (const keb of kebs) {
    const matched = rEles.find((r) => r.restrs.length === 0 || r.restrs.includes(keb));
    const rebRaw = matched?.reb ?? rEles[0]?.reb;
    if (!rebRaw) {
      stats.noReading++;
      continue;
    }
    const kana = kataToHira(rebRaw);
    if (!/^[ぁ-ゟー]+$/.test(kana)) {
      stats.badKana++;
      continue;
    }
    if (!isAllowedKanji(keb)) {
      stats.badKanji++;
      continue;
    }
    if (!kanjiMap.has(keb)) kanjiMap.set(keb, kana); // 初見(=ent_seq順の先頭)が勝つ
  }
}

async function parseJMnedictStream(gzPath, kanjiMap, stats) {
  const compressed = await readFile(gzPath);
  const xml = zlib.gunzipSync(compressed).toString('utf8');
  console.log(`[jmnedict] decompressed: ${(xml.length / 1024 / 1024).toFixed(1)}MB`);

  let pos = 0;
  let entryCount = 0;
  while (true) {
    const start = xml.indexOf('<entry>', pos);
    if (start < 0) break;
    const end = xml.indexOf('</entry>', start);
    if (end < 0) break;
    const entryXml = xml.slice(start, end + 8);
    processEntry(entryXml, kanjiMap, stats);
    entryCount++;
    pos = end + 8;
    if (entryCount % 200000 === 0) console.log(`[jmnedict] ${entryCount} entries scanned...`);
  }
  stats.totalEntries = entryCount;
}

// ── 拼音展開 ──────────────────────────────────────────

function cartesian(arrays) {
  let out = [['']];
  for (const arr of arrays) {
    const next = [];
    for (const prefix of out) {
      for (const r of arr) {
        next.push([...prefix, r]);
        if (next.length > COMBO_CAP * 4) break; // 早期に頭打ち(暴発防止)
      }
    }
    out = next;
  }
  return out.map((parts) => parts.join(''));
}

function expandKanjiToKeys(kanji, unihan, jp2trad, missingChars, stats) {
  const chars = [...kanji];
  const perChar = [];
  let ok = true;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '々') {
      if (i === 0 || !perChar[i - 1]) {
        ok = false;
        break;
      }
      perChar.push(perChar[i - 1]);
      continue;
    }
    const r = readingsOf(ch, unihan, jp2trad, missingChars);
    if (!r) {
      ok = false;
      break;
    }
    perChar.push(r);
  }
  if (!ok) {
    stats.noPinyin++;
    return [];
  }

  let combos = cartesian(perChar);
  if (combos.length > COMBO_CAP) {
    combos = combos.slice(0, COMBO_CAP);
    stats.truncated++;
  }
  const keys = new Set(combos.map((c) => foldPinyin(c)));
  return [...keys];
}

// ── メイン ──────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force-download');

  const [jmPath, unihanZipPath, jpvPath] = await Promise.all([
    download(SOURCES.jmnedict, 'JMnedict.xml.gz', force),
    download(SOURCES.unihan, 'Unihan.zip', force),
    download(SOURCES.jpVariants, 'JPVariants.txt', force),
  ]);

  console.log('[unihan] extracting Unihan_Readings.txt from zip...');
  const unihanZipBuf = await readFile(unihanZipPath);
  const unihanReadingsText = unzipSingleFile(unihanZipBuf, 'Unihan_Readings.txt').toString('utf8');
  const unihan = parseUnihan(unihanReadingsText);
  console.log(`[unihan] ${unihan.size} chars with readings`);

  const jpvText = await readFile(jpvPath, 'utf8');
  const jp2trad = parseJpVariants(jpvText);
  console.log(`[jpvariants] ${jp2trad.size} shinjitai chars with kyuujitai mapping`);

  const kanjiMap = new Map(); // kanji -> kana (JMnedict から)
  const jmStats = { totalEntries: 0, kanaOnly: 0, noReading: 0, badKana: 0, badKanji: 0 };
  await parseJMnedictStream(jmPath, kanjiMap, jmStats);
  console.log(`[jmnedict] surname kanji collected: ${kanjiMap.size}`);

  const missingChars = new Map();
  const expandStats = { noPinyin: 0, truncated: 0 };
  const lines = [];
  for (const [kanji, kana] of kanjiMap) {
    const keys = expandKanjiToKeys(kanji, unihan, jp2trad, missingChars, expandStats);
    for (const key of keys) lines.push([key, kanji, kana]);
  }

  lines.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1].length !== b[1].length) return a[1].length - b[1].length;
    return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
  });

  // (key, kanji) 重複除去
  const seen = new Set();
  const dedup = [];
  for (const [key, kanji, kana] of lines) {
    const sig = key + ' ' + kanji;
    if (seen.has(sig)) continue;
    seen.add(sig);
    dedup.push(`${key}\t${kanji}\t${kana}`);
  }

  const today = process.env.SURNAME_DICT_DATE || new Date().toISOString().slice(0, 10);
  const header = [
    `# japanese-surname -> pinyin index v1 (generated ${today}, DO NOT EDIT BY HAND)`,
    '# This file uses the JMnedict dictionary, property of the Electronic Dictionary',
    '# Research and Development Group (EDRDG), used under CC BY-SA 4.0. https://www.edrdg.org/',
    '# Char readings: Unicode Unihan database. Variant map: OpenCC JPVariants (Apache-2.0).',
    '# format: foldedPinyinKey<TAB>kanji<TAB>hiragana / sorted by (key asc, kanji.length asc, kanji asc)',
  ].join('\n');

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(OUT_FILE, header + '\n' + dedup.join('\n') + '\n', 'utf8');

  // ── F-1: 逐字選字兜底(単字ごとの拼音→漢字)。辞書に無い姓・社名でも
  // 一字ずつ拼んで入力できるようにする最後の手段。頻度は「その字を含む姓の数」。
  const charFreq = new Map();
  for (const kanji of kanjiMap.keys()) {
    for (const ch of new Set([...kanji])) {
      if (ch === '々') continue; // 直前の字を繰り返す記号。単体では読めない
      charFreq.set(ch, (charFreq.get(ch) || 0) + 1);
    }
  }
  const topChars = [...charFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, CHARS_TOP_N)
    .map(([ch]) => ch);

  const charsMissing = new Map();
  const charLines = [];
  for (const ch of topChars) {
    const readings = readingsOf(ch, unihan, jp2trad, charsMissing);
    if (!readings) continue;
    for (const r of new Set(readings.map((r) => foldPinyin(r)))) charLines.push([r, ch]);
  }
  // 同じ折り畳みキーに何十字も乗ることがある(zh/ch/sh→z/c/s の折り畳みが効きすぎるため。
  // 例: "si" だけで 81字)。UI は上位数件しか出さないので、**頻度順**(その字を含む姓の数)を
  // 先に見せる — codepoint 順だと「四」のようなよく使う字が稀少字の後ろに埋もれる。
  charLines.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    const freqDiff = (charFreq.get(b[1]) || 0) - (charFreq.get(a[1]) || 0);
    if (freqDiff !== 0) return freqDiff;
    return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
  });
  const charsHeader = [
    `# japanese-surname-char -> pinyin index v1 (generated ${today}, DO NOT EDIT BY HAND)`,
    `# 姓に出現する頻度上位 ${CHARS_TOP_N} 字。逐字選字兜底(辞書に無い姓・社名向け)専用。`,
    '# Char readings: Unicode Unihan database. Variant map: OpenCC JPVariants (Apache-2.0).',
    '# format: foldedPinyinKey<TAB>char / sorted by (key asc, freq desc, char asc)',
  ].join('\n');
  await writeFile(CHARS_OUT_FILE, charsHeader + '\n' + charLines.map(([k, c]) => `${k}\t${c}`).join('\n') + '\n', 'utf8');

  const missingSorted = [...missingChars.entries()].sort((a, b) => b[1] - a[1]);
  const report = [
    `total JMnedict entries scanned: ${jmStats.totalEntries}`,
    `surname kanji collected (deduped): ${kanjiMap.size}`,
    `output lines (key x kanji): ${dedup.length}`,
    `kanaOnly (no keb): ${jmStats.kanaOnly}`,
    `noReading: ${jmStats.noReading}`,
    `badKana: ${jmStats.badKana}`,
    `badKanji: ${jmStats.badKanji}`,
    `noPinyin (surname skipped entirely): ${expandStats.noPinyin} (${((expandStats.noPinyin / kanjiMap.size) * 100).toFixed(2)}%)`,
    `truncated (combo cap ${COMBO_CAP} hit): ${expandStats.truncated}`,
    `output file bytes: ${(await stat(OUT_FILE)).size}`,
    '',
    `surnameChars.txt: ${topChars.length} chars considered, ${charLines.length} lines, ${(await stat(CHARS_OUT_FILE)).size} bytes`,
    '',
    `missing-reading chars (top 50, add to MANUAL_READINGS and re-run):`,
    ...missingSorted.slice(0, 50).map(([ch, n]) => `  ${ch}  (${n} occurrences)`),
  ].join('\n');
  await writeFile(REPORT_FILE, report, 'utf8');

  console.log('\n' + report);
  console.log(`\n[done] wrote ${OUT_FILE}`);
  console.log(`[done] wrote ${CHARS_OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
