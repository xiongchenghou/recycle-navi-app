import type { ProductPriceCenterItem } from '../api/priceCenter';
import { tNow } from './tNow';

const HEADER = [
  '商品コード',
  '商品名（変更不可）',
  '単位（変更不可）',
  '内部状態（変更不可）',
  '価格（円）',
  '官网公开（公開/非公開）',
  '行バージョン（変更不可）',
] as const;

export interface ProductPriceCenterImportRow {
  canonicalCode: string;
  name: string;
  unit: string;
  internalActive: boolean;
  price: number;
  websitePublicActive: boolean;
  rowVersion: number;
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 当前已保存的完整商品快照。身份列用于导入时防止错行或并发覆盖。 */
export function priceCenterTemplateCsv(items: ProductPriceCenterItem[]): string {
  const rows = items.map(item => [
    item.canonicalCode,
    item.name,
    item.unit,
    item.internalActive ? '有効' : '停止',
    item.price,
    item.websitePublicActive ? '公開' : '非公開',
    item.rowVersion,
  ].map(csvCell).join(','));
  return `\ufeff${HEADER.join(',')}\r\n${rows.join('\r\n')}\r\n`;
}

export function priceCenterTemplateFileName(today = new Date()): string {
  const stamp = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0')].join('');
  return `官网改价模板_${stamp}.csv`;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"'; index += 1;
      } else if (character === '"') quoted = false;
      else cell += character;
      continue;
    }
    if (character === '"') { quoted = true; continue; }
    if (character === ',') { row.push(cell); cell = ''; continue; }
    if (character === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = []; cell = '';
      continue;
    }
    cell += character;
  }
  if (quoted) throw new Error(tNow('priceTemplate.unclosedQuote'));
  if (cell || row.length > 0) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows.filter(values => values.some(value => value !== ''));
}

/** CSV 文件不做猜测：表头、列数、价格、公开状态和行版本均需严格符合模板。 */
export function parsePriceCenterTemplateCsv(text: string): ProductPriceCenterImportRow[] {
  const rows = parseCsv(text.replace(/^\ufeff/, ''));
  const [header, ...data] = rows;
  if (!header || header.length !== HEADER.length || header.some((value, index) => value !== HEADER[index])) {
    throw new Error(tNow('priceTemplate.headerMismatch'));
  }
  if (data.length === 0) throw new Error(tNow('priceTemplate.noRows'));
  return data.map((columns, index) => {
    const rowNumber = index + 2;
    if (columns.length !== HEADER.length) throw new Error(tNow('priceTemplate.columnCount', { row: rowNumber }));
    const [canonicalCode, name, unit, active, priceText, publicText, versionText] = columns;
    if (!canonicalCode || !name || !unit || !/^(有効|停止)$/.test(active)) {
      throw new Error(tNow('priceTemplate.readonlyInvalid', { row: rowNumber }));
    }
    if (!/^[0-9]+$/.test(priceText) || Number(priceText) < 1 || Number(priceText) > 99_999_999) {
      throw new Error(tNow('priceTemplate.priceInvalid', { row: rowNumber }));
    }
    if (!/^(公開|非公開)$/.test(publicText)) throw new Error(tNow('priceTemplate.publicInvalid', { row: rowNumber }));
    if (!/^[0-9]+$/.test(versionText) || !Number.isSafeInteger(Number(versionText))) {
      throw new Error(tNow('priceTemplate.versionInvalid', { row: rowNumber }));
    }
    return {
      canonicalCode, name, unit, internalActive: active === '有効', price: Number(priceText),
      websitePublicActive: publicText === '公開', rowVersion: Number(versionText),
    };
  });
}
