import { useI18n } from '../../i18n/useI18n';
/**
 * ゆっくり順に明るくなる青い点 3 つ（精修 v2 ⑦）。「止まっていない・待っている」を動きで言う唯一の合図。
 * 動きを減らす設定では止めた点（CSS 側）。押せない・読み上げない。
 */
export function CounterWaitDots({ testId }: { testId?: string }) {
  return (
    <span className="counter-wait-dots inline-flex items-center gap-2.5" aria-hidden="true" data-testid={testId}>
      <i /><i /><i />
    </span>
  );
}

/**
 * 「ただいま接続できません」の面（精修 v2 ⑦・大王 11-03「照这版做」）。待機と同じ中央の版式:
 * 図標 → 見出し → 説明 →（つなぎ直している便だけ）点＋「自動でつなぎ直しています」。
 * 押せる物は置かない（裁定 71-7: 「係員を呼ぶ」は外した）。
 * `retrying` は本当に自動でつなぎ直している便（オフライン）だけ真 —— 段が読めない受け皿で言うと嘘になる。
 */
export function CounterOfflineFace({ retrying, titleTestId }: { retrying: boolean; titleTestId?: string }) {
  const { t } = useI18n();
  return (
    <div className="counter-face-in flex h-full w-full flex-col items-center justify-center gap-5 text-center" data-testid="counter-offline-face">
      <span aria-hidden="true" className="flex h-[120px] w-[120px] items-center justify-center rounded-full bg-slate-100 text-6xl">📶</span>
      <h1 className="text-4xl font-bold leading-tight text-slate-900" data-testid={titleTestId}>{t('counter.offline.title')}</h1>
      {/* 第③便: 「係員にお知らせください」→「係員がご案内します」（PC のタブが赤くなるので客から呼ばせない・裁定 71-7）。
          旧鍵 `counter.offline.body` はこの面だけだったので外した。進面から在る＝出入りしない */}
      <p className="text-2xl text-neutral-600">{t('counterTablet.offline.staff')}</p>
      {/* retrying は面の種類（断線／段が読めない）で決まり、表示中に出入りしない */}
      {retrying && (
        <p className="flex items-center gap-3 text-xl text-neutral-500" role="status" data-testid="counter-offline-retrying" data-no-jump="initial">
          <CounterWaitDots />
          {t('counterTablet.offline.retrying')}
        </p>
      )}
    </div>
  );
}
