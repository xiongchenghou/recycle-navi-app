import client from './client';
import { UPLOAD_API_TIMEOUT_MS } from './apiTimeouts';

/**
 * 本人確認書類（免許証）のコピー管理 API。
 *
 * <p><b>すべての省略可能な項目を `?` にしてある。</b>後端の
 * `application.properties` に `spring.jackson.default-property-inclusion=non_null` が
 * 効いていて、**null の項目は応答から丸ごと消える**。`x: string | null` と書くと
 * 「キーが在って null」しか許さない型になり、実際に届く「キーが無い」形と食い違う。</p>
 *
 * <p><b>画像は「状態」とは別の口で取る。</b>`GET /id-document` は
 * `image_bytes` を 1 バイトも選ばない（一覧で毎回数 MB を運ばないため）。
 * 画像の実体は `getSideImage` だけが返し、その 1 回ごとに後端が閲覧監査を書く。</p>
 */

/** 表面 / 裏面。伝票画面のワンクリックは FRONT に固定（裏面は詳細画面から） */
export type DocumentSide = 'FRONT' | 'BACK';

/** OCR の進み具合。SKIPPED = 画像は在るが読み取りに掛けていない */
export type OcrStatus = 'PENDING' | 'DONE' | 'FAILED' | 'SKIPPED';

/**
 * スキャン依頼の状態機。
 * REQUESTED → CLAIMED → SCANNING → DONE が正常路。
 * FAILED / CANCELLED / EXPIRED が終わり方の残り 3 つ。
 */
export type ScanJobStatus =
  | 'REQUESTED'
  | 'CLAIMED'
  | 'SCANNING'
  | 'DONE'
  | 'FAILED'
  | 'CANCELLED'
  | 'EXPIRED';

/** 1 面ぶんの控えの状態（画像そのものは含まない） */
export interface IdDocumentSide {
  side: DocumentSide;
  hasImage?: boolean;
  /** 免許証番号（後端で伏せ済み。全桁は前端へ一度も来ない） */
  docNoMasked?: string;
  /** 有効期限（YYYY-MM-DD） */
  expiresOn?: string;
  ocrStatus?: OcrStatus;
  /**
   * 人が読み取り結果を見た時刻。<b>undefined = まだ誰も見ていない</b>
   *（Jackson の non_null で欄ごと消える）。琥珀の「要確認」はこれで降りる。
   */
  ocrReviewedAt?: string;
  createdAt?: string;
  createdByName?: string;
  /** テストの受付で預かった写し（V123）。法定台帳・書き出し・再利用には使われない */
  test?: boolean;
}

/** `GET /customers/{id}/id-document` の応答 */
export interface IdDocumentStatus {
  copied?: boolean;
  copiedAt?: string;
  copiedBy?: string;
  /** 書類の種類（免許証 / マイナンバーカード 等）。未指定なら付かない */
  docType?: string;
  sides?: IdDocumentSide[];
  /** 顧客マスタの現在値。OCR の突き合わせに使う */
  address?: string;
  birthDate?: string;
  /** 顧客マスタの免許証番号（全桁）。突き合わせの「現在」側 */
  idDocumentNo?: string;
  /**
   * 人が明示した顧客区分（V77）。<b>undefined = 未指定</b>。
   * 推定（下の `customerCategory`）とは<b>別の欄</b>で来る —— 合成は画面が 1 か所でやる。
   */
  customerKind?: string;
  /**
   * 推定した顧客区分。<b>出どころは後端の `CustomerCategoryResolver` ただ 1 つ</b>
   * （伝票の `customerCategory` と同じ判断）。
   *
   * <p>🔴 前端で名前から推定し直さないこと —— 同じ客が<b>伝票では法人・小札では個人</b>
   * になる。2026-09-05 に 3 つ目の推定を書きかけて気づいた。</p>
   */
  customerCategory?: string;
  /**
   * そう推定した根拠（そのまま画面に出せる文・日本語）。
   * <b>読む者</b>: `resolveCustomerKind` → 顧客詳細の顧客区分欄（`customer-kind-basis`）。
   */
  customerCategoryBasis?: string;
  /**
   * positive に判定できたか。false = 消去法（＝個人）で、本番の 9 割近くがここ。
   * <b>読む者</b>: `resolveCustomerKind` → `confidence`（`customer-kind-guess` の出し分け）。
   *
   * 🔴 <b>赤い催促の条件に使わないこと</b> —— 後端で `INDIVIDUAL` を返す経路は 1 本しかなく
   * 必ず false なので、`INDIVIDUAL && certain` は<b>恒偽</b>（ほぼ同じ集合、ではなく常に空）。
   * 足せば 9,258 人<b>全員</b>から催促が消える。
   */
  customerCategoryCertain?: boolean;
  /**
   * 証件セットの氏名（写しの行から・主档ではない）。転記（{@code transcribeAsDeclared} の takeName）が主档へ写す値そのもの。
   * 開単の「保存後に証件のお名前へ替える」が、押す前に何に替わるかを見せるために使う（2026-09-26）
   */
  documentName?: string;
}

