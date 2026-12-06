import { sendPcTrace } from '../../api/pcTrace';
import { getPcTrace } from '../../hooks/usePcTrace';
import { pcTraceUuid } from './pcTraceUuid';
import { scaleFieldOfCol } from '../scaleTake';
import type { PcTraceEventOut } from './pcTraceTypes';

/**
 * 使い方の記録（大王 2026-11-09 問答卡「開単＋大秤＋秤履歴の使われ方を追い、3 日ごとに改善案」）。
 * 開単軌跡（pc_trace_events）へ MILESTONE として載せる。後端は target を自由文字列で受けるので後端の変更は無い。
 *
 * 🔴 meta に載せてよいのは<b>種類・回数・行番号・ミリ秒・真偽</b>だけ。車号・伝票番号・重量・客の名前など
 *    打った値・読んだ値は載せない（usageTrace.test が番をする）。
 * 🔴 開単頁が出ていれば今のタブの軌跡へ。出ていない（メニューから開いた大秤履歴）ときは頁ごとの小さな軌跡を
 *    自前で送る。会社設定で記録が切られていれば後端が 0 件で受ける（PcTraceService の enabled）。
 * 🔴 ここの失敗は画面へ漏らさない。
 */
export type UsageMilestone =
  // 大秤（開単頁）
  | 'SCALE_PRESS'          // 取り入れを押した（via: F8 / F9 / shiftF9 / band / ghost / card / small）
  | 'SCALE_TAKE'           // 取り入れの結果（ok: 入った／入らなかった）
  | 'SCALE_RESERVE'        // 安定待ちの予約を立てた（kind: stable＝揺れている車に押した／truck＝700kg 未満で押して車を待つ）
  | 'SCALE_RESERVE_END'    // 予約の行方（end: fire / cancel / changed / timeout / end＝別のタブの車・ありえない値で黙ってやめた / hidden＝タブを離れた・格が退いた / toTruck・kind）
  | 'SCALE_PRIME'          // 別のタブの車・ありえない値で 1 回目に押した（kind: other / impossible・2 回目に入れれば via が wait:press2 等）
  | 'SCALE_COPY'           // Ctrl+Shift+D（前の行の値を写す）
  | 'SCALE_VALUE_EDITED'   // 秤で入れた値を手で変えた・消した（印が外れた）
  | 'SCALE_WAKE'           // 灰に退いた大秤の格を呼び戻した（via: button / key / shiftF9 / F8 / F9 / copy / weightCell / printSkip / printFail / ipad・reason: small＝小秤の単で退いていた）
  // 大秤履歴
  | 'SCALE_HISTORY_OPEN'   // 開いた（from: slip / menu）
  | 'SCALE_HISTORY_QUERY'  // 検索した（kinds: slip/plate/weight/none・range・filter・read・hours）
  | 'SCALE_HISTORY_SELECT' // 一覧の行を開いた（what: reading / slip / cell）
  | 'SCALE_HISTORY_COPY'   // 値を写した
  | 'SCALE_HISTORY_USE'    // 開単の格へ書いた（ok）
  | 'SCALE_HISTORY_UNDO'   // 書いたのを戻した
  | 'SCALE_HISTORY_CLOSE' // 閉じた（openMs: 開いていた時間・used: 書いたか・selects: 何行見たか）
  | 'SCALE_HISTORY_FILTER' // 見方・状態・絞り込み・並びを変えた（what・by: key/mouse・view）。客の名前は入れない
  // 商品選択（裁定 201〔仮番〕第 2 期 ⑬・大王 2026-11-06 批「関閉・拖拽・撤销・还原・恢复を開単軌跡へ」）
  | 'PS_CLOSE'       // 選ばずに閉じた（by: esc / blank / button / backdrop・openMs: 開いていた時間・drags: 掴んで離した回数）
  | 'PS_DRAG'        // 札・見出しを掴んで離した（kind: item / block・end: moved / cancel / recat / tooShort）
  | 'PS_UNDO'        // 「元に戻す」（what: recat 分類変更 / remove 選択肢から外す・ok）
  | 'PS_TPL_REVERT'  // 当てた模板から変えたのを模板へ戻した（diffs: 戻した差の数）
  | 'PS_TPL_RESTORE' // 模板を戻した（what: trash 回収箱から / version 版の一覧から・ok）
  // 新しい版の知らせ（全頁・Layout の AppNewBuildNotice）。page: 出た頁の先頭の区切り（dashboard / cash / history / new-slip …）
  | 'BUILD_BANNER_SHOWN'  // 知らせが出た（1 回出るごとに 1 件・unsaved: 未保存のタブが在ったか）
  | 'BUILD_BANNER_OPEN'   // 菜单栏の「新しい版」の札を押して説明を開いた（shownMs: 出てから押すまで）
  | 'BUILD_BANNER_RELOAD' // 「今すぐ読み込み直す」を押した（shownMs: 出てから押すまで）
  // 更新内容（大王 2026-11-19）。BUILD_BANNER_SHOWN の notes＝一覧に出た件数（-1＝読めなかった）
  | 'RELEASE_NOTES_OPEN' // 「更新済み」の札（kind: updated・count: 件数）／ロゴを押して回看（kind: history）を開いた
  // OCR 画面の生中継（大王 2026-11-20）。1 分ごとに PC へ映るまでの遅れを畳んだ件数・ミリ秒だけ（utils/counterScreenLagStats）
  | 'SCREEN_LIVE_LAG';

