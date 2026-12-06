import { useI18n } from '../../i18n/useI18n';
import { signPadLayout } from '../../utils/counterSignPad';
import { SIGN_BOX_DEMO_DELAY_MS, SIGN_BOX_DEMO_WRITE_MS, SIGN_LINE_KEY, type SignLinePhase } from '../../utils/counterSignMiniDemo';
import '../../styles/counter-sign-pad.css';

/*
 * 図: Phosphor Icons「pen-nib」「hand-pointing」— MIT License, Copyright (c) 2020 Phosphor Icons.
 * https://github.com/phosphor-icons/core 。形だけ写す（依存は足さない）。
 */
export const PEN_FILL = 'M243.31,81.36,174.63,12.68a16,16,0,0,0-22.63,0L123.56,41.12l-58,21.76A16,16,0,0,0,55.36,75.23L34.59,199.83a4,4,0,0,0,6.77,3.49l57-57a23.85,23.85,0,0,1-2.29-12.08,24,24,0,1,1,13.6,23.4l-57,57a4,4,0,0,0,3.49,6.77l124.61-20.77a16,16,0,0,0,12.35-10.16l21.77-58.07L243.31,104a16,16,0,0,0,0-22.63ZM208,116.68,139.32,48l24-24L232,92.68Z';
export const PEN_LINE = 'M246,92.68a13.94,13.94,0,0,0-4.1-9.9L173.21,14.1a14,14,0,0,0-19.8,0L124.68,42.83,66.22,64.76a14,14,0,0,0-8.9,10.8L34.08,215A6,6,0,0,0,40,222a6.61,6.61,0,0,0,1-.08l139.44-23.24a14,14,0,0,0,10.81-8.9l21.92-58.46,28.74-28.74A13.92,13.92,0,0,0,246,92.68Zm-66,92.89a2,2,0,0,1-1.54,1.27L57.49,207l52.87-52.88a26,26,0,1,0-8.48-8.48L49,198.53l20.17-121A2,2,0,0,1,70.43,76l56.06-21L201,129.51ZM110,132a14,14,0,1,1,14,14A14,14,0,0,1,110,132ZM233.41,94.1,208,119.51,136.48,48,161.9,22.58a2,2,0,0,1,2.83,0l68.68,68.69a2,2,0,0,1,0,2.83Z';
const POINT_FILL = 'M216,116v36a80,80,0,0,1-80,80c-44.18,0-55.81-24-93.32-90a20,20,0,0,1,34.64-20L96,152V44a20,20,0,0,1,40,0v56a20,20,0,0,1,40,0v16a20,20,0,0,1,40,0Z';
const POINT_LINE = 'M196,90a25.87,25.87,0,0,0-14.59,4.49A26,26,0,0,0,142,78.1V44a26,26,0,0,0-52,0v87l-7.53-12.1a26,26,0,0,0-45,26.07l4.67,8.25c34,60,48.07,84.77,93.86,84.77a86.1,86.1,0,0,0,86-86V116A26,26,0,0,0,196,90Zm14,62a74.09,74.09,0,0,1-74,74c-38.8,0-50-19.83-83.42-78.69L47.89,139l0,0A14,14,0,0,1,53,119.88,13.87,13.87,0,0,1,60,118a14,14,0,0,1,12.15,7l.1.17,18.68,30A6,6,0,0,0,102,152V44a14,14,0,0,1,28,0v68a6,6,0,0,0,12,0V100a14,14,0,0,1,28,0v20a6,6,0,0,0,12,0v-4a14,14,0,0,1,28,0Z';

/** 枠の中のお手本の線（D 草稿 A v2 の GHOST・1104×420 の座標）。左から右へ枠いっぱいに大きく */
export const SIGN_BOX_DEMO_PATH = 'M60 250 C120 80, 190 80, 210 210 S300 330, 360 180 S460 70, 520 200 S620 300, 700 160 S820 90, 880 230 L990 210';

/**
 * 署名欄の上に重ねる案内（大王 2026-10-11 草稿 ③ → 2026-10-30 A v2・D 草稿 AHmg1BUZx5oQRxmDovgBJu）。
 *
 * <p>いつも在る物: 枠の名前「ご署名欄」・下線。何も書いていない間だけ薄い大きな透かし「ご署名」と左の ×（触れたら 0.15 秒で消える）。
 * 指のお手本は枠の中で淡い青の線と半透明の手が一回だけ書く（{@code demoSeq}・key で頭から）。</p>
 *
 * <p>🔴 <b>全部 pointer-events: none の絵</b>。触れるのは下の canvas だけで、案内は署名の画像に入らない
 * （canvas の toDataURL は canvas の中身しか写さない・canvas の白地はそのまま）。</p>
 */
