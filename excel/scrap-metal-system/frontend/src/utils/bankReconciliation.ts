import type { BankReconciliationRow } from '../types';

function csv(value: unknown): string {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function bankReconciliationToCsv(rows: BankReconciliationRow[]): string {
  const header = ['支払日', '顧客名', '銀行', '照合期待額', '取消前を含む記録額', '銀行明細額', '差額',
    '照合結果', '支払状態', '照合担当', '照合日時', 'メモ', '照合回数'];
  const body = rows.map((row) => [
    row.paymentDate,
    row.customerName,
    row.bankName ?? '',
    row.systemAmount,
    row.recordedAmount,
    row.statementAmount ?? '',
    row.differenceAmount ?? '',
    row.outcome === 'MATCHED' ? '一致' : row.outcome === 'DIFFERENCE' ? '差異あり' : '未照合',
    row.paymentStatus === 'VOIDED' ? '取消済' : '有効',
    row.reconciledBy ?? '',
    row.reconciledAt ?? '',
    row.note ?? '',
    row.reconciliationCount,
  ]);
  return `\uFEFF${[header, ...body].map(line => line.map(csv).join(',')).join('\r\n')}\r\n`;
}