type Meta = Record<string, string | number | boolean | null | string[]>;

const PAGE_FLUSH_MS = 5000;
let pageTraceId: string | null = null;
let queue: PcTraceEventOut[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let hideInstalled = false;

/** 開単の追跡器と同じ鍵・同じ形（UUID）。後端 BatchIn.browserId は UUID なので、それ以外は束ごと断られる（Codex P2） */
let memoBrowserId: string | null = null;
function browserId(): string {
  try {
    const cur = localStorage.getItem('pcTrace.browserId');
    if (cur) return cur;
    const id = pcTraceUuid();
    localStorage.setItem('pcTrace.browserId', id);
    return id;
  } catch {
    if (!memoBrowserId) memoBrowserId = pcTraceUuid(); // 読み書きできないブラウザはこの頁の間だけの UUID
    return memoBrowserId;
  }
}

function flushPage(keepalive: boolean): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.length) return;
  const events = queue.splice(0, 200);
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
  sendPcTrace({ appVersion: version, browserId: browserId(), events }, keepalive).catch(() => undefined);
}

function recordPage(name: UsageMilestone, meta: Meta | undefined, pageKey: string): void {
  if (!pageTraceId) pageTraceId = pcTraceUuid();
  queue.push({ eventUid: pcTraceUuid(), traceId: pageTraceId, pcTabKey: pageKey, type: 'MILESTONE', target: name, meta, clientTs: Date.now() });
  if (!hideInstalled && typeof window !== 'undefined') {
    hideInstalled = true;
    window.addEventListener('pagehide', () => { try { flushPage(true); } catch { /* 捨てる */ } });
  }
  if (queue.length >= 50) flushPage(false);
  else if (!timer) timer = setTimeout(() => { try { flushPage(false); } catch { /* 捨てる */ } }, PAGE_FLUSH_MS);
}

/** 待っている頁の記録をいま keepalive で送る（頁を離れる直前に自分で畳んだ分を載せてから呼ぶ・Codex P2 #1788） */
export function flushUsageNow(): void {
  try { flushPage(true); } catch { /* 捨てる */ }
}

/** 頁ごとの軌跡を切る（メニューの大秤履歴を閉じた・開き直した） */
export function endUsagePage(): void {
  try { flushPage(false); } catch { /* 捨てる */ }
  pageTraceId = null;
}

/**
 * 使い方を 1 件記録する。where:
 *  - 文字列 = その開単の軌跡の鍵（pcTraceKey）。非同期の結果は<b>押した時の鍵</b>を渡す —— 応答までにタブを替えられても別の伝票へ載らない（Codex P2）
 *  - true   = 今見えているタブの軌跡
 *  - false  = 頁の軌跡（メニューの大秤履歴）
 * 開単頁が無ければ頁の軌跡へ回す。pageKey は頁の軌跡の札（既定は大秤履歴・全頁の知らせは 'page:app'）。
 */
export function traceUsage(name: UsageMilestone, meta?: Meta, where: boolean | string = true, pageKey = 'page:scale-history'): void {
  try {
    const h = where === false ? null : getPcTrace(typeof where === 'string' ? where : undefined);
    // PcTraceMilestone は開単の段だけの型。使い方の名前は後端では同じ自由文字列
    if (h) h.milestone(name as never, meta);
    else recordPage(name, meta, pageKey);
  } catch { /* 記録は営業を止めない */ }
}

/**
 * 非同期の取り入れの結果を、<b>押した時に決めた鍵</b>の軌跡へ載せる（応答までにタブを替えられても元の伝票へ・Codex P2／A #1471 M8）。
 * 成功（seq が null 以外）・失敗・拒否の 3 通りとも 1 件だけ記録し、p はそのまま返す。
 */
export function traceTakeResult<T>(p: Promise<T>, meta: Meta, key: string): Promise<T> {
  p.then((seq) => {
    traceUsage('SCALE_TAKE', { ...meta, ok: seq != null }, key);
    if (seq != null) markScaleFilled(meta, key);
  }, () => traceUsage('SCALE_TAKE', { ...meta, ok: false }, key));
  return p;
}

/** 秤が入れた欄に AUTO の印（打った値と分けて数える）。列が総重量・皮重でなければ何もしない。値は残さない */
function markScaleFilled(meta: Meta, key: string): void {
  try {
    const col = typeof meta.col === 'number' ? meta.col : NaN;
    const kind = scaleFieldOfCol(col);
    if (!kind) return;
    const row = typeof meta.row === 'number' ? meta.row : undefined;
    getPcTrace(key)?.markFilled(kind === 'gross' ? 'grossWeight' : 'emptyWeight', 'AUTO', row === undefined ? undefined : { row });
  } catch { /* 記録は営業を止めない */ }
}

/** テストだけが呼ぶ */
export function resetUsageTraceForTest(): void {
  memoBrowserId = null;
  pageTraceId = null; queue = []; if (timer) clearTimeout(timer); timer = null; hideInstalled = false;
}
