import type { DraftData } from '../types';

const STORAGE_KEY = 'slip-draft-tabs';
const EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * 下書きの世代。**伝票 id を振り直したら +1 する**（`scripts/reset-for-golive.sh` の実行時）。
 *
 * <p>下書きには `savedSlipId` / `savedSlipVersion` — つまり<b>サーバ上の伝票への参照</b>が
 * そのまま入る。リセットは `TRUNCATE ... RESTART IDENTITY` なので `slips.id` が 1 から
 * 振り直され、古い下書きの `savedSlipId=1` は<b>リセット後に切った最初の伝票</b>を指す。
 * その状態で保存を押すと `PUT /slips/1` が飛ぶ。</p>
 *
 * <p>楽観ロック(V17)は助けにならない。保存しただけで一度も更新していない伝票は
 * version=0 で、新しい伝票も作られた直後は version=0 — <b>一致してしまうので通る</b>。
 * そして version=0 が最も普通の状態なので、これは稀なケースではない。</p>
 *
 * <p>「全端末でブラウザのサイトデータを消してから使う」という手順で守ることもできるが、
 * 1 台でも忘れると新しい伝票が黙って上書きされる。世代で弾けば人の記憶に依存しない。</p>
 */
export const DRAFT_EPOCH = 2;
// 世代の履歴:
//   1 … 2026-08-07 導入（この仕掛け自体を入れた版）
//   2 … 2026-09-01 の履歴アーカイブに合わせて上げた。
//       アーカイブで slips が RESTART IDENTITY され id が 1 から振り直された一方、
//       8/7 以降に各端末で保存された下書きは epoch=1 を持っているため、
//       そのままでは「世代が違う」と判定されず生き残る。その下書きの
//       savedSlipId が新しい id と衝突すると、保存で実在の取引を上書きしうる。
//       （リセットの手引きには「初回は触らなくてよい」とあったが、それは
//        DRAFT_EPOCH 導入前の下書き＝epoch を持たないものだけを想定していた。
//        導入から 3 週間ぶんの epoch=1 が実際には積もっていたので上げる）

/**
 * 「今この瞬間の画面の状態」であって、入力内容ではないもの。
 * <b>復元してはいけない</b> — 復元すると、前回離脱した時に開いていた画面が
 * 次回そのまま開く。
 *
 * <p>実害が出たのは `showProductSelector`（2026-08-08、大王がスマホで発見）。
 * スマホで品名欄に触れると商品選択が開き、閉じずに離れると
 * <b>この値ごと保存され、以後そのタブを開くたびに商品選択から始まる</b>。
 * 「伝票入力を開いたのに金属選択の画面が出る」という報告の正体がこれで、
 * 一度こうなると自力では抜けられない（開くたびに再現するので）。</p>
 *
 * <p>`showPrint` も同じ構造で、印刷ダイアログが勝手に開く経路になる。
 * `saving` / `autoSaveStatus` / `hasError` は前回の途中経過で、
 * 復元すると「保存中のまま固まった」ように見える。</p>
 */
function stripTransientUiState<T extends Record<string, unknown>>(tab: T): T {
  return {
    ...tab,
    showProductSelector: null,
    showPrint: false,
    saving: false,
    hasError: false,
    errorMessage: '',
    autoSaveStatus: 'idle',
  };
}

/** 保存・復元の両方で使う。復元側にも掛けるのは、既に汚れた localStorage を自己修復させるため */
export function sanitizeDraft(data: DraftData): DraftData {
  const tabs = Array.isArray(data.tabs) ? data.tabs.map(t => stripTransientUiState(t as never)) : data.tabs;
  return { ...data, tabs } as DraftData;
}

/**
 * 下書きを書き出す。
 *
 * <p>⚠️ <b>失敗を握り潰さない。</b> 以前はここが `catch {}` で、保存領域が一杯になると
 * <b>下書きが保存されていないのに誰も気づかない</b>状態になっていた
 * （気づくのは、リロードして全部消えたとき）。呼び出し側が画面に出せるよう結果を返す。</p>
 *
 * @returns 書けたら true
 */
export function saveDraft(data: DraftData): boolean {
  try {
    const payload: DraftData = { ...sanitizeDraft(data), savedAt: Date.now(), epoch: DRAFT_EPOCH };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadDraft(): DraftData | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data: DraftData = JSON.parse(raw);
    // 世代違い（= 伝票 id を振り直した後に残っていた古い下書き）は捨てる。
    // epoch を持たない下書きは DRAFT_EPOCH 導入より前のもの＝リセットを跨いでいない保証が
    // 無いので、同じく捨てる。
    if (data.epoch !== DRAFT_EPOCH) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    if (Date.now() - data.savedAt > EXPIRY_MS) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    // 既に汚れて保存されている端末（大王のスマホがこれ）を、更新しただけで治す
    return sanitizeDraft(data);
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  localStorage.removeItem(STORAGE_KEY);
}
