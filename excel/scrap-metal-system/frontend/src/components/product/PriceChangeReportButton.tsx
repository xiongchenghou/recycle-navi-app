import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { productApi } from '../../api/products';
import { getApiErrorMessage } from '../../api/client';
import { printPriceChangeReport } from '../../utils/printPdf';
import { Button } from '../ui';
import { useI18n } from '../../i18n/useI18n';

/**
 * 「本日の改価を印刷」ボタン。工場裏の価格看板を書き替えに行くための一枚を出す。
 *
 * <p><b>値段を直していない日は、そもそも現れない。</b> 初版は常駐ボタンで、
 * 何も直していなくても押せて空の紙が出た（大王:「我都没有改价，为什么会有打印按钮，
 * 并且还可以打印一个商品都没有页面是啥意思？」）。押せるボタンは押せば意味のある物が
 * 出る、を守るため、件数を先に聞いて 0 件なら描画しない。</p>
 *
 * <p>商品管理・官网価格センターの両方に置く。どちらから押しても同じ紙（今日直した分）が
 * 出るので、画面をまたいで直した日でも紙は 1 枚で足りる。</p>
 *
 * @param refreshKey 変わるたびに件数を取り直す。呼び出し側は<b>価格の指紋</b>（中身から作った
 *                   文字列）を渡すこと — 配列の参照を渡すと、再描画の度に参照が変わって
 *                   同じ問い合わせが何度も飛ぶ（実測で 1 回の遷移に 4 回飛んでいた）
 */
export default function PriceChangeReportButton({ refreshKey }: { refreshKey?: unknown }) {
  const { t } = useI18n();
  const [changeCount, setChangeCount] = useState(0);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    let alive = true;
    productApi.getPriceChangeReportSummary()
      .then(res => { if (alive) setChangeCount(res.data.changeCount); })
      // 件数が取れないときはボタンを出さない（出して押させて 404 を見せるより静かに引っ込む）
      .catch(() => { if (alive) setChangeCount(0); });
    return () => { alive = false; };
  }, [refreshKey]);

  const print = useCallback(async () => {
    setPrinting(true);
    try {
      await printPriceChangeReport();
    } catch (cause) {
      toast.error(getApiErrorMessage(cause, t('priceChangeReport.failed')));
    } finally {
      setPrinting(false);
    }
  }, [t]);

  if (changeCount === 0) return null;

  return (
    <Button size="sm" disabled={printing} onClick={() => { void print(); }}>
      {printing ? t('priceChangeReport.preparing') : t('priceChangeReport.action', { count: changeCount })}
    </Button>
  );
}
