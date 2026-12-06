import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import {
  idDocumentApi,
  type DocumentSide,
  type IdDocumentOcrResult,
} from '../../api/idDocuments';
import { useConfirm } from '../../hooks/useConfirm';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import {
  buildApplyPayload,
  formatIdDocumentDate,
  resolveOcrApplyDefaults,
  type OcrApplyRow,
} from '../../utils/idDocument';
import { Button, Input } from '../ui';
import ReservedSlot from '../ui/ReservedSlot';

/** OCR は非同期。ここまで待って PENDING のままなら「あとで顧客管理から」に倒す */
const OCR_WINDOW_MS = 45_000;
const OCR_POLL_MS = 2_000;

/** 一時的な通信の失敗をこの回数まで見送る（超えたら諦めて「読み取れず」へ） */
const OCR_MAX_CONSECUTIVE_ERRORS = 2;

/**
 * 読み取った内容を顧客情報へ入れるかを決める面。<b>入口が何であっても 1 つ</b>。
 *
 * <h2>なぜ部品として切り出したか</h2>
 *
 * <p>第 2 便 2-B で伝票画面の弾窓が消え、読み取り結果は<b>帯の下でその場に開く</b>
 * （大王の裁定 2026-09-05）。一方で顧客管理・顧客詳細からは従来どおり弾窓で開く。
 * 面を 2 つ書くと、<b>同じ判断が 2 か所にあって片方だけ直る</b>形になる ——
 * このリポジトリが `docNo` の変換で実際に踏んだ穴がそれ。</p>
 *
 * <h2>🔴 現在値は ref から読む</h2>
 *
 * <p>読み取りの輪詢は待ち始めた時点の閉包で走る。そこから props の
 * {@code current} を読むと<b>取り直した後の値が届かない</b> —— 届かないと
 * 「顧客側は空」と誤認して全項目に既定でチェックが入り、
 * <b>実在する住所・生年月日を黙って上書きする</b>（顧客管理から開いた
 * スキャン経路で実際にそうなっていた）。</p>
 *
 * <h2>🔴 「入れない」は「見た」という記録でもある</h2>
 *
 * <p>V77 の {@code ocr_reviewed_at} に書き手が居ないと、待办一覧が
 * <b>ゼロに到達できない</b>（`applyOcr` は 1 項目も選ばないと 400 で弾く）。
 * 顧客マスタが既に正しいお客様には出口が無く、琥珀の小札が永久に残り、
 * 「消えないことで介入感を作る」仕掛けが<b>常時鳴る警報</b>に化ける。
 * だからこの釦は <b>1 件も送らないが、見た印は押す</b>。</p>
 */