/** OCR が読み取った項目。1 つも読めなければ空オブジェクトで来る */
export interface IdDocumentOcrFields {
  name?: string;
  address?: string;
  birthDate?: string;
  /**
   * 免許証番号の<b>全桁</b>（大王の裁定 2026-09-03: 主档へ入れて画面に全号を出す）。
   * 顧客マスタへ写す候補なので、突き合わせも反映もこちらを使う。
   */
  docNo?: string;
  /** 伏せた形。面ごとのパネル表示だけがこちらを使う（画像に紐づく控えの表示） */
  docNoMasked?: string;
  expiresOn?: string;
  docType?: string;
  /** 名刺だけ。会社名は顧客名へ反映せず、照合表示にのみ使う。 */
  companyName?: string;
  /** 名刺の人物名。人工確認後に customer_contacts へ入る。 */
  contactName?: string;
  /** 名刺の電話番号。人工確認時に修正できる。 */
  phone?: string;
}

/**
 * 顧客がまだ決まっていない写し＝**預かり**の 1 行（V77）。
 *
 * <p>⚠️ 画像も証件番号も含まない。一覧は顧客が決まる前の画面に並ぶので、
 * 用の無い人の目に一日中さらすものを減らす。</p>
 */
export interface IdDocumentIntake {
  id: number;
  /** 顧客名がまだ無い時点で分かっている唯一の手掛かり */
  plateNo?: string | null;
  side?: DocumentSide;
  docType?: string | null;
  mime?: string;
  byteSize?: number;
  source?: string;
  createdByName?: string | null;
  createdAt?: string;
  /**
   * 読み取れた氏名（2026-09-19 追加）。空 = まだ読めていない。
   *
   * 🔴 これが無かったせいで、一覧は車号と時刻しか見せられず、
   *    まとめて消すときに<b>誰の写しかを見ずに消す</b>しか無かった。
   */
  ocrName?: string | null;
}

/** 振り分けの行き先（後端 `IntakeTriage.Bucket` の写し） */
export type IntakeTriageBucket = 'NEEDS_HUMAN' | 'AUTO_ATTACH' | 'RESCAN_DISCARD' | 'DORMANT' | 'IN_FLIGHT';

/** 人が手を動かす写し 1 行。画像も証件番号も含まない（{@link IdDocumentIntake} と同じ） */
export interface IntakeTriageRow {
  id: number;
  plateNo?: string | null;
  side?: DocumentSide;
  docType?: string | null;
  source?: string;
  createdByName?: string | null;
  createdAt?: string;
  ocrName?: string | null;
  /** なぜ人の手が要るか（`IntakeTriage` の語彙。文言は画面が持つ） */
  reason: string;
  /** 受付で PC が選んでいたお客様（在れば） */
  sessionCustomerId?: number | null;
  sessionCustomerName?: string | null;
}

export interface IntakeTriageView {
  rows: IntakeTriageRow[];
  /** 機械が片付ける件数（Jackson の non_null で欄が消えることがあるので全て任意） */
  automatic?: Partial<Record<IntakeTriageBucket, number>>;
}

export interface IntakeSweepResult {
  dryRun: boolean;
  attached: number;
  discarded: number;
  purged: number;
  failed: number;
  /** 挂ける直前に取り直したら状況が変わっていたので見送った件数 */
  skipped: number;
}

export interface IdDocumentOcrResult {
  ocrStatus?: OcrStatus;
  fields?: IdDocumentOcrFields;
  extractedAt?: string;
  /**
   * 人が確認した時刻（V77）。**undefined = 未確認**（Jackson の non_null で欄ごと消える）。
   * 「反映」と「変更不要」の**どちらでも**埋まる。琥珀の小札はこれで降りる。
   */
  reviewedAt?: string;
  /** 失敗理由（PII を含まない短い説明） */
  error?: string;
}

