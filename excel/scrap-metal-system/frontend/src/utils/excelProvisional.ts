/**
 * 伝票詳細の「Excel 仮番」（V215〔仮番〕）。Excel が断網中に開いた伝票に付けた仮番と、
 * 撞号（同じ仮番の伝票が他にも在る）の要確認。判断はここだけ —— 画面は並べるだけ。
 */
import type { Slip } from '../types';

type Translate = (key: 'history.detail.excelProvisional' | 'history.detail.excelProvisionalConflict',
  params?: Record<string, string | number>) => string;

export function excelProvisionalLabel(
  slip: Pick<Slip, 'excelProvisionalNo' | 'excelProvisionalConflict'>,
  t: Translate,
): { text: string; conflict: string | null } | null {
  const no = slip.excelProvisionalNo?.trim();
  if (!no) return null;
  return {
    text: t('history.detail.excelProvisional', { no }),
    conflict: slip.excelProvisionalConflict ? t('history.detail.excelProvisionalConflict') : null,
  };
}
