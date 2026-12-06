import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiErrorMessage } from '../api/client';
import { tNow } from '../utils/tNow';
import {
  idDocumentApi,
  type DocumentSide,
  type ScanJob,
  type ScanJobMode,
} from '../api/idDocuments';
import { isScanJobTerminal, scanJobPrintsCopy, scanJobTimedOut } from '../utils/idDocument';

/**
 * 依頼が通らなかったときの既定の理由。
 *
 * <p>🔴 <b>空文字を入れない。</b>画面は真値で分岐するので、空だと「失敗した」面が
 * 出ないまま待機の顔が続く。後端が落ちて手前の nginx が本文の無い 5xx を返す日に、
 * 押した人は原稿台の前で 200 秒待たされ、逃げ道の「ファイルを選ぶ」も出ない。</p>
 */
function t_failedFallback(): string {
  return tNow('idScan.requestFailed');
}

/** 輪詢の間隔。人が原稿台の前で待つ時間なので、遅すぎると「壊れている」に見える */
const POLL_INTERVAL_MS = 1500;

/**
 * 読み取りが終わってから、紙のコピーの結果を待つ窓。
 * <b>先に画像を上げてから印刷する</b>（大王の裁定 3）ので、印刷が転んでも控えは残る。
 * 待ちきれなくても「保存されていない」わけではない。
 */
const PRINT_RESULT_WINDOW_MS = 40_000;

/**
 * 複合機へのスキャン依頼 1 件の面倒を見る。
 *
 * <p><b>止める条件を全部ひとつの式に集める。</b>輪詢を止め忘れると、
 * 弾窗を閉じたあとも 1.5 秒ごとに要求が飛び続ける（この画面は一日中開いている）。
 * 逆に早く止めると<b>成功したスキャンを取りこぼす</b>ので、
 * 「知らない状態」は終端に数えない（`describeScanJob` と同じ方針）。</p>
 */
export function useScanJob(customerId?: number | null) {
  const [job, setJob] = useState<ScanJob | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  /** 代理が居ない・複合機が ERROR（後端が 409 で断った）。ファイル選択へ誘導する */
  const [offline, setOffline] = useState(false);
  const [offlineReason, setOfflineReason] = useState<string | null>(null);
  /** 409 以外の失敗。offline と混ぜない（原因が違うと打つ手も違う） */
  const [startError, setStartError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [printWaitOver, setPrintWaitOver] = useState(false);
  const doneAtRef = useRef<number | null>(null);
  /** 締切での取消は 1 回だけ。輪詢の中から呼ぶので、無いと毎回飛ぶ */
  const cancelSentRef = useRef(false);

  const reset = useCallback(() => {
    setJob(null);
    setStartedAt(null);
    setOffline(false);
    setOfflineReason(null);
    setStartError(null);
    setTimedOut(false);
    setPrintWaitOver(false);
    doneAtRef.current = null;
    cancelSentRef.current = false;
  }, []);

  // 客が変われば前の依頼は自分のものではない（伝票画面は車号を打つたびに客が変わる）
  useEffect(() => {
    reset();
  }, [customerId, reset]);

  const start = useCallback(
    async (side: DocumentSide, mode: ScanJobMode = 'SCAN_AND_COPY') => {
      if (customerId == null) return;
      reset();
      setStarting(true);
      try {
        const res = await idDocumentApi.createScanJob(customerId, { side, mode });
        setJob(res.data ?? null);
        setStartedAt(Date.now());
      } catch (err) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 409) {
          // 後端は理由（心跳切れ / scanner ERROR）を本文に載せる契約
          setOffline(true);
          setOfflineReason(getApiErrorMessage(err, ''));
        } else {
          // 🔴 **空文字にしない。** 画面は `scan.startError ?` の真値で分岐するので、
          //    空文字だと「失敗した」面が出ず、**スキャナ待機中のまま 200 秒**放置される
          //    （後端が落ちて nginx が本文の無い 5xx を返す日に実際にこうなる）。
          //    そのとき「ファイルを選ぶ」逃げ道も出ないので、人は行き止まりになる。
          setStartError(getApiErrorMessage(err, t_failedFallback()));
        }
      } finally {
        setStarting(false);
      }
    },
    [customerId, reset]
  );

  const cancel = useCallback(async () => {
    if (customerId == null || job == null) return;
    cancelSentRef.current = true;
    try {
      await idDocumentApi.cancelScanJob(customerId, job.id);
    } catch {
      // 既に終わっている・取り消せない — どちらでも画面は「中止」で閉じてよい
    }
    setJob((prev) => (prev ? { ...prev, status: 'CANCELLED' } : prev));
  }, [customerId, job]);

  const jobId = job?.id;
  const jobStatus = job?.status;
  const terminal = isScanJobTerminal(jobStatus);
  /**
   * DONE でも、紙のコピーを頼んでいて結果がまだ届いていない間は見に行く。
   *
   * <p>「紙を頼んだか」は {@code scanJobPrintsCopy} が決める（{@code printCopy} を
   * 直接読まない）—— スキャンだけの便で 40 秒待つと、終わっているのに
   * 画面が動き続けているように見える。</p>
   */
  const waitingForPrint =
    job != null &&
    job.status === 'DONE' &&
    scanJobPrintsCopy(job) &&
    job.printed == null &&
    job.printError == null;

  useEffect(() => {
    if (jobStatus === 'DONE' && doneAtRef.current == null) doneAtRef.current = Date.now();
  }, [jobStatus]);

  const polling =
    customerId != null && jobId != null && !timedOut && !printWaitOver && (!terminal || waitingForPrint);

  useEffect(() => {
    if (!polling || customerId == null || jobId == null) return;
    let alive = true;
    const timer = window.setInterval(() => {
      const now = Date.now();
      // ① 画面側の締切（200 秒）。後端の失効を待たずに人を解放する
      if (!terminal && startedAt != null && scanJobTimedOut(startedAt, now)) {
        if (alive) setTimedOut(true);
        if (!cancelSentRef.current) {
          cancelSentRef.current = true;
          idDocumentApi.cancelScanJob(customerId, jobId).catch(() => {});
        }
        return;
      }
      // ② 印刷結果の待ち（DONE から 40 秒）。来なくても画像は既に保存済み
      if (terminal && doneAtRef.current != null && now - doneAtRef.current > PRINT_RESULT_WINDOW_MS) {
        if (alive) setPrintWaitOver(true);
        return;
      }
      idDocumentApi
        .getScanJob(customerId, jobId)
        .then((res) => {
          if (alive && res.data) setJob(res.data);
        })
        .catch(() => {
          // 一度の失敗で輪詢を止めない（事務所の回線は時々切れる）
        });
    }, POLL_INTERVAL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [polling, customerId, jobId, terminal, startedAt]);

  return {
    job,
    startedAt,
    starting,
    offline,
    offlineReason,
    startError,
    timedOut,
    /** 印刷結果を待つ窓（DONE から 40 秒）を過ぎた。画面が「印刷中…」で固まらないための材料 */
    printWaitOver,
    start,
    cancel,
    reset,
  };
}