/**
 * 複合機に何をさせるか（V76）。**3 通りしかない**。
 *
 * - `SCAN_AND_COPY` … 画像を保存し、紙も 1 枚出す（いちばん多い）
 * - `SCAN_ONLY` … 画像を保存するだけ。紙は出さない
 * - `COPY_ONLY` … 紙を 1 枚出すだけ。**画像は上がらず、どこにも保存されない**
 *
 * 「どちらもしない」は複合機を使わない入口（コピー済にする）が担うので、ここには無い。
 */
export type ScanJobMode = 'SCAN_AND_COPY' | 'SCAN_ONLY' | 'COPY_ONLY';

/** スキャン依頼 1 件。`printed` / `printError` は印刷の結果が届いてから付く */
export interface ScanJob {
  id: number;
  status: ScanJobStatus;
  errorMessage?: string;
  documentSide?: DocumentSide;
  ocrStatus?: OcrStatus;
  /**
   * ⚠️ **判断に使わない。** 「紙を出すか」しか言えないので `COPY_ONLY` と
   * `SCAN_AND_COPY` を区別できない。画面の判断は `mode` を見る
   * （`utils/idDocument.ts` の `scanModeKeepsImage` / `printOutcome`）。
   */
  printCopy?: boolean;
  /** 正本。この機能より古い後端は載せてこないので optional */
  mode?: ScanJobMode;
  printed?: boolean;
  printError?: string;
  updatedAt?: string;
  /**
   * 顧客未定の便が入った<b>預かり行</b>の id（V77）。顧客側の依頼には付かない。
   *
   * <p>🔴 これが紐付け（`attachIntake`）の唯一の手掛かり —— 預かり一覧は顧客名を
   * 持たないので、「いま撮ったのはどれか」を他の材料から確定できない。</p>
   */
  intakeId?: number;
}

/** 事務所の代理（複合機の面倒を見る常駐プロセス）の生存 */
export interface ScannerAgentStatus {
  online?: boolean;
  lastSeenAt?: string;
  /** READY / BUSY / ERROR。READY のときだけ後端が仕事を渡す */
  scannerStatus?: string;
  agentVersion?: string;
  scannerModel?: string;
  /** 旧代理には無い。明示的に true の代理だけが伝票印刷を引き受ける。 */
  slipPrintSupported?: boolean;
}

/** 画像の実体。`getSideImage` の応答（ADMIN のみ・取得のたびに監査が残る） */
export interface IdDocumentImage {
  mime: string;
  imageBase64: string;
}

const base = (customerId: number) => `/customers/${customerId}/id-document`;

