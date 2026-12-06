import client from './client';

/**
 * 来場カメラが読んだ「まだ伝票になっていない来車」（大王 2026-11-10 問答卡「新开单时自动带出」）。{@code /yard/arrivals}。
 *
 * <p>🔴 後端の読み取りが切（{@code app.yard.read.enabled=false}＝本番の既定）の間は {@code enabled=false} と空の並びだけが返る。
 * 画面は切のとき何も描かない＝今までどおり手で打つ。「どの車がまだ伝票になっていないか」の判断は後端
 * （{@code YardArrivalRules}）だけが持つ。ただし後端は<b>保存前のタブ</b>を知らないので、
 * 開いているタブに在る車号を除くのは前端の役目（{@code utils/yardArrival.ts}）。</p>
 *
 * <p>後端は Jackson の non_null なので、読めなかった要素（地名・分類番号・かな・小図）は鍵ごと来ない。</p>
 */
export interface YardArrival {
  /** いちばん新しい読みの id（外す・戻すの宛先） */
  id: number;
  /** 一連番号（1〜4 桁・前ゼロなし） */
  plateNo: string;
  region?: string | null;
  classNo?: string | null;
  kana?: string | null;
  /** 地名・分類番号・かなが揃っているか。揃っていなければ車号だけ預填する */
  full?: boolean;
  firstSeenAt?: string | null;
  seenAt?: string | null;
  /** ナンバーの小図を持つ読みの id。無ければ小図は出さない */
  imageEventId?: number | null;
  /** いちばん新しく写したカメラの場所（後端の設定 app.yard.locations）。分からなければ来ない＝札を出さない */
  location?: YardLocation | null;
}

/** 大秤の上・入口・小秤付近（D 稿 KiDWLsH5「位置の札」） */
export type YardLocation = 'SCALE' | 'GATE' | 'SMALL';

/**
 * F8／F9 を押した瞬間の「いま大秤の上の車」（大王 2026-11-24 問答卡「读得稳就直接填」）。判断は後端 {@code YardScaleRules}。
 * SOLID＝大秤のカメラ 2 台が同じ番号・四要素も揃った／WEAK＝1 台だけ・詳細不揃い／READING＝読んでいる最中／
 * AMBIGUOUS＝違う番号が 2 つ／NONE＝居ない・読めない・読み取りが切。
 */
export interface YardScaleNow {
  state: 'SOLID' | 'WEAK' | 'READING' | 'AMBIGUOUS' | 'NONE';
  eventId?: number | null;
  plateNo?: string | null;
  region?: string | null;
  classNo?: string | null;
  kana?: string | null;
  full?: boolean;
  imageEventId?: number | null;
  seenAt?: string | null;
  cameras?: number;
  /** どの乗り降りの答えか（秤の記録の行）。聞き直すときそのまま返す */
  trip?: number | null;
}

export interface YardArrivalSnapshot {
  token: string;
  enabled: boolean;
  cameraOnline: boolean;
  now?: string | null;
  arrivals: YardArrival[];
}

/** 後端の待ちは最大 25 秒。それより長く待ってから諦める */
const WAIT_TIMEOUT_MS = 35_000;

export const yardArrivalApi = {
  list: async (signal?: AbortSignal): Promise<YardArrivalSnapshot> =>
    (await client.get('/yard/arrivals', { signal })).data,
  wait: async (after: string | null, signal: AbortSignal): Promise<YardArrivalSnapshot> =>
    (await client.post('/yard/arrivals/wait', { after }, { signal, timeout: WAIT_TIMEOUT_MS })).data,
  /** いま大秤の上の車（F8／F9 を押した瞬間に聞く）。聞き直しは初めの答えの trip を渡す（次の車の答えを受け取らない） */
  /** moving＝秤が止まる前に押した（予約・揺れの値）。聞き直しで trip が決まったら要らない */
  scaleNow: async (trip?: number | null, moving = false): Promise<YardScaleNow> =>
    (await client.get('/yard/arrivals/scale-now', {
      params: trip ? { trip } : moving ? { moving: true } : undefined,
    })).data,
  /** ナンバーの小図（JWT が要るので <img src> に直接は置けない） */
  plateImage: async (eventId: number, signal?: AbortSignal): Promise<Blob> =>
    (await client.get(`/yard/arrivals/${eventId}/plate-image`, { responseType: 'blob', signal })).data,
  /** 「この車は不要」—— 並びから外す（同じ車がもう一度写っても、しばらくは戻らない） */
  dismiss: async (id: number): Promise<YardArrivalSnapshot> =>
    (await client.post(`/yard/arrivals/${id}/dismiss`)).data,
  /** 外したのを戻す（押し間違いの出口） */
  restore: async (id: number): Promise<YardArrivalSnapshot> =>
    (await client.post(`/yard/arrivals/${id}/restore`)).data,
};
