import type { CounterDeviceHolder } from '../api/counter';
import type { TranslateParams, TranslationKey } from '../i18n';

/**
 * 「その iPad は別の客の接客中です」と断られたとき、操作員に<b>出口</b>を渡す判断
 * （大王 2026-09-20）。
 *
 * <h2>なぜ要るのか</h2>
 *
 * <p>大王の原話:「我知道现在就只有一个 iPad，他这个单进程的、单线程的……
 * 我可能我光看标签我就不知道是哪个标签现在之内利用这个摄像头、利用这个客户 OCR 系统。
 * 是不是应该加一个这样的连接按钮，一点就到那个正在利用这个摄像头 OCR 系统的页面去了」</p>
 *
 * <p>受付は PC 1 台につき iPad 1 台・同時に 1 件しか走らない。だから車を見て先に
 * タブだけ起こしておく運用では、<b>どのタブが iPad を握っているのかが画面のどこにも出ていない</b>。
 * 断り文は車号を言うが、その車号のタブが<b>どこに在るか</b>は言わない。</p>
 *
 * <h2>🔴 判断をここに寄せる理由</h2>
 *
 * <p>「跳べるか／誰と言えるか」を JSX の中に書くと、これらの頁には描画テストが無いので
 * 誰も守れない（CLAUDE.md「判断不要直接写在 JSX 里」）。文言は呼び出し側が i18n で組む ——
 * ここは<b>材料だけ</b>返す。</p>
 */

/** 占用者が判ったときに操作員へ見せる形。 */
export type CounterBusyNotice =
  /** その伝票タブはこの画面に在る。押せば跳べる */
  | { kind: 'JUMP'; tabKey: string; plateNo: string | null; sinceMinutes: number | null }
  /**
   * 🔴 別の PC・別の窓から起こされた受付。<b>釦は出さない</b> ——
   * 押しても何も起きない釦は、出口が無いのと同じ（memory: `guard-must-offer-an-exit`）。
   */
  | { kind: 'ELSEWHERE'; operatorName: string | null; plateNo: string | null;
      sinceMinutes: number | null }
  /** 占めているのがこのタブ自身。跳ぶ先が自分なので釦にならない */
  | { kind: 'SELF'; plateNo: string | null; sinceMinutes: number | null }
  /**
   * 占用者が判らない。<b>後端の断り文をそのまま出す</b> ——
   * 離線した iPad を前に「○○さんが使用中」と出すと、電源を入れるべき人が
   * 他人を探しに行く（memory: `merging-two-judgments-drops-vocabulary`）。
   */
  | { kind: 'PLAIN' };

/**
 * 後端の時刻は<b>時間帯を書かない JST</b>（`LocalDateTime` をそのまま JSON へ）。
 *
 * <p>時間帯の無い日時を `new Date()` に渡すと<b>実行環境の時区</b>で読まれる。
 * 店の PC は JST なので合うが、CI（UTC）や海外の端末では 9 時間ずれ、
 * 「540 分前から接客中」と出る。<b>書いた時計で読む</b>（`db-default-timestamp-server-tz-trap`
 * と同じ規律）。</p>
 */
function parseJst(value: string | null | undefined): Date | null {
  if (!value) return null;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value);
  const d = new Date(hasZone ? value : `${value}+09:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function minutesSince(value: string | null | undefined, now: Date): number | null {
  const since = parseJst(value);
  if (since == null) return null;
  const minutes = Math.floor((now.getTime() - since.getTime()) / 60_000);
  return minutes < 0 ? 0 : minutes;
}

export function resolveCounterBusyNotice(input: {
  /** 後端が返した占用者。`null`/`undefined` = 誰も居ない・判らない */
  live: CounterDeviceHolder | null | undefined;
  /** いまこの画面に開いている伝票タブの id（= `pc_tab_key` と同じ値） */
  openTabIds: string[];
  currentTabId: string;
  now: Date;
}): CounterBusyNotice {
  const { live, openTabIds, currentTabId, now } = input;
  if (!live) return { kind: 'PLAIN' };

  const plateNo = live.plateNo ?? null;
  const sinceMinutes = minutesSince(live.since, now);
  const tabKey = live.pcTabKey ?? null;

  if (tabKey && tabKey === currentTabId) return { kind: 'SELF', plateNo, sinceMinutes };
  if (tabKey && openTabIds.includes(tabKey)) {
    return { kind: 'JUMP', tabKey, plateNo, sinceMinutes };
  }
  return { kind: 'ELSEWHERE', operatorName: live.operatorName ?? null, plateNo, sinceMinutes };
}

/** 画面に出す形。{@code jumpTo} が入っているときだけ釦を出す。 */
export interface CounterBusyFace {
  /** 太字で出す一行。後端の断り文に「誰が・いつから」を足したもの */
  message: string;
  /** 押したら移る先の伝票タブ id。無ければ釦を出さない */
  jumpTo: string | null;
  /** 釦の文字。{@code jumpTo} が在るときだけ入る */
  actionLabel: string | null;
}

/**
 * {@link CounterBusyNotice} を画面の言葉へ。
 *
 * <p>🔴 <b>後端の断り文（{@code refusal}）を捨てない。</b> 断る理由の正本は後端に在り、
 * そこには出口（「先に『一時中断』を押すか、完了させてください」）が書いてある。
 * ここが足すのは<b>「その一時中断を押しに行く先」</b>だけ。</p>
 */
export function describeCounterBusyNotice(
  notice: CounterBusyNotice,
  refusal: string,
  t: (key: TranslationKey, params?: TranslateParams) => string,
): CounterBusyFace {
  const since = notice.kind === 'PLAIN' || notice.sinceMinutes == null
    ? null
    : t('counterStrip.busySince', { minutes: String(notice.sinceMinutes) });

  const withSince = (head: string) => (since ? `${head}（${since}）` : head);

  switch (notice.kind) {
    case 'JUMP':
      return {
        message: withSince(refusal),
        jumpTo: notice.tabKey,
        actionLabel: notice.plateNo
          ? t('counterStrip.busyJump.withPlate', { plate: notice.plateNo })
          : t('counterStrip.busyJump.noPlate'),
      };
    case 'ELSEWHERE':
      return {
        message: `${refusal}\n${withSince(notice.operatorName
          ? t('counterStrip.busyElsewhere.withName', { who: notice.operatorName })
          : t('counterStrip.busyElsewhere.noName'))}`,
        jumpTo: null,
        actionLabel: null,
      };
    case 'SELF':
      // 🔴 跳ぶ先が自分自身。車号を言う断り文は<b>目の前のこの伝票</b>を指していて意味が通らないので、
      //    後端の一文ではなく「この伝票が使っている」と言い切る（出口は受付条の一時中断）
      return { message: withSince(t('counterStrip.busySelf')), jumpTo: null, actionLabel: null };
    case 'PLAIN':
    default:
      return { message: refusal, jumpTo: null, actionLabel: null };
  }
}