export const idDocumentApi = {
  /** 状態の取得。画像は含まない（SQL が image_bytes を選ばない） */
  getStatus: (customerId: number, contactId?: number) =>
    client.get<IdDocumentStatus>(base(customerId), {
      params: contactId == null ? undefined : { contactId },
    }),

  /** 紙のコピーだけ在る客の「済にする」／取り消し。3 列を一度に書く */
  mark: (customerId: number, body: { copied: boolean; docType?: string }) =>
    client.put<void>(`${base(customerId)}/mark`, body),

  /**
   * 画像の登録。未マークなら後端が同時にマークし、commit 後に OCR が走る。
   *
   * <p>⚠️ **受け付ける mime は JPEG / PNG だけ**（**V74** が service と DB CHECK の
   * 両方で縛っている。この機能の移行は V74＝本人確認書類の表・V75＝主档の免許証番号。
   * V73 は別窓の伝票の写真で、番号を振り直した結果こうなった）。
   * 前端の `parseImageDataUrl` は共用の道具で webp も通すので、
   * ここへ渡す前に呼び出し側が絞ること —— 今は `compressImage` が JPEG 固定なので
   * 到達しないが、**あちらの既定が変わった日に 500 で気づく**形にはしない。</p>
   */
  putSide: (
    customerId: number,
    side: DocumentSide,
    body: { mime: string; imageBase64: string; docType?: string }
  ) => client.put<void>(`${base(customerId)}/${side}`, body),

  /**
   * ADMIN/OPERATOR の保護された閲覧。担当者は明示、未指定なら顧客本人のみ。毎回監査。
   * {@code thumb}＝候補行の小図（長辺 320px の JPEG）。原図は平均 335KB で、候補を開くたびに数枚まとめて取っていた
   * （大王 2026-10-15「点候选慢」）。拡大・照合など原図が要る所は付けない。
   */
  getSideImage: (customerId: number, side: DocumentSide, contactId?: number, signal?: AbortSignal, thumb?: boolean) =>
    client.get<IdDocumentImage>(`${base(customerId)}/${side}/image`, {
      params: contactId == null && !thumb ? undefined : { ...(contactId == null ? {} : { contactId }), ...(thumb ? { thumb: true } : {}) },
      signal,
    }),

  /** 画像の削除（**ADMIN 限定**）。コピー済みの標記は消さない */
  deleteSide: (customerId: number, side: DocumentSide) =>
    client.delete<void>(`${base(customerId)}/${side}`),

  /** OCR の結果。生 JSON も免許証番号の全桁も返らない。contactId＝法人の司機の写し（未指定は顧客本人・会社そのもの） */
  getOcr: (customerId: number, side: DocumentSide, contactId?: number) =>
    client.get<IdDocumentOcrResult>(`${base(customerId)}/${side}/ocr`, {
      params: contactId == null ? undefined : { contactId },
    }),

  /** 読み取り結果を顧客情報へ反映。拼音・ふりがなは後端の update が引き直す */
  applyOcr: (
    customerId: number,
    side: DocumentSide,
    body: { name?: string; address?: string; birthDate?: string; docNo?: string },
    contactId?: number
  ) => client.post<void>(`${base(customerId)}/${side}/ocr/apply`, body, {
    params: contactId == null ? undefined : { contactId },
  }),

  /**
   * 🔴 <b>証件の内容を、客の口頭同意のもとで「申告」として顧客主档へ転記する</b>
   *（裁定 14-2・V97）。
   *
   * <p>{@link applyOcr}（＝証件セットへ書く・対外に出さない）とは<b>別物</b>。
   * こちらは {@code customers} を書き、<b>税理士 CSV の住所欄に出る</b>。
   * 監査も別の語（{@code TRANSCRIBE}）で残るので、後から
   * 「機械が黙って書いたのか／人が同意を取って書いたのか」を見分けられる。</p>
   *
   * <p>⚠️ 送るのは<b>どの項目を採るかだけ</b>。値は後端が証件セットから読む ——
   * 値を送れる形にすると、この口が「証件に書かれていない住所を主档へ書く道」になる。</p>
   *
   * <p>⚠️ {@code side} を取らない。転記するのは<b>表裏を突き合わせた確定値</b>
   *（住所は裏の変更記載欄が優先）であって、特定の面の読みではない。</p>
   */
  transcribeAsDeclared: (
    customerId: number,
    body: { takeName: boolean; takeAddress: boolean; takeBirthDate: boolean }
  ) => client.post<void>(`${base(customerId)}/transcribe`, body),

  /** 名刺の読取結果を、人が確認してから联系人として保存する。OCR 原文は後端が保持する。 */
  confirmBusinessCardContact: (
    customerId: number,
    side: DocumentSide,
    body: { name: string; phone?: string; primary: boolean }
  ) => client.post(`${base(customerId).replace('/id-document', '/contacts')}/ocr-confirm`, { side, ...body }),

  /**
   * スキャン依頼。代理が居ない・複合機が ERROR なら 409（理由つき）。
   *
   * <p>送るのは `mode` だけ（`printCopy` は後端が mode から導く）。
   * <b>知らない mode は後端が 400 で断る</b> —— 既定へ倒すと、いつか
   * 「画像を残さないつもりで押したのに保存されていた」が静かに起こる。</p>
   */
  createScanJob: (customerId: number, body: { side: DocumentSide; mode: ScanJobMode }) =>
    client.post<ScanJob>(`${base(customerId)}/scan-jobs`, body),

  /** 依頼の現況。読むついでに後端が期限切れを倒す（遅延失効） */
  getScanJob: (customerId: number, jobId: number) =>
    client.get<ScanJob>(`${base(customerId)}/scan-jobs/${jobId}`),

  cancelScanJob: (customerId: number, jobId: number) =>
    client.post<void>(`${base(customerId)}/scan-jobs/${jobId}/cancel`),

  /**
   * 読み取り結果を見たが**直す所が無かった**（V77）。
   *
   * <p>🔴 これが無いと待办一覧が**ゼロに到達できない**。`applyOcr` は 1 項目も
   * 選ばないと 400（`NOTHING_TO_APPLY`）で弾くので、顧客マスタが既に正しい客には
   * 出口が無く、琥珀の小札が永久に残る。「消えないことで介入感を作る」仕掛けが
   * 常時鳴る警報に化ける。</p>
   */
  /**
   * `auto` ＝ 全項目が現在の記録と一致したので画面が自動で記録した（監査の本文だけ「自動核対」になる）。
   * `contactId` ＝ 法人の司機の写し。🔴 渡さないと会社そのものの写しだけが対象（司機の写しには印が付かない・Q-20261009-05 F9）
   */
  markOcrReviewed: (customerId: number, side: DocumentSide, auto = false, contactId?: number) => {
    const params = { ...(auto ? { auto: true } : {}), ...(contactId == null ? {} : { contactId }) };
    return Object.keys(params).length
      ? client.post<void>(`${base(customerId)}/${side}/ocr/review`, null, { params })
      : client.post<void>(`${base(customerId)}/${side}/ocr/review`);
  },

  /**
   * 預かりをこのお客様の写しへ移す（V77）。冪等。
   * 別のお客様へ紐付け済みの預かりは **409**（付け間違いを静かに直さない）。
   */
  attachIntake: (customerId: number, intakeId: number) =>
    client.post<{ documentId: number }>(`${base(customerId)}/attach`, { intakeId }),
};

