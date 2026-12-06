import { idDocumentApi } from '../../api/idDocuments';

/**
 * 候補行の証件小図を、行の生き死にから切り離して持つ（UX-019 再発・本番 11-17 取消 255 回・成功 0）。
 *
 * 1 文字打つごとに useCustomerSearch が loading=true にし、CustomerSearchDropdown は一覧を「検索中」の面へ
 * 差し替える ＝ 候補行がいったん外れる。行の effect の後始末で要求を abort すると、結果が戻って行が付き直る
 * たびに同じ小図を取り直し、次の 1 文字でまた取り消す —— 小図は一度も出ず、閲覧監査（VIEW）だけが増えていた。
 *
 * 一覧（CustomerSearchDropdown）が 1 つ持ち、鍵（行の imageScope ＝ 客・档案の更新・閲覧者・写しの有無）ごとに
 * 1 本の要求を共有する。行が外れても取り消さない。付き直った行は読み込み中の要求に乗るか、読めた小図をすぐ出す。
 * 取り消すのは ① 一覧を閉じたとき（clear・開き直せば読み直す）② 結果が落ち着いて、その客がもう候補に居ないとき（retain）。
 */
export type CandidateThumb = { image?: string; failed?: boolean };

type Entry = { customerId: number; promise: Promise<CandidateThumb>; controller: AbortController; settled?: CandidateThumb };

/**
 * 候補が落ち着くまで待つ時間（大王 2026-11-20 問答卡「做」）。車号を 1 字ずつ打つ間に一瞬だけ出た客の小図まで取りに行くと、
 * 次の 1 字で取り消すうえ後端に閲覧監査（VIEW）が 1 行ずつ残る（11-19 本番: 取消 187 回のうち 136 回）。
 * 行はこの時間だけ待ってから load する。待つ間に行が外れれば（「検索中」・結果の差し替え・一覧を閉じた）何も取らない。
 * 読めた小図・読み込み中の要求には待たずに乗る（peek / has）。
 */
export const CANDIDATE_THUMB_SETTLE_MS = 250;

/** 一覧に一度に出る候補（数十件）を覆う数。超えたら古い順に捨てる（読み込み中なら取り消す） */
const MAX_ENTRIES = 60;

export class CandidateThumbStore {
  private entries = new Map<string, Entry>();

  /** 読み終えた小図（無ければ undefined）。付き直った行の最初の描画で使い、「検索中」を挟んでも小図を消さない */
  peek(scope: string): CandidateThumb | undefined {
    return this.entries.get(scope)?.settled;
  }

  /** 読み込み中か読めた要求が在る（待たずに乗ってよい）。読めなかった物は取り直すので false */
  has(scope: string): boolean {
    const entry = this.entries.get(scope);
    return !!entry && !entry.settled?.failed;
  }

  load(customerId: number, scope: string): Promise<CandidateThumb> {
    const hit = this.entries.get(scope);
    if (hit && !hit.settled?.failed) {
      this.entries.delete(scope); this.entries.set(scope, hit); // 使った物を新しい側へ
      return hit.promise;
    }
    if (hit) this.entries.delete(scope); // 読めなかった物は付き直った行で取り直す
    const controller = new AbortController();
    const entry: Entry = { customerId, controller, promise: Promise.resolve({}) };
    entry.promise = idDocumentApi.getSideImage(customerId, 'FRONT', undefined, controller.signal, true)
      .then(({ data }): CandidateThumb => (
        ['image/jpeg', 'image/png'].includes(data.mime) && /^[A-Za-z0-9+/=]+$/.test(data.imageBase64)
          ? { image: `data:${data.mime};base64,${data.imageBase64}` }
          : { failed: true }))
      .catch((): CandidateThumb => ({ failed: true }))
      .then(result => { entry.settled = result; return result; });
    this.entries.set(scope, entry);
    while (this.entries.size > MAX_ENTRIES) {
      const oldestKey = this.entries.keys().next().value as string;
      this.drop(oldestKey);
    }
    return entry.promise;
  }

  /** 結果が落ち着いた（loading でない）ときだけ呼ぶ: 候補から消えた客の要求を取り消し、覚えた小図も捨てる */
  retain(customerIds: ReadonlySet<number>) {
    for (const [scope, entry] of [...this.entries]) if (!customerIds.has(entry.customerId)) this.drop(scope);
  }

  /** 一覧を閉じた: 読み込み中は取り消し、全部忘れる（開き直せば読み直す） */
  clear() {
    for (const scope of [...this.entries.keys()]) this.drop(scope);
  }

  private drop(scope: string) {
    const entry = this.entries.get(scope);
    this.entries.delete(scope);
    if (entry && !entry.settled) entry.controller.abort();
  }
}