export function SignaturePadGuide({ box, demo, motion }: {
  box: { width: number; height: number };
  /** 枠の中の指のお手本（無ければ null）。fading＝触れられて消えている途中 */
  demo: { seq: number; fading?: boolean } | null;
  motion: boolean;
}) {
  const { t } = useI18n();
  const layout = signPadLayout(box);
  // 草稿は 420 の高さで 透かし 150px・下線の 170 上／× 44px・下線の 48 上。枠の実寸へ比で合わせる
  const k = box.height / 420;
  return <div className="counter-sign-pad__guide" aria-hidden="true" data-testid="counter-sign-guide">
    <span className="counter-sign-pad__wm" data-testid="counter-sign-watermark">
      <span className="counter-sign-pad__wmt" style={{ top: `${Math.round(layout.baselineY - 170 * k)}px`, fontSize: `${Math.round(150 * k)}px`, lineHeight: 1 }}>
        {t('counterTablet.sign.watermark')}
      </span>
      <span className="counter-sign-pad__x" style={{ top: `${Math.round(layout.baselineY - 48 * k)}px`, fontSize: `${Math.round(44 * k)}px` }}>×</span>
    </span>
    {demo && <svg key={demo.seq} className="counter-sign-pad__demo" viewBox="0 0 1104 420" focusable="false"
      data-testid="counter-sign-box-demo" data-motion={motion ? 'on' : 'off'} data-fading={demo.fading ? 'yes' : undefined}>
      <path className="counter-sign-pad__demo-path" d={SIGN_BOX_DEMO_PATH} pathLength={1} />
      {/* 手の指先（256 の絵の 116,24）を線の先へ。動きを減らす設定では線の終わりに置いたまま */}
      <g className="counter-sign-pad__demo-hand" transform={motion ? undefined : 'translate(990 210)'}>
        {motion && <animateMotion path={SIGN_BOX_DEMO_PATH} begin={`${SIGN_BOX_DEMO_DELAY_MS / 1000}s`} dur={`${SIGN_BOX_DEMO_WRITE_MS / 1000}s`} fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".42 0 .58 1" />}
        <g transform="scale(.22) translate(-116 -24)">
          <path fill="#ffffff" d={POINT_FILL} />
          <path fill="#0058b0" d={POINT_LINE} />
        </g>
      </g>
    </svg>}
    {/* 枠の名前「ご署名欄」の札は外した（精修 v1 ⑥・大王 11-03）: 透かしが既に「ご署名」と言っていて、枠の中の物が 5 つ重なっていた */}
    <span className="counter-sign-pad__baseline" style={{ top: `${layout.baselineY}px` }} />
  </div>;
}

/**
 * 「お手本を見る」（利用目的の行の右端・D 草稿 AFxPsojMqiX3E3KrDQnMCB）。押すと枠の中で指のお手本をもう一回（A v2）。
 * 外寸は「ペンでも書けます」と同じ札。いつも在る（出し入れで行を動かさない・裁定 111）
 */
/** 署名の道具の列（一画戻す・書き直す・お手本を見る）の共通の見た目（精修 v2 ⑤）。
 *  灰色の枠・白地で 3 つとも同じ顔。押せるかどうかは字の濃さだけで見せる（地や枠を変えない） */
export const SIGN_TOOL_CLASS = 'counter-press inline-flex h-[52px] shrink-0 items-center gap-1 whitespace-nowrap rounded-2xl border-2 border-slate-300 bg-white px-4 text-xl font-bold text-slate-800 disabled:border-neutral-200 disabled:text-neutral-400';

export function ShowExampleChip({ onClick, disabled, tall = false }: { onClick: () => void; disabled?: boolean;
  /** 道具の列（一画戻す・書き直す と並ぶ・精修 v1 ⑥）では隣と同じ顔（SIGN_TOOL_CLASS） */
  tall?: boolean }) {
  const { t } = useI18n();
  return <button type="button" className={tall ? `${SIGN_TOOL_CLASS} gap-2` : 'counter-sign-pad__way counter-press shrink-0'} data-testid="counter-sign-show-example"
    data-tool={tall ? 'yes' : undefined} disabled={disabled} onClick={onClick}>
    <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true" fill="none" stroke={tall ? 'currentColor' : '#0058b0'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      width={tall ? 24 : undefined} height={tall ? 24 : undefined}>
      <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" />
    </svg>
    {t('counterTablet.sign.showExample')}
  </button>;
}

/** 「ペンでも書けます」。枠の外（頁の副文の行の右端）に置く —— 枠の中に字を置かない（改版 2） */
export function SignWays({ onPen }: { onPen?: () => void } = {}) {
  const { t } = useI18n();
  const pen = <>
    <svg viewBox="0 0 256 256" focusable="false" aria-hidden="true"><path fill="#0058b0" d={PEN_LINE} /></svg>
    {t('counterTablet.sign.byPen')}
  </>;
  return <span className="counter-sign-ways" data-testid="counter-sign-ways">
    {/* 「指でなぞって書けます」の札は A（2026-10-30）で外した —— 大字の案内に席を譲る（8 秒の段が「指でも、ペンでも」と言う） */}
    {/* 「ペンでも書けます」は押せる札（D 草稿 一-1・大王 10-25）。同じ外寸のまま —— 枠線は内側の影で描き、行の高さも幅も変えない（裁定 111） */}
    {onPen
      ? <button type="button" className="counter-sign-pad__way counter-press" data-testid="counter-sign-pen-chip" onClick={onPen}>{pen}</button>
      : <span className="counter-sign-pad__way">{pen}</span>}
  </span>;
}

/**
 * 枠の上の大きい案内の行（A・D 草稿 AHmg1BUZx5oQRxmDovgBJu）。頁の副文の場所で、字だけが段ごとに替わる
 * （高さ 40px・折り返さない・入り切らなければ省略 —— 行の高さが動けば署名欄の大きさが動く・裁定 111）。
 * 段は {@link signLinePhase}。8 秒書かなければ浅い青の地（nudge）、触れたら矢印が ↘ になって止まる。
 */
export function SignGuideLine({ phase, submitLabel, clearLabel }: { phase: SignLinePhase; submitLabel: string; clearLabel: string }) {
  const { t } = useI18n();
  const text = t(SIGN_LINE_KEY[phase], { submit: submitLabel, clear: clearLabel });
  const next = phase === 'writing' || phase === 'done';
  return <span className="counter-sign-line" data-testid="counter-sign-line" data-phase={phase}
    data-em={phase === 'nudge' ? 'yes' : 'no'} data-arrow={next ? 'next' : 'down'} title={text}>
    <span className="counter-sign-line__arrow" aria-hidden="true">{next ? '↘' : '↓'}</span>
    <span className="counter-sign-line__text">{text}</span>
  </span>;
}
