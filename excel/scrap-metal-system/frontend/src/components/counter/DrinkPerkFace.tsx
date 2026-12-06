import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';

/**
 * 冷蔵庫の短片（大王 2026-10-23 問答卡「视频 2：只拍手・无人脸・4:3・静音」）。public/ に置く。
 * 2026-10-25 大王「只指引客人自己拿一瓶」で 1 罐を取ったところ（約 7.1 秒）で切り、残りはその画で止めて 15 秒に揃えた。
 */
export const DRINK_PERK_VIDEO_SRC = '/counter-drink.mp4';

/**
 * 完了画面（p18）の「お飲み物をどうぞ」版（D 草稿 VV75NvBx8A4qEy4xTjJ7o9・大王 2026-10-23 点頭）。
 *
 * <p>出すかどうか（買取・続き伝票の合計 ≥5,000 円）と表示時間・声は<b>頁側</b>が決める。
 * ここは見た目だけ —— 上に感謝の見出し＋「係員が伝票をお渡しします」（表示だけ・念じない）、
 * 左に 4:3 の短片、右に配音と同じ一言（人数・本数は書かない・多く要る客には係員が口で言う／大王 2026-10-25）、最下段に {@code durationMs} で満ちる細い進度条。</p>
 *
 * <h2>🔴 短片は {@code muted}・{@code playsInline}・ループしない</h2>
 * <p>iOS は人が触る前の音つき動画を自動再生しない（{@code IdleVideoFace} と同じ事情）。
 * 15 秒で 1 回流し、最後の画（1 罐を手に持つ）で止まる。</p>
 *
 * <h2>⚠️ 縦は短片の高さで合わせる</h2>
 * <p>平板の画面高 768／697 の両方で頁が滚動しないよう、短片の高さを {@code 100dvh} から引いて決める
 * （768 で 360px・697 で約 290px）。横幅は 4:3 から従う。</p>
 */
export default function DrinkPerkFace({ durationMs }: { durationMs: number }) {
  const { t } = useI18n();
  const [filling, setFilling] = useState(false);

  // 進度条は 0 から描いてから満たし始める（初回の描画で既に満ちていると、動きが見えない）
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setFilling(true)));
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    /* 精修 v1 ⑧（大王 11-03）: 札が上半分だけで下が空いていた —— 札を画面いっぱいに、短片を約 6 割の高さへ、
       「お飲み物をどうぞ」を 48px へ。「係員が伝票をお渡しします」は進度条の下の 1 行。文言・短片・15 秒・声は不変 */
    <section
      data-testid="counter-drink-perk"
      className="mx-auto flex h-full w-full max-w-5xl flex-col gap-4 rounded-[20px] border border-slate-200 bg-white px-7 pb-5 pt-6 shadow-sm"
    >
      <p className="counter-face-in counter-stagger-1 text-center text-3xl font-bold leading-tight text-blue-900">{t('counter.done.title')}</p>

      <div className="counter-face-in counter-stagger-2 flex min-h-0 flex-1 items-center gap-7">
        <video
          data-testid="counter-drink-perk-video"
          className="aspect-[4/3] h-[min(460px,calc(100dvh-330px))] min-h-[220px] flex-none rounded-[20px] bg-slate-100 object-cover"
          src={DRINK_PERK_VIDEO_SRC}
          autoPlay
          muted
          playsInline
          preload="auto"
          controls={false}
          disablePictureInPicture
          aria-label={t('counter.drinkPerk.videoLabel')}
        />
        <div className="flex min-w-0 flex-col gap-4">
          <p className="text-5xl font-extrabold leading-tight text-slate-900">{t('counter.drinkPerk.title')}</p>
          <p className="text-2xl leading-snug text-slate-700 [line-break:strict] [word-break:keep-all]">
            {t('counter.drinkPerk.body')}
          </p>
        </div>
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden>
        <div
          data-testid="counter-drink-perk-progress"
          className="h-full origin-left rounded-full bg-[#0071e3] ease-linear"
          style={{
            transform: `scaleX(${filling ? 1 : 0})`,
            transitionProperty: 'transform',
            transitionDuration: filling ? `${durationMs}ms` : '0ms',
          }}
        />
      </div>
      <p className="text-center text-xl text-slate-600">{t('counter.done.body')}</p>
    </section>
  );
}
