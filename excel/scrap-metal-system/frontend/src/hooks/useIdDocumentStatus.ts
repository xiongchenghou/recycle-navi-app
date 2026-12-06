import { useCallback, useEffect, useMemo, useState } from 'react';
import { idDocumentApi, type IdDocumentStatus } from '../api/idDocuments';

interface Entry {
  /** この状態が「誰のものか」。客が変わった瞬間に前の客の札を出さないための鍵 */
  customerId: number | null;
  status: IdDocumentStatus | null;
  loading: boolean;
}

const EMPTY: Entry = { customerId: null, status: null, loading: false };

/**
 * 顧客 1 人ぶんの「免許証コピーの控えが在るか」。
 *
 * <p><b>状態は必ず顧客 ID と対で持つ。</b>素直に `status` だけを持つと、
 * 客を切り替えた最初の 1 フレームに<b>前の客の「済 ✓」が新しい客の名前の横に出る</b>
 * （取得が終わるまで古い値が残るため）。伝票入力は車号を打つたびに客が変わる画面なので、
 * これは必ず起きる。</p>
 *
 * <p><b>取れなかったら null のまま。</b>ここで例外を投げたり画面を止めたりしない —
 * 身分証の控えは開単を止める理由にならない（大王の裁定: 未コピーでも保存・印刷は通す）。
 * `resolveIdDocumentBadge` が null を「何も出さない」に倒すので、
 * 通信が切れた日に全客が赤くなることもない。</p>
 */
export function useIdDocumentStatus(customerId?: number | null) {
  const [entry, setEntry] = useState<Entry>(EMPTY);
  const [reloadTick, setReloadTick] = useState(0);
  const id = customerId ?? null;

  useEffect(() => {
    if (id == null) {
      setEntry(EMPTY);
      return;
    }
    let alive = true;
    setEntry((prev) => (prev.customerId === id ? { ...prev, loading: true } : { customerId: id, status: null, loading: true }));
    idDocumentApi
      .getStatus(id)
      .then((res) => {
        if (alive) setEntry({ customerId: id, status: res.data ?? null, loading: false });
      })
      .catch(() => {
        // 取れないことは異常だが、開単を止める理由ではない。黙って「分からない」に倒す
        if (alive) setEntry({ customerId: id, status: null, loading: false });
      });
    return () => {
      alive = false;
    };
  }, [id, reloadTick]);

  const matches = entry.customerId === id;
  /** 取得中は「この客のぶんをまだ持っていない」も含む — 出るのは徽章の「確認中」 */
  const loading = id != null && (!matches || entry.loading);

  const reload = useCallback(() => setReloadTick((n) => n + 1), []);

  /** 弾窗が書き込んだ直後の状態をそのまま受け取る（もう一度取りに行かない） */
  const apply = useCallback(
    (next: IdDocumentStatus | null) => {
      setEntry({ customerId: id, status: next, loading: false });
    },
    [id]
  );

  /**
   * 🔴 <b>戻りの同一性を安定させる</b>（2026-09-19）。素の物体リテラルだと
   * <b>毎描画あたらしい物</b>になり、これを依存に持つ {@code useCallback} と、
   * さらにそれを依存に持つ {@code useEffect} が<b>描画のたびに走る</b>。
   * 伝票画面ではそれが「自動の紐付けを何度も投げる」になっていた。
   */
  const status = matches ? entry.status : null;
  return useMemo(() => ({ status, loading, reload, apply }), [status, loading, reload, apply]);
}
