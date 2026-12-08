// 11-19 Mac Excel が保存した空のブック（面板の印 0.1.0.0・作成者名は消した）の部品を、試験のときにだけ xlsx へ包む。
// 公開仓库は *.xlsx を受け付けない（本番の台帳を止める守門）ので、部品を xml の明文で置き、包んだ物は一時目録へ出す。
// 部品の順は元の zip と同じ。中身（解凍後のバイト）は元と 1 バイトも違わない。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zip } from '../../scripts/webInstaller.mjs';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stale-ref-0100');
const ORDER = [
  '[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml',
  'xl/theme/theme1.xml', 'xl/styles.xml', 'xl/webextensions/taskpanes.xml', 'xl/webextensions/webextension1.xml',
  'xl/webextensions/_rels/taskpanes.xml.rels', 'docProps/core.xml', 'docProps/app.xml',
];

/** 部品を包んだ xlsx のバイト */
export function staleRefBook() {
  return zip(ORDER.map((n) => [n, fs.readFileSync(path.join(DIR, n))]));
}

/** 一時目録に書き出した xlsx の場所（unzip など外の道具に渡す用・仓库の中には書かない） */
export function staleRefBookFile() {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stale-ref-')), 'stale-ref-0100.xlsx');
  fs.writeFileSync(f, staleRefBook());
  return f;
}

export const STALE_REF_PARTS = ORDER;