export default function OcrApplyPanel({
  customerId,
  side,
  customerName,
  current,
  startedAt,
  onApplied,
  onFinished,
  onBusyChange,
  simple = false,
  contactId,
}: {
  customerId: number;
  side: DocumentSide;
  /**
   * 法人の司機の写し（その担当者）。未指定は顧客本人・会社そのものの写し。
   * 🔴 司機の写しでは「申告として顧客情報へ転記」を出さない —— 転記先は会社の主档で、司機の証件の氏名・住所を会社へ書くことになる
   */
  contactId?: number;
  /** 突き合わせの「現在」側の氏名。顧客マスタの値ではなく<b>画面が持っている名前</b> */
  customerName: string;
  /** 顧客マスタの現在値。親が取り直したら新しい値を渡す（下の ref が拾う） */
  current: { address?: string | null; birthDate?: string | null; docNo?: string | null };
  /**
   * 待ち始めた時刻。<b>値が変わると待ち直す</b>ので、撮り直しのたびに
   * 新しい `Date.now()` を渡すこと（同じ値のままだと 2 回目を待たない）。
   */
  startedAt: number;
  /** 顧客情報へ実際に書いた項目（顧客档の欄名） */
  /** 反映が終わった合図。🔴 <b>反映した値は渡さない</b>（V96）—— 渡すと呼び出し側の
   *  編集フォームへ流れ込み、人が「保存」を押した瞬間に証件の値が customers へ着地する */
  onApplied: () => void;
  /** この面はもう用済み。<b>理由の 1 行</b>を渡す（呼び出し側が出し方を決める） */
  onFinished: (messageKey: TranslationKey) => void;
  /**
   * 送信中かどうか。<b>宿主が「閉じさせない」を守るために要る</b> ——
   * 送りかけで弾窓を閉じると、書けたのか書けなかったのかが誰にも分からなくなる。
   */
  onBusyChange?: (busy: boolean) => void;
  /**
   * 伝票画面（受付で証件を読んだ直後）用の簡素な面（大王 2026-10-08「全部一致なら弾窓を出さない・差異だけ・ボタンは 2 つ」）。
   * ① 全項目が現在の記録と一致 → 窓を出さず自動で「核対済み」（監査の本文は「自動核対」・確認時刻は従来どおり）
   * ② 差異あり → 差異のある項目だけを既定で選んで出し、「採用して続ける」「更新せず続ける」の 2 つだけ。
   * 証件の控えの扱い・台帳の口径は変えない（採用は従来の「控えへ残す」と同じ呼び出し）。
   */
  simple?: boolean;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState<OcrApplyRow[]>([]);
  const [ocr, setOcr] = useState<IdDocumentOcrResult | null>(null);
  const [waiting, setWaiting] = useState(true);
  const [applying, setApplying] = useState(false);
  const [cardName, setCardName] = useState('');
  const [cardPhone, setCardPhone] = useState('');
  const [cardPrimary, setCardPrimary] = useState(false);
  // 自動で入った印と、人が明示した選択を分ける。新しい読み取りでだけ捨てる。
  const manualChoicesRef = useRef(new Map<OcrApplyRow['field'], boolean>());

  /** 簡素な面では差異のある項目だけを、既定で選んで出す。通常の面は従来のまま */
  const shapeRows = (all: OcrApplyRow[]): OcrApplyRow[] =>
    simple ? all.filter((row) => row.decision !== 'same').map((row) => ({ ...row, checked: true })) : all;
  /** 🔴 輪詢の閉包から読む現在値。props をそのまま読むと古い値で突き合わせる */
  const currentRef = useRef(current);
  currentRef.current = current;
  const nameRef = useRef(customerName);
  nameRef.current = customerName;

  const finishRef = useRef(onFinished);
  finishRef.current = onFinished;
  const busyRef = useRef(onBusyChange);
  busyRef.current = onBusyChange;

  useEffect(() => {
    busyRef.current?.(applying);
  }, [applying]);

  /**
   * 🔴 消えるときは必ず「もう送っていない」と言い残す。
   *
   * <p>反映が成功すると、この面は同じ tick で用済みになって外される。
   * 外れたあとに `setApplying(false)` を流しても宿主には届かないので、
   * 宿主は<b>送信中のまま固まり、弾窓が二度と閉じられなくなる</b>
   * （実際に踏んだ。描画テストが赤で捕まえた）。</p>
   */
  useEffect(
    () => () => {
      busyRef.current?.(false);
    },
    []
  );

  /* ── 新しい読み取りを待つ。同じ版の再取得で人の選択を初期化しない ── */
  useEffect(() => {
    let alive = true;
    let consecutiveErrors = 0;
    let loaded = false;
    let inFlight = false;
    let finished = false;
    let lastResultKey: string | null = null;
    manualChoicesRef.current.clear();
    setWaiting(true);
    setRows([]);
    setOcr(null);
    const tick = () => {
      if (finished || inFlight) return;
      if (!loaded && Date.now() - startedAt > OCR_WINDOW_MS) {
        // 読み取りは後端で続いている。ここで待つのをやめるだけ
        finished = true;
        if (alive) finishRef.current('idDoc.ocr.pending');
        return;
      }
      inFlight = true;
      idDocumentApi
        .getOcr(customerId, side, contactId)
        .then((res) => {
          if (!alive) return;
          consecutiveErrors = 0;
          const result = res.data ?? null;
          if (!result || result.ocrStatus === 'PENDING') return;
          loaded = true;
          // 抽出時刻が変われば同じ値でも新しい読み取り。欄順だけの差は同じ版。
          const resultKey = JSON.stringify([
            result.extractedAt ?? null,
            Object.entries(result.fields ?? {}).sort(([a], [b]) => a.localeCompare(b)),
          ]);
          if (resultKey === lastResultKey) return;
          lastResultKey = resultKey;
          manualChoicesRef.current.clear();
          setOcr(result);
          if (result.fields?.docType === '名刺') {
            setCardName(result.fields.contactName ?? '');
            setCardPhone(result.fields.phone ?? '');
            setWaiting(false);
            return;
          }
          const cur = currentRef.current;
          const next = resolveOcrApplyDefaults(
            {
              name: nameRef.current,
              address: cur.address,
              birthDate: cur.birthDate,
              docNo: cur.docNo,
            },
            result.fields
          );
          if (next.length === 0) {
            setWaiting(false);
            finished = true;
            finishRef.current('idDoc.ocr.none');
            return;
          }
          if (simple && next.every((row) => row.decision === 'same')) {
            // 全項目が現在の記録と一致: 人に何も選ばせない。自動で核対済みにして用済みにする。
            // 記録できなかったときだけ、従来どおり人が押せる形で出す（印が付かないまま消えない）
            finished = true;
            void idDocumentApi.markOcrReviewed(customerId, side, true, contactId).then(() => {
              if (alive) finishRef.current('idDoc.ocr.reviewedAuto');
            }).catch((err) => {
              if (!alive) return;
              toast.error(getApiErrorMessage(err, t('idDoc.ocr.reviewFailed')));
              setRows(next);
              setWaiting(false);
            });
            return;
          }
          setWaiting(false);
          setRows(shapeRows(next));
        })
        .catch(() => {
          if (!alive) return;
          // 事務所の回線は時々切れる。一度の失敗で 45 秒の待ちを畳まない
          consecutiveErrors += 1;
          if (!loaded && consecutiveErrors > OCR_MAX_CONSECUTIVE_ERRORS) {
            finished = true;
            finishRef.current('idDoc.ocr.none');
          }
        })
        .finally(() => { inFlight = false; });
    };
    tick();
    const timer = window.setInterval(tick, OCR_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [customerId, side, startedAt, contactId]);

  // 既存資料が非同期で変わったら、次の poll を待たず比較し直す。
  // 同じ OCR の人手の選択は保つが、新しい conflict に旧 auto-fill の印を持ち込まない。
  useEffect(() => {
    if (!ocr?.fields || ocr.fields.docType === '名刺') return;
    const next = resolveOcrApplyDefaults({
      name: customerName,
      address: current.address,
      birthDate: current.birthDate,
      docNo: current.docNo,
    }, ocr.fields);
    setRows(shapeRows(next).map((row) => ({
      ...row,
      checked: row.decision === 'same' ? false : manualChoicesRef.current.get(row.field) ?? row.checked,
    })));
  }, [ocr, customerName, current.address, current.birthDate, current.docNo]);

  const toggleRow = (field: OcrApplyRow['field'], checked: boolean) => {
    if (applying || rows.find((row) => row.field === field)?.decision === 'same') return;
    manualChoicesRef.current.set(field, checked);
    setRows((prev) => prev.map((row) => row.field === field ? { ...row, checked } : row));
  };

  const handleApply = useCallback(async () => {
    const { payload, dropped } = buildApplyPayload(rows);
    // 形が壊れていて送れなかった項目は、**送る前に**その場で言う
    // （落としたことを黙っていると「入れたはずなのに空」になる）
    if (dropped.includes('birthDate')) toast.warning(t('idDoc.ocr.birthDateDropped'));
    if (Object.keys(payload).length === 0) {
      // 保存と『変更不要』は別の操作。空の保存で確認印を押さない。
      if (dropped.length === 0) toast.warning(t('idDoc.ocr.noSelection'));
      return;
    }
    setApplying(true);
    try {
      await idDocumentApi.applyOcr(customerId, side, payload, contactId);
      onApplied();
      toast.success(t('idDoc.ocr.applied'));
      finishRef.current('idDoc.ocr.applied');
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('idDoc.ocr.archiveFailed')));
    } finally {
      setApplying(false);
    }
  }, [rows, customerId, side, onApplied, t, contactId]);

  /**
   * 🔴 <b>証件の内容を「お客様の申告」として顧客情報へ転記する</b>（裁定 14-2・V97）。
   *
   * <p>{@link handleApply}（＝証件の控えへ残す・対外に出さない）とは<b>意味が逆</b>。
   * こちらは顧客主档を書き、<b>税理士 CSV の住所欄に出る</b>。だから
   * <b>お客様の同意を取ったかを必ず一度聞く</b> —— 押し間違いで、聞いていない住所が
   * 「本人が申告した」という顔をして社外へ出るのを止める唯一の関所。</p>
   *
   * <p>⚠️ 送るのは<b>どの項目を採るかだけ</b>。値は後端が証件の控えから読む。</p>
   */
  const { ask, dialog } = useConfirm();
  const handleTranscribe = useCallback(async () => {
    const takeName = rows.some((r) => r.field === 'name' && r.checked);
    const takeAddress = rows.some((r) => r.field === 'address' && r.checked);
    const takeBirthDate = rows.some((r) => r.field === 'birthDate' && r.checked);
    if (!takeName && !takeAddress && !takeBirthDate) {
      toast.warning(t('idDoc.ocr.hint'));
      return;
    }
    if (!(await ask({
      variant: 'warning',
      title: t('idDoc.ocr.transcribeDialog.title'),
      message: t('idDoc.ocr.transcribeDialog.body'),
      cancelText: t('ui.confirm.stop'),
      confirmText: t('idDoc.ocr.transcribeDialog.ok'),
    }))) return;

    setApplying(true);
    try {
      // 🔴 <b>先に証件の控えへ残してから転記する</b>（2026-09-16・実ブラウザで踏んだ）。
      //
      //    転記は「証件セットに在る値」を読む（呼び出し側から値を受け取らない形にしたため）。
      //    ところが証件セットを埋めるのは<b>この画面の「控えへ残す」釦</b>なので、
      //    読み取り直後は<b>必ず空</b> —— つまり先に転記を押すと<b>いつでも</b>
      //    「読み取り結果が空です」で 400 になる。画面には値が見えているのに、だ。
      //
      //    順番を強いる（釦を灰にする・先に押せと出す）のは、操作員に系の都合を
      //    覚えさせる形。そもそも証件の控えは本人確認の記録として<b>必ず残す</b>物なので、
      //    転記のときも残すのが正しい。裁定 26-3「同じ内容でも二組を別々に持つ」そのもの。
      const { payload } = buildApplyPayload(rows);
      if (Object.keys(payload).length > 0) {
        await idDocumentApi.applyOcr(customerId, side, payload);
      }
      await idDocumentApi.transcribeAsDeclared(customerId, { takeName, takeAddress, takeBirthDate });
      onApplied();
      toast.success(t('idDoc.ocr.transcribed'));
      finishRef.current('idDoc.ocr.transcribed');
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('idDoc.ocr.transcribeFailed')));
    } finally {
      setApplying(false);
    }
  }, [rows, customerId, side, onApplied, t, ask]);

  /**
   * 「入れない」＝ <b>見比べたが直す所が無かった</b>。
   * 1 件も送らないが、V77 の確認印だけは押す（押さないと待办一覧が減らない）。
   */
  async function handleSkip() {
    setApplying(true);
    try {
      await idDocumentApi.markOcrReviewed(customerId, side, false, contactId);
      finishRef.current('idDoc.ocr.reviewed');
    } catch (err) {
      // 🔴 握りつぶさない。押した人には「印が付かなかった」ことが伝わる必要がある
      //    —— 伝えないと、次に開いたとき琥珀のままなのが「壊れている」に見える
      toast.error(getApiErrorMessage(err, t('idDoc.ocr.reviewFailed')));
    } finally {
      setApplying(false);
    }
  }

  async function handleBusinessCardConfirm() {
    if (!cardName.trim()) {
      toast.error(t('customerContacts.nameRequired'));
      return;
    }
    setApplying(true);
    try {
      await idDocumentApi.confirmBusinessCardContact(customerId, side, {
        name: cardName.trim(), phone: cardPhone.trim(), primary: cardPrimary,
      });
      toast.success(t('customerContacts.saved'));
      finishRef.current('customerContacts.saved');
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('customerContacts.saveFailed')));
    } finally {
      setApplying(false);
    }
  }

  if (waiting) {
    return (
      <p className="text-sm text-content" data-testid="ocr-apply-waiting">
        {t('idDoc.ocr.state.pending')}…
      </p>
    );
  }


  if (ocr?.fields?.docType === '名刺') {
    return (
      <div className="space-y-3" data-testid="business-card-contact-confirm">
        <div>
          <p className="text-sm font-bold text-content-heading">{t('customerContacts.ocrTitle')}</p>
          <p className="text-xs text-content-secondary">{t('customerContacts.ocrHint')}</p>
        </div>
        {ocr.fields.companyName && (
          <div className="rounded-lg border border-line bg-surface-alt px-3 py-2">
            <p className="text-xs text-content-secondary">{t('customerContacts.companyRead')}</p>
            <p className="text-sm font-semibold text-content break-words">{ocr.fields.companyName}</p>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input value={cardName} onChange={(e) => setCardName(e.target.value)} maxLength={120} placeholder={t('customerContacts.name')} />
          <Input value={cardPhone} onChange={(e) => setCardPhone(e.target.value)} maxLength={50} inputMode="tel" placeholder={t('customerContacts.phone')} />
        </div>
        <label className="flex min-h-touch items-center gap-3 text-sm text-content cursor-pointer">
          <input type="checkbox" className="h-5 w-5" checked={cardPrimary} onChange={(e) => setCardPrimary(e.target.checked)} />
          {t('customerContacts.makePrimary')}
        </label>
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => void handleBusinessCardConfirm()} disabled={applying}>
            {applying ? t('customerContacts.saving') : t('customerContacts.confirmCard')}
          </Button>
          <Button variant="secondary" onClick={() => void handleSkip()} disabled={applying}>
            {t('idDoc.ocr.skip')}
          </Button>
        </div>
      </div>
    );
  }

  const selectedCount = rows.filter((row) => row.checked).length;
  const canTranscribe = rows.some((row) => row.checked && row.field !== 'docNo');

  return (
    <div className="space-y-3" data-testid="ocr-apply-panel">
      {dialog}
      <div>
        <p className="text-sm font-bold text-content-heading">{t('idDoc.ocr.title')}</p>
        <p className="text-xs text-content-secondary">{t(simple ? 'idDoc.ocr.simpleHint' : 'idDoc.ocr.reviewHint')}</p>
      </div>
      {rows.map((row) => (
        <OcrRow key={row.field} row={row} busy={applying} onToggle={(checked) => toggleRow(row.field, checked)} />
      ))}
      {/* 有効期限だけが読み取り専用。顧客マスタに置く欄が無い。
          ⚠️ 免許証番号は<b>上のチェックできる行</b>に居る（大王の裁定 2026-09-03:
          主档へ入れて全号を出す）。**この 1 枚の中で**伏せた形を重ねて出さないのは、
          同じ読み取り結果が全桁と伏せで並ぶと、いま選ぼうとしている値がどちらか
          分からなくなるため。**別の画面・別の意味で両方出るのは正しい** ——
          顧客詳細は主档の番号を全桁、免許証タブは面ごとの読み取り控えを伏せて出す
          （`IdDocumentPanel` の注記を参照）。 */}
      {ocr?.fields?.expiresOn && (
        <dl className="text-xs text-content-secondary space-y-1 pt-1 border-t border-line">
          <div className="flex gap-2">
            <dt className="w-24 shrink-0">{t('idDoc.ocr.field.expiresOn')}</dt>
            <dd className="tabular-nums">{formatIdDocumentDate(ocr.fields.expiresOn)}</dd>
          </div>
        </dl>
      )}
      <ReservedSlot heightClass="h-4">{selectedCount === 0 && !simple && (
        <p data-no-jump="reserved" className="text-xs text-content-secondary" role="status">{t('idDoc.ocr.noSelection')}</p>
      )}</ReservedSlot>
      {simple ? (
        <div className="flex flex-wrap gap-3 pt-1" data-testid="ocr-apply-simple-actions">
          <Button variant="primary" onClick={handleApply} disabled={applying || selectedCount === 0}
            className="max-md:w-full" data-testid="ocr-simple-apply">
            {t('idDoc.ocr.simpleApply')}
          </Button>
          <Button variant="secondary" onClick={() => void handleSkip()} disabled={applying}
            className="max-md:w-full" data-testid="ocr-simple-keep">
            {t('idDoc.ocr.simpleKeep')}
          </Button>
        </div>
      ) : (
      <div className="flex flex-wrap gap-3 pt-1">
        <div className="max-md:w-full">
          <Button variant={selectedCount > 0 ? 'primary' : 'secondary'} onClick={handleApply}
            disabled={applying || selectedCount === 0} className="max-md:w-full">
            {t('idDoc.ocr.apply')}
          </Button>
          <p className="mt-1 text-xs text-content-secondary">{t('idDoc.ocr.archiveEffect')}</p>
        </div>
        {contactId == null && <div className="max-md:w-full">
          <Button variant="secondary" onClick={() => void handleTranscribe()}
            disabled={applying || !canTranscribe} className="max-md:w-full" data-testid="ocr-transcribe">
            {t('idDoc.ocr.transcribe')}
          </Button>
          <p className="mt-1 max-w-sm text-xs text-content-secondary">{t('idDoc.ocr.transcribeEffect')}</p>
        </div>}
        <div className="max-md:w-full">
          <Button variant={selectedCount === 0 ? 'primary' : 'secondary'} onClick={() => void handleSkip()}
            disabled={applying} className="max-md:w-full">
            {t('idDoc.ocr.reviewNoChange')}
          </Button>
          <p className="mt-1 max-w-sm text-xs text-content-secondary">{t('idDoc.ocr.reviewEffect')}</p>
        </div>
      </div>
      )}
    </div>
  );
}

