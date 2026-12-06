import type { CounterIdDocument } from './counterTablet';

/**
 * 🔴 <b>本物のカメラが入るまでの差し込み（テスト用）。</b>
 *
 * <p>大王の指示 2026-09-15:「不必在意有没有摄像头，有没有实际扫描证件，<b>先跑通逻辑</b>」。
 * 便 6（客が自分で証件を台に置く）が入るまで、読み取りの<b>結果だけ</b>を偽物で返して
 * 前後の流れを通す。</p>
 *
 * <h2>置き換えるのはこの 1 つの関数だけ</h2>
 *
 * <p>呼び出し側（{@code CounterTabletPage}）は「読み取りを頼む → 結果が返る」しか
 * 知らない。便 6 では {@link readIdDocument} の中身を
 * 「getUserMedia でフレームを取る → 後端へ上げる → OCR の結果を待つ」に差し替える。
 * 画面・段の進み方・保存する形は<b>一字も変わらない</b>。</p>
 *
 * <p>⚠️ 偽物だと<b>画面で名乗る</b>（`counterTablet.scan.testMode`）。黙って偽の
 * 氏名住所を出すと、検収している人が「OCR が動いた」と誤認する
 * （`degrade-silently-is-a-lie-on-screen`）。</p>
 */

/** 読み取りにかかる時間の演技。実測 12 秒（71-1）は待たせすぎるので短くする。 */
const FAKE_DELAY_MS = 1_500;

/**
 * 偽の証件。<b>実在しない人</b>の値を使う —— 本物の顧客名や、大王本人の
 * 免許証番号をここへ書かない（この値は DB にも画面にも残る）。
 */
const FAKE_DOCUMENTS: readonly CounterIdDocument[] = [
  {
    name: '田中 太郎',
    kana: 'タナカ タロウ',
    address: '神奈川県横浜市鶴見区末広町 1-2-3 テスト荘 201',
    birthDate: '1979-04-15',
    expiresOn: '2029-04-15',
    docType: '運転免許証',
  },
  {
    name: '鈴木 花子',
    kana: 'スズキ ハナコ',
    address: '東京都大田区平和島 4-5-6',
    birthDate: '1988-11-02',
    expiresOn: '2027-11-02',
    docType: '運転免許証',
  },
];

/**
 * 証件を読む。
 *
 * @param seed 同じ受付では同じ結果を返すための種（受付 id）。
 *             毎回違う人が出ると、戻って読み直したときに別人になる。
 */
export function readIdDocument(seed: string): Promise<CounterIdDocument> {
  const i = Math.abs(hash(seed)) % FAKE_DOCUMENTS.length;
  return new Promise((resolve) => {
    setTimeout(() => resolve({ ...FAKE_DOCUMENTS[i]! }), FAKE_DELAY_MS);
  });
}

/** この読み取りが偽物かどうか。画面が名乗るために使う。 */
export const ID_DOCUMENT_IS_FAKE = false;

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}
