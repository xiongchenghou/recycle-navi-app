import { tNow } from './tNow';
import { toast } from 'sonner';
import { slipDraftApi } from '../api/slipDrafts';
import { getApiErrorMessage, isNotFound } from '../api/client';
import { useSlipTabStore } from '../stores/useSlipTabStore';

/**
 * 伝票として確定したタブに残っているサーバー下書き(V18)を片付ける。
 *
 * <p>伝票を確定させる経路は「保存ボタン / Ctrl+S」と「タブを閉じる → 保存して閉じる」の
 * 2 本ある。かつて片付けは前者にインラインで書かれているだけで、後者には無かった。</p>
 *
 * <p>残った下書きは一覧では普通の下書きと区別が付かない（「伝票にした」印が無い）。
 * 開き直すと addTabFromDraft が伝票紐付けを必ず空にするので、もう一度確定すると
 * 同じ取引に 2 つ目の伝票番号が振られる — 買掛金も支払も二重になる。
 * 欠番監視は「抜けている番号」しか見ないため、詰まって並んだ重複は誰にも気付かれない。</p>
 *
 * <p>経路が増えても実装が離れないよう、片付けはこの 1 箇所だけに置く。
 * 下書きを持たないタブでは何もしないので、確定処理の末尾に無条件で置いてよい。</p>
 */
export async function discardServerDraft(tabId: string): Promise<void> {
  const store = useSlipTabStore.getState();
  const tab = store.tabs.find(t => t.id === tabId);
  const draftId = tab?.serverDraftId;
  // 人の保存の横に取っていた控えの行（V179）も片付ける。失敗は黙る（後端も伝票にした時点で片付け、7 日で掃除される）
  const autoId = tab?.autoDraftId;
  if (tab && autoId) {
    store.updateTabFields(tabId, { autoDraftId: null, autoDraftVersion: null, isDirty: tab.isDirty });
    void slipDraftApi.remove(autoId).catch(() => { /* 上記 */ });
  }
  if (!tab || !draftId) return;

  // 先に紐付けを外す。確定済みのタブが下書きへ書き戻すことはもう無い
  // （saveAsDraft は savedSlipId があれば何もしない）。
  //
  // isDirty を明示的に渡すのは updateTabFields の仕様のため — 省略すると無条件に
  // dirty を立てる。保存直後のタブを dirty に戻すと beforeunload 警告と
  // 「未保存の変更があります」が保存済みタブにも出てしまい、
  // 本当に未保存のタブとの区別が付かなくなる。
  store.updateTabFields(tabId, {
    serverDraftId: null,
    serverDraftVersion: null,
    isDirty: tab.isDirty,
  });

  try {
    await slipDraftApi.remove(draftId);
  } catch (err) {
    // 既に無いなら目的は達成している（一覧から破棄済み／30日の掃除で消滅済み）
    if (isNotFound(err)) return;
    // ここを握り潰すと、下書きが「誰も知らないまま」残る。
    // 共用端末で担当者が入れ替わっていると後端は 409
    // 「他の担当者の下書きは操作できません。」を返し、その下書きは
    // 元の担当者の一覧に残り続ける。開き直されればそれが 2 枚目の伝票になる。
    // 自動では消せない以上、消せなかったことと理由と対処を必ず伝える。
    toast.warning(tNow('slip.serverDraft.cleanupFailed', { reason: getApiErrorMessage(err, tNow('slip.serverDraft.unknownReason')) }), {
      description: tNow('slip.serverDraft.cleanupFailedDesc'),
      duration: 10000,
    });
  }
}