/** 項目名の出どころは 1 か所。三項演算子を JSX へ散らすと訳を消したとき気づけない */
const OCR_FIELD_LABELS: Record<OcrApplyRow['field'], TranslationKey> = {
  name: 'idDoc.ocr.field.name',
  address: 'idDoc.ocr.field.address',
  birthDate: 'idDoc.ocr.field.birthDate',
  docNo: 'idDoc.ocr.field.docNo',
};

/** 1 項目ぶんの突き合わせ。食い違いは現在値と読み取り値を並べて見せる */
function OcrRow({ row, busy, onToggle }: { row: OcrApplyRow; busy: boolean; onToggle: (checked: boolean) => void }) {
  const { t } = useI18n();
  const label = t(OCR_FIELD_LABELS[row.field]);
  return (
    <div
      className={`rounded-lg border px-3 py-2 ${
        row.decision === 'conflict' ? 'accent-amber-border accent-amber-bg' : 'border-line'
      }`}
    >
      {/* チェックは 16px のまま、<label> で包んで的だけ 48px にする。
          ⚠️ 下限は `max-md:` で足す。`md:min-h-0` は「元に戻す」ではなく
          **PC 側へ `min-height: 0` を出力する**ので、呼び出し側が渡した寸法を
          後勝ちで打ち消す（家の規則・実測で 2 件事故った形）。`max-md:` なら
          PC に宣言が 1 行も出ないので、原理的に起きない */}
      <label className="flex items-start gap-2 cursor-pointer select-none max-md:min-h-touch">
        <input
          type="checkbox"
          checked={row.checked}
          onChange={(event) => onToggle(event.target.checked)}
          disabled={busy || row.decision === 'same'}
          className="mt-1 w-4 h-4 shrink-0 rounded border-line"
        />
        <span className="min-w-0">
          <span className="block text-xs font-semibold text-content-secondary">{label}</span>
          {row.decision === 'same' && (
            <span className="block text-xs text-content-secondary">{t('idDoc.ocr.sameValue')}</span>
          )}
          <span className={`block text-sm text-content break-words ${row.field === 'docNo' ? 'tabular-nums' : ''}`}>
            {row.decision === 'conflict' && (
              <span className="text-xs text-content-tertiary">{t('idDoc.ocr.scanned')}{t('common.colon')}</span>
            )}
            {row.scannedValue}
          </span>
          {row.decision === 'conflict' && (
            <span className="block text-xs text-content-tertiary break-words">
              {t('idDoc.ocr.current')}{t('common.colon')}{row.currentValue}
            </span>
          )}
        </span>
      </label>
      {row.decision === 'conflict' && (
        <p className="text-xs accent-amber mt-1">{t('idDoc.ocr.conflict')}</p>
      )}
    </div>
  );
}