/**
 * 顧客がまだ決まっていない写し＝**預かり**の入口（V77）。
 *
 * <p>🔴 **この経路は `/customers/{id}/` の下に置けない** —— 顧客がまだ決まっていない。
 * 便宜上どれかの顧客にぶら下げると「顧客 0 番」のような嘘の親を作ることになる。
 * また `/scanner-agent/` の下にも置けない（後端の `JwtAuthFilter` が前方一致で
 * 共有鍵チャネルに載せるので、JWT もロールも効かなくなる）。</p>
 */
export interface IntakeOcrContext {
  sessionId: string;
  expectedSha256: string;
}
export interface IntakeOcrResult {
  intakeId: number;
  sha256: string;
  ocrStatus?: OcrStatus | 'NONE';
  fields?: IdDocumentOcrFields;
  rawText?: string;
  error?: string;
}

const intakeBase = '/id-document-intake';

export const idDocumentIntakeApi = {
  getOcr: (intakeId: number, context: IntakeOcrContext) =>
    client.get<IntakeOcrResult>(`${intakeBase}/${intakeId}/ocr`, { params: context }),
  retryOcr: (intakeId: number, context: IntakeOcrContext) =>
    client.post<IntakeOcrResult>(`${intakeBase}/${intakeId}/ocr/retry`, context),
  /** まだ紐付いていない預かりの一覧。古い順（画面は**最古の経過日数**を出す） */
  list: () => client.get<IdDocumentIntake[]>(intakeBase),
  /**
   * 「登録が必要な身分証の写し」（大王 2026-10-30・D 草稿 v1）。人が手を動かす物だけを rows に、
   * 機械が片付ける物は automatic に件数だけ。振り分けは後端 `IntakeTriage` 1 か所。
   */
  triage: () => client.get<IntakeTriageView>(`${intakeBase}/triage`),
  /** 夜の整理を今すぐ（ADMIN）。既定は試し走り＝何も書かずに件数だけ */
  sweep: (dryRun = true) =>
    client.post<IntakeSweepResult>(`${intakeBase}/sweep`, null, { params: { dryRun } }),

  /** 画面から選んだ写真を顧客未定のまま預ける（複合機が壊れている日の逃げ道） */
  upload: (body: {
    plateNo?: string;
    side: DocumentSide;
    mime: string;
    imageBase64: string;
    docType?: string;
  }) => client.post<{ intakeId: number }>(intakeBase, body, { timeout: UPLOAD_API_TIMEOUT_MS }),

  /** 預かりの画像（ADMIN・OPERATOR＋DB の現在の操作員・閲覧監査つき）。signal は閉じたら取りやめる用 */
  image: (intakeId: number, signal?: AbortSignal) =>
    signal
      ? client.get<IdDocumentImage>(`${intakeBase}/${intakeId}/image`, { signal })
      : client.get<IdDocumentImage>(`${intakeBase}/${intakeId}/image`),

  /** 預かりを消す（**ADMIN 限定**。紐付け済みの行は 409 で消せない） */
  remove: (intakeId: number) => client.delete<void>(`${intakeBase}/${intakeId}`),
  /**
   * まとめて消す（大王の指摘 2026-09-19「为什么不能批量操作呢」）。
   *
   * ⚠️ 呼ぶ前に<b>消す中身を一覧で見せる</b>こと。件数だけの確認は 2026-09-19 に
   *    本物のお客様 1 件を巻き込んで消している。
   * ⚠️ DELETE ではなく POST（本文で id を渡すため）。
   */
  removeAll: (intakeIds: number[]) =>
    client.post<{ deleted: number[]; skipped: { intakeId: number; reason: string }[] }>(
      `${intakeBase}/bulk-delete`, { intakeIds }),

  /** 顧客が決まる前に複合機を動かす。返りは顧客側と同じ ScanJob */
  createScanJob: (body: { plateNo?: string; side: DocumentSide; mode: ScanJobMode }) =>
    client.post<ScanJob>(`${intakeBase}/scan-jobs`, body),

  getScanJob: (jobId: number) => client.get<ScanJob>(`${intakeBase}/scan-jobs/${jobId}`),

  cancelScanJob: (jobId: number) =>
    client.post<void>(`${intakeBase}/scan-jobs/${jobId}/cancel`),

  /**
   * 宙に浮いた写しの一覧（**ADMIN 限定**）。
   *
   * <p>渡せない物も `canHandOver: false` + `reason` で返ってくる ——
   * 画面はそれを**消さずに理由付きで出す**。一覧から黙って落とすと
   * 「19 件あるはずなのに 6 件しか出ない」になり、残りが消えたのか
   * 対象外なのか誰にも判らない。</p>
   */
  listStranded: () => client.get<StrandedIntake[]>(`${intakeBase}/stranded`),

  /**
   * 選んだ写しを顧客へ渡し直す（**ADMIN 限定**）。1 件ずつ独立して試す。
   *
   * @param forceReason 受付が取消・期限切れの写しを押し切るときの理由書。
   *   **普通に拾うときは渡さない**。越えられるのは「受付が完了していない」だけで、
   *   宛先が無い・既に渡っている・読み取り未了は理由書でも通らない（後端が拒む）。
   */
  handOverStranded: (intakeIds: number[], forceReason?: string) =>
    client.post<StrandedHandOverOutcome[]>(`${intakeBase}/stranded/hand-over`, {
      intakeIds,
      ...(forceReason ? { forceReason } : {}),
    }),
};

/** 宙に浮いた写し 1 件（後端 `StrandedSummary` の写し） */
export interface StrandedIntake {
  intakeId: number;
  plateNo?: string;
  docType?: string;
  ocrStatus?: string;
  sessionStatus?: string;
  customerId?: number;
  customerName?: string;
  createdAt?: string;
  /** 普通に渡してよいか */
  canHandOver: boolean;
  /** 渡せない理由。渡せるときは無い */
  reason?: string;
  /** 渡せないが、ADMIN が理由書を添えれば押し切れるか（判断は後端で済んでいる） */
  canForce: boolean;
  /**
   * 🔴 同じ証件が**他の客にも**ぶら下がっているか（2026-09-19）。
   *
   * <p>一枚の証件は一人の物。跨いでいるのは テスト痕跡・OCR の読み違い・なりすまし の
   * どれかで、どれであっても黙って法定記録にしてよい物ではない。
   * **後端が止める**ので、画面は理由を出すだけ（釦を隠すのは守りではない）。</p>
   */
  sharedWithOtherCustomers: boolean;
}

/** 拾い直しの結果 1 件。`reason: 'FORCED'` は成功だが押し切った印 */
export interface StrandedHandOverOutcome {
  intakeId: number;
  ok: boolean;
  reason?: string;
}

export const scannerAgentApi = {
  /**
   * 代理の生存確認。**JWT で通る**（`X-Scanner-Key` の通路ではない）。
   *
   * <p>代理キーの通路は `/scanner-agent/poll`（完全一致）と
   * `/scanner-agent/jobs/`（前方一致）だけで、`status` は意図的にそこから外して
   * ある — ブラウザが読む端点だから。**この先 `/scanner-agent/jobs/` の下に
   * ブラウザ用の端点をぶら下げないこと**（代理キーだけで通る穴になる）。</p>
   */
  status: () => client.get<ScannerAgentStatus>('/scanner-agent/status'),
};
