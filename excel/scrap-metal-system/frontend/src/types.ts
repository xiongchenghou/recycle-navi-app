// ========== マスタ系 ==========

export type InvoiceRegistrationVerificationStatus =
  | 'UNVERIFIED' | 'VERIFIED_REGISTERED' | 'VERIFIED_NOT_FOUND';
export type InvoiceRegistrationVerificationSource =
  | 'NTA_API' | 'MANUAL' | 'MANUAL_ENTRY' | 'LEGACY_ENTRY' | 'CSV_IMPORT';

/** 一覧の 1 行に載る後端の資料の状態（判定は後端 CustomerDataStatusSql。画面は utils/customerDataStatus） */
export interface CustomerDataStatus {
  idImageCount?: number;
  /** FULL＝全名 / SURNAME_ONLY＝姓だけ / CORPORATE＝法人（判定しない） */
  name?: 'FULL' | 'SURNAME_ONLY' | 'UNSURE' | 'CORPORATE';
  address?: boolean;
  phone?: boolean;
}

/** 4 項 ×「有／欠」の人数（その項目自身の条件だけ外して数えた数＝押せばその人数になる） */
/** 各項の選択肢ごとの人数。画像・住所・電話は has / missing、氏名は full / surnameOnly / unsure */
export type DataStatusCounts = Partial<Record<'idImage' | 'name' | 'address' | 'phone', Partial<Record<string, number>>>>;

export interface PlateHistoryCar {
  plateNo: string;
  plateRegion: string;
  plateClass: string;
  plateKana: string;
  lastUsedAt?: string | null;
  useCount: number;
  registered?: boolean;
}

export interface Customer {
  id: number;
  /** テストの回の受付の後に作られた顧客（V123・BOARD #66） */
  isTest?: boolean | null;
  region: string;
  plateNo: string;
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  name: string;
  nameKana?: string;
  features: string;
  /**
   * 「いつも持ってくる品目」。車号を打った候補一覧でだけ後端が詰める（見分けの材料）。
   * 過半に満たない客には付かない — 「いつも」でないものを「いつも」と出さないため。
   */
  usualProduct?: string;
  primaryContactName?: string;
  primaryContactPhone?: string;
  hasRelatedImages?: boolean;
  /** 本人範囲の読み取り専用材料。欠落は「無し」ではなく未確認。 */
  counterEvidence?: {
    hasFrontImage?: boolean | null;
    hasBackImage?: boolean | null;
    /** 主档登记状态，不包含可信历史可能提供的回填号码。 */
    phonePresent?: boolean | null;
    reusableFrontLive?: boolean | null;
    reusableFrontTest?: boolean | null;
    /** 写しを使えない理由（「OCR へ渡す」の予告と同じ判断・大王 2026-12-06）。使える・未判定は null */
    reuseReasonLive?: string | null;
    reuseReasonTest?: string | null;
    requiresContact?: boolean | null;
  } | null;
  /**
   * 直近12か月の来店回数（`public ∪ archive_YYYYMMDD` の伝票、作廃を除く）。
   * 車号検索の候補一覧でだけ後端が詰める（Phase 0, vehicle-plate-customer-matching, 2026-09-04）。
   * 9/1 リセットで `totalTransactions` が 0 に戻った後の並び替え材料 —— `customerBoost.ts` が読む。
   */
  visitCount12m?: number;
  /** 最終来店日時（全期間、`public ∪ archive`）。`lastTransactionAt` とは別物（あちらは9/1以降のみ） */
  lastVisitAt?: string;
  /** よく来る曜日（ISO 1=月〜7=日）。先験としては弱いので表示用のみ、並び替えには使わない */
  usualWeekday?: number;
  /** この検索結果の集合内で、この客の visitCount12m が占める割合（0〜1）。全員0なら undefined */
  plateShare?: number;
  pinyin?: string;
  pinyinInitial?: string;
  createdAt?: string;
  updatedAt?: string;
  lastTransactionAt?: string;
  tags?: string[];
  photo?: string;
  totalTransactions?: number;
  totalAmount?: number;
  paymentTerms?: string;
  creditLimit?: number;
  creditRating?: string;
  invoiceRegistration?: string;
  invoiceRegistrationStatus?: InvoiceRegistrationVerificationStatus;
  invoiceRegistrationVerifiedAt?: string | null;
  invoiceRegistrationVerificationSource?: InvoiceRegistrationVerificationSource | null;
  /** 登録番号を最後に登録・変更した時刻と人（V192〔仮番〕・読むだけ） */
  invoiceRegistrationEnteredAt?: string | null;
  invoiceRegistrationEnteredBy?: string | null;
  /** 屋号（個人事業主だけ・伝票の宛名の既定）。更新で送らなければ触らない・空文字は外す */
  tradeName?: string | null;
  invoiceRegistrationVerificationUpdate?: boolean;
  qualityRequirements?: string;
  /** 支払条件: 既定支払方法（null = 未設定 → CASH 扱い） */
  defaultPaymentMethod?: 'CASH' | 'MONTHLY' | 'TRANSFER' | null;
  /** 支払条件: 締日 (1-31, null = 未設定) */
  closingDay?: number | null;
  /** 支払条件: 支払日 (1-31, 31 = 月末, null = 未設定) */
  paymentDay?: number | null;
  /**
   * 取引区分: この相手は売り先か（true = 販売＝お金が入る）。
   * 伝票種別の既定値。伝票画面のスイッチで 1 枚ごとに上書きできる（V19/M1）。
   */
  isSalesPartner?: boolean;
  /** 読み取り専用: 作廃でない販売伝票が 1 枚でもある（売り先の実態） */
  hasSales?: boolean;
  /** 読み取り専用: 収購伝票（全期間・作廃除く）に月結が 1 枚でもある。付款方式の既定値の根拠（Q-20261008-18） */
  hasMonthlyHistory?: boolean | null;
  /** 読み取り専用: 「この会社の支払は月結／現金」を操作員が一度判断した（二度と聞かない・Q-20261008-18 修訂） */
  paymentDefaultConfirmed?: boolean | null;
  /** 販売時の既定消費税率(%)。null = 会社既定(10%)（V25/F8） */
  salesTaxRate?: number | null;
  /** 売掛の締日（1-31, 31=月末扱い）。仕入側の closingDay とは別（V26/F8） */
  salesClosingDay?: number | null;
  /** 売掛の入金日（1-31, 31=月末扱い）（V26/F8） */
  salesPaymentDay?: number | null;
  /**
   * 本人確認書類（免許証）のコピーを控えてあるか。
   * **読み取り専用** — `PUT /customers/{id}` では書けない（後端が無視する）。
   * 更新は `/customers/{id}/id-document/mark` とスキャン・アップロードだけを通る。
   */
  idDocumentCopied?: boolean;
  /** 控えた日時（ISO）。`idDocumentCopied` が false のときは付かない（Jackson non_null） */
  idDocumentCopiedAt?: string | null;
  /**
   * 顧客区分（V77・`CORPORATE` / `SOLE_PROPRIETOR` / `INDIVIDUAL`）。
   * <b>NULL = 未指定</b>で、そのとき画面が推定を出す（`utils/customerKind.ts`）。
   * 書くときは専用の意図フラグ `customerKindUpdate` が要る。
   */
  customerKind?: string | null;
  /**
   * 法人か（後端 `CustomerCategoryResolver.isCorporate` の判定・読み取り専用）。顧客区分が空なら社名から推定。
   * 〔2026-09-27 に開単の「お名前確認」を撤去したので、いま前端に読み手は無い。後端は送り続ける〕
   */
  corporate?: boolean | null;
  /** 住所。`profileFieldsUpdate: true` を付けたときだけ後端が書く（null = クリア） */
  address?: string | null;
  /** 生年月日（YYYY-MM-DD）。address と同じく `profileFieldsUpdate` の射程 */
  birthDate?: string | null;
  /**
   * 免許証番号（12桁）。**画面には全桁を出す**（大王の裁定 2026-09-03
   * 「写进主档且画面直接显示全号」）。address / birthDate と同じく
   * `profileFieldsUpdate` を付けたときだけ後端が書く。
   *
   * <p>⚠️ 面ごとの控え（`IdDocumentSide.docNoMasked`）は**伏せたまま**。
   * あちらは画像に紐づく読み取り結果で、こちらは顧客マスタの正本。</p>
   */
  idDocumentNo?: string | null;
  /**
   * 郵便番号（V111・便6）。税理士へ出す仕入税額控除の根拠 CSV が読む欄。
   * address / birthDate と同じく `profileFieldsUpdate` の射程（5 項目まとめて送る）。
   */
  postalCode?: string | null;
  /**
   * 電話（V111・便6）。区切り入りの形で持つ（実データの形に合わせる）。
   *
   * <p>⚠️ <b>顧客主档の電話</b>であって、担当者（`CustomerContact.phone`）とは別物。
   * 法人では会社の代表番号がここに入る。`profileFieldsUpdate` の射程。</p>
   */
  phone?: string | null;
  /** 統合済みの旧識別情報（旧顧客名・旧車番）でヒットした場合 true（F4） */
  matchedFormerIdentity?: boolean;
  /** この客が開いた車（開単の名前検索の候補と顧客一覧・新しい順に最大 50 台）。undefined＝調べていない */
  plateHistory?: PlateHistoryCar[] | null;
  plateHistoryTotal?: number | null;
  /** この車号で伝票を切った最後の日（YYYY-MM-DD・車号検索で伝票から当たった客）。档案と違う車でも「この客の車」（大王 2026-10-12・6988） */
  slipPlateLastUsedAt?: string | null;
  /** 探した車号（伝票または合併前の档案の車号で当たった客）。車牌の表示は plateAsSearched を通す（大王 2026-11-04） */
  slipPlateNo?: string | null;
  /** その車号の地名・分類番号・かな（この客がこの車号で切った最近の伝票から・大王 2026-10-13） */
  slipPlateRegion?: string | null;
  slipPlateClass?: string | null;
  slipPlateKana?: string | null;
  /** この車号で最後に来た司機（法人・作廃／テスト除く・合併は残った方）。候補行で先頭に並べて印を付けるだけ、自動では選ばない（裁定 175〔仮番〕） */
  slipPlateLastContactId?: number | null;
  /** 存档の表面の写しの氏名（個人のみ）と客名との関係（後端 CustomerService.idNameRelation・大王 2026-10-13） */
  idDocumentName?: string | null;
  idNameRelation?: 'SAME' | 'NOTATION' | 'EXPANDS' | 'DIFFERENT' | 'BIRTH_MISMATCH' | null;
  /** ヒットした旧顧客名（matchedFormerIdentity 時のみ） */
  formerName?: string;
  /** ヒットした旧車番（matchedFormerIdentity 時のみ） */
  formerPlateNo?: string;
  /**
   * 資料の状態 4 項（読み取り専用・顧客管理の一覧だけが載せる。大王 2026-10-22 客户页大改）。
   * 判定は後端 CustomerDataStatusSql の 1 か所。他の経路では来ない（＝何も出さない）。
   */
  dataStatus?: CustomerDataStatus;
}

/**
 * 顧客作成・更新リクエスト。
 * `paymentTermsUpdate: true` を含む場合のみ、後端が支払条件 3 項目
 * (defaultPaymentMethod / closingDay / paymentDay) を書き込む（null = クリア）。
 * フラグ無しの部分更新（車牌編集・特徴autosave等）では支払条件は変更されない。
 */
export type CustomerUpsertRequest = Partial<Customer> & {
  paymentTermsUpdate?: boolean;
  /**
   * `true` のときのみ後端が販売条件 3 項目
   * (salesClosingDay / salesPaymentDay / salesTaxRate) を書き込む（null = クリア）。
   * paymentTermsUpdate とは独立 — 片方だけ送っても他方は壊れない（V26/F8）。
   */
  salesTermsUpdate?: boolean;
  /**
   * `true` のときのみ後端が本人情報 <b>5 項目</b>
   * (address / birthDate / idDocumentNo / postalCode / phone) を書き込む（null = クリア）。
   * **5 項目まとめて送ること** —— 後端は 1 回の UpdateWrapper で全部書くので、
   * 欠けた項目は黙って NULL になる。
   *
   * <p>🔴 <b>手で組み立てないこと。</b>V111 で 2 列増えたとき、送り手 2 か所が 3 項目のままで、
   * <b>顧客を保存するたびに郵便番号と電話が NULL へ戻る</b>状態になっていた。
   * `utils/customerProfileFields.ts` の `profileFieldsPatch()` を通せば、
   * 欠けた項目は<b>型エラー</b>になる（護衛ではなく、作れなくする）。</p>
   * フラグ無しの部分更新（車牌編集・特徴 autosave 等）では住所・生年月日は保持される。
   *
   * <p>⚠️ `idDocumentCopied` / `idDocumentCopiedAt` は<b>この経路では絶対に書けない</b> —
   * 伝票画面の `selectCustomer` が `Customer` を丸ごと PUT で返すので、
   * 後端が受け取っても無視する契約になっている。</p>
   */
  profileFieldsUpdate?: boolean;
  /**
   * `true` のときだけ後端が `customerKind` を書く（null = 推定に任せる）。
   *
   * <p>🔴 <b>`profileFieldsUpdate` へ相乗りさせてはいけない。</b>あちらは
   * 「address / birthDate / idDocumentNo を 3 つまとめて書く（欠けたら NULL）」という契約で、
   * <b>OCR の反映がそのフラグを立てて 3 項目だけ送る</b>。そこへ顧客区分を混ぜると
   * <b>証件を反映するたびに区分が黙って消える</b>（後端 `CustomerDTO` の注記も同じことを言う）。</p>
   */
  customerKindUpdate?: boolean;
};

export type TaxMaterialClassification = 'UNCLASSIFIED' | 'COPPER_BASED' | 'OTHER_METAL' | 'NOT_APPLICABLE';
export type TaxMaterialClassificationSource = 'LEGACY_UNCLASSIFIED' | 'PRODUCT_DEFAULT' | 'MANUAL_OVERRIDE';

export interface Product {
  id: number;
  name: string;
  /** 外場の多言語品名（V151。空なら外場は日本語名）。更新時は '' で消す */
  nameEn?: string | null;
  nameVi?: string | null;
  nameZh?: string | null;
  unitPrice: number;
  /**
   * 売値（税抜・V171 仮番号）。null＝未設定 —— 販売伝票は前回の売値を出す（大王 2026-10-22）。
   * 消すときは update に `clearSalePrice: true` を送る（null は後端で「変えない」と同じ）
   */
  salePrice?: number | null;
  category: string;
  categoryId?: number;
  dustRate: number;
  /** 固定控除 kg（V129）。開単で商品を選ぶと行の重量控除の初期値になる */
  defaultWeightDeduction?: number;
  /**
   * 売りの控除 %（V177・大王 2026-10-24）。販売伝票で商品を選ぶと (総重量−空車)×率% を 10kg 単位に
   * 四捨五入して行の重量控除へ入れる（{@link saleDeductionKg}）。0・未設定＝控除なし
   */
  saleDeductionRate?: number;
  priceDirection: string;
  /**
   * 最後に単価が実際に動いた時刻（`price_history` の old≠new の最新・JST）。
   * 商品選択の ▲▼ は 7 日以内の改定だけに出す判断材料（`recentPriceDirection`）。改定履歴が無ければ付かない
   */
  priceChangedAt?: string | null;
  isActive?: boolean;
  unit?: string;
  sortOrder?: number;
  marketMetalType?: string;
  recoveryRate?: number;
  processingFee?: number;
  updatedAt?: string;
  referencePrice?: number;
  suggestedPrice?: number;
  /**
   * 参考価格の出どころ。銅は自社建値(JX金属)、アルミ・亜鉛・ニッケルは
   * 自社建値が無いので市場参考(metals-api(LME)) — 同じ列に口径の違う数が並ぶ。
   * 国際相場と国内建値は ~10%(国内プレミアム)ずれる。
   */
  referenceSource?: string;
  /** 税額を決める値ではなく、特定金属くず判定に使う品目既定。 */
  taxMaterialClassification?: TaxMaterialClassification;
  /** 品目既定を変更するときだけ送る監査理由。 */
  taxMaterialChangeReason?: string;
}

export interface ProductCategory {
  id: number;
  name: string;
  displayOrder: number;
  color: string;
  icon: string;
  isActive: boolean;
  productCount: number;
}

export interface PriceHistory {
  id: number;
  productId: number;
  productName: string;
  oldPrice: number;
  newPrice: number;
  oldDustRate?: number;
  newDustRate?: number;
  /**
   * MANUAL / BATCH / IMPORT は値動き。RENAME / CATEGORY は値動きではない監査行で、
   * old と new に同じ価格が入る。価格専用の recent / 改価報告からは除外されるが、
   * 商品変更履歴と品目ごとの履歴には現れる。
   */
  changeType: 'MANUAL' | 'BATCH' | 'IMPORT' | 'RENAME' | 'CATEGORY' | 'RELATION' | 'SALE_PRICE' | 'DEACTIVATE' | 'ACTIVATE' | 'MERGE' | 'UNMERGE';
  changeReason?: string;
  /** 売値（税抜）の旧値・新値。SALE_PRICE 行だけ（V218〔仮番〕）。null＝未設定。両方無い SALE_PRICE 行は読めなかった旧い行 */
  oldSalePrice?: number | null;
  newSalePrice?: number | null;
  /** どこで直したか（V218〔仮番〕）: BOARD / SELECTOR / GRID / UNDO / COMPETITOR。旧い行は無い */
  changeSource?: string | null;
  operatorName?: string;
  createdAt: string;
}

export type MetalType = 'COPPER' | 'ALUMINUM' | 'NICKEL' | 'ZINC';

export interface MarketPrice {
  id: number;
  priceDate: string;
  metalType: MetalType;
  lmePriceUsd?: number;
  exchangeRate?: number;
  domesticPrice: number;
  premium?: number;
  source?: string;
  operatorName?: string;
  notes?: string;
}

export interface BatchPriceUpdateRequest {
  category?: string;
  productIds?: number[];
  adjustmentType: 'PERCENT' | 'FIXED';
  adjustmentValue: number;
  operatorName: string;
  reason?: string;
}

export interface ProductCreateRequest {
  name: string;
  unitPrice: number;
  /** 売値（税抜）。空なら送らない */
  salePrice?: number;
  category: string;
  dustRate?: number;
  sortOrder?: number;
  unit?: string;
  marketMetalType?: string;
  recoveryRate?: number;
  processingFee?: number;
  taxMaterialClassification?: TaxMaterialClassification;
}

export interface Operator {
  id: number;
  name: string;
}

// ========== 伝票系 ==========

export type SlipStatus = 'INPUTTING' | 'SAVED' | 'PRINTED' | 'LEDGER_CONFIRMED' | 'VOID';
export type PaymentType = 'CASH' | 'TRANSFER' | null;

export type PriceTaxMode = 'EXCL' | 'INCL';

/** 別収費用の 1 行（裁定 138〔仮番〕・後端 OffSlipChargeLine）。要求では chargeTypeId・quantity・unitPrice だけを読む */
export interface OffSlipChargeLine {
  id?: number;
  chargeTypeId: number;
  name: string;
  unitKind: 'KG' | 'PIECE';
  unitLabel: string;
  quantity: number;
  /** 総重量・皮重（V187・外場がゴミを量った行だけ・対で持つ）。あれば数量＝総重量 − 皮重（後端が決め直す） */
  grossWeight?: number | null;
  tareWeight?: number | null;
  unitPrice: number;
  defaultPrice?: number | null;
  /** 外場が量ったゴミ行の鍵 field:<readingId>（画面だけ・後端へは送らない・utils/fieldGarbage） */
  clientKey?: string;
  amount?: number;
}

/** 別収費用の種類（管理者が設定・消さない） */
export interface OffSlipChargeType {
  id: number;
  name: string;
  unitKind: 'KG' | 'PIECE';
  unitLabel: string;
  defaultPrice: number;
  showOnEntry: boolean;
  sortOrder: number;
  updatedAt?: string;
  updatedBy?: string | null;
}

/** 別収費用の数えの 1 行（作廃も返す・voided で印） */
export interface OffSlipChargeStatRow {
  id: number;
  slipId: number;
  slipNo?: number | null;
  transactionDate?: string | null;
  customerName?: string | null;
  paymentMethod?: string | null;
  operatorName?: string | null;
  voided?: boolean;
  name: string;
  unitKind: string;
  unitLabel: string;
  quantity: number;
  unitPrice: number;
  defaultPrice?: number | null;
  amount: number;
  createdBy?: string | null;
  /** 行を書いた時刻（画面の「時刻」列） */
  createdAt?: string | null;
}

export interface SlipItem {
  id: number;
  lineNo: number;
  productId?: number;
  productName: string;
  grossWeight: number;
  emptyWeight: number;
  dustRate: number;
  dustDeduction: number;
  weightDeduction: number;
  netWeight: number;
  /** 入力した単価の税区分。旧行・未指定は EXCL。 */
  priceTaxMode?: PriceTaxMode | null;
  unitPrice: number;
  amount: number;
  /** 記録時点の単位スナップショット（V40）。NULL/未設定 → kg 表示。
      タイヤは「本」で数えるので、決め打ちで kg にすると別の取引に見える */
  unit?: string | null;
  taxMaterialClassification?: TaxMaterialClassification;
  taxMaterialClassificationSource?: TaxMaterialClassificationSource;
  taxMaterialOriginalClassification?: TaxMaterialClassification | null;
  taxMaterialOverrideReason?: string | null;
  taxMaterialOverriddenBy?: string | null;
  taxMaterialOverriddenAt?: string | null;
  /** 格の大秤の出所（V202・大秤データ活用 第 3 条〔仮番〕）。判断と復元は utils/scaleSource。紙・PDF・iPad には載せない */
  grossScaleSource?: ScaleSourceKind | null;
  grossScaleValue?: number | null;
  grossScaleTakeId?: number | null;
  tareScaleSource?: ScaleSourceKind | null;
  tareScaleValue?: number | null;
  tareScaleTakeId?: number | null;
  /** 取り入れ方（V209・読むだけ・take_id から引く）。JUST_LEFT＝車が降りた後／UNSTABLE＝揺れ中。安定・引けない時は無し */
  grossScaleTakeMode?: ScaleTakeModeKind | null;
  tareScaleTakeMode?: ScaleTakeModeKind | null;
}

/**
 * 伝票に起きたことの 1 行（`slip_audit_log`）。
 * 記録自体は前からあったが、読む口が無く画面にも出ていなかった（2026-08-14 に開通）。
 * `oldData` / `newData` は伝票まるごとの JSON で重いので後端が返さない。
 */
export interface SlipAuditLog {
  id: number;
  slipId: number;
  slipNo: number;
  action: string;
  /** 記録していない経路がある（印刷など）。無い場合は「—」を出す */
  operatorName?: string | null;
  createdAt: string;
}

export interface Slip {
  id: number;
  /** 伝票は保存済みだが在庫出荷（OUTBOUND）だけ作れなかった（後端の一行・成功時は無い） */
  outboundWarning?: string;
  slipNo: number;
  transactionDate: string;
  customerId?: number;
  customerName: string;
  /** 紙の宛名に刷った屋号の写し（V192〔仮番〕）。customerName は本人の名前のまま */
  printedTradeName?: string | null;
  /** この伝票に登録番号を刷らない理由: PERSONAL / CUSTOMER_DENIED */
  invoiceNumberSuppressed?: 'PERSONAL' | 'CUSTOMER_DENIED' | null;
  /** Excel が断線中に付けた仮番（V215〔仮番〕・例 仮-K7Q2M9-001）。正式番号は slipNo */
  excelProvisionalNo?: string | null;
  /** 同じ仮番の伝票が他にも在る＝要確認 */
  excelProvisionalConflict?: boolean | null;
  transactionAddress?: string;
  transactionProfileChoice?: import('./utils/counterTransactionProfile').TransactionProfileChoice;
  plateNo: string;
  region: string;
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  operatorName: string;
  remarks: string;
  totalNetWeight: number;
  totalAmount: number;
  taxAmount: number;
  /**
   * 記帳時点の消費税率(%)スナップショット（V25）。
   * null = V25 以前の伝票 = 内税10%で確定済み。**再計算してはならない**。
   * 販売は外税（税抜合計に上乗せ）、仕入は内税10%固定。
   */
  taxRate?: number | null;
  slipType?: 'PURCHASE' | 'SALE';
  status: SlipStatus;
  /**
   * 印刷後ダイアログで確定した支払区分。W3 で MONTHLY も入るようになった。
   * 表示は原則 paymentMethod（権威）を見ること。こちらは旧データの手掛かり。
   */
  paymentType?: 'CASH' | 'MONTHLY' | 'TRANSFER' | null;
  /** 支払方法 (CASH=現金 / MONTHLY=月結 / TRANSFER=振込 / PAY_LATER=後日払い)。省略時は後端で CASH */
  paymentMethod?: 'CASH' | 'MONTHLY' | 'TRANSFER' | 'PAY_LATER';
  /** 後日払いのお支払予定日（yyyy-MM-dd）。単票の応答だけに載る（一覧では無い） */
  payLaterDueDate?: string | null;
  /** 後日払いを支払った時刻。未払い・後日払いでなければ null */
  payLaterPaidAt?: string | null;
  /** 三口座現金管理でこの仕入支払を記録した不変イベント。 */
  cashPayoutEventId?: number | null;
  /** 支払現金を返却済みなら、その追記イベント。元の支払イベントは変更しない。 */
  cashReturnEventId?: number | null;
  /** true の伝票は旧伝票操作で現金事実を変更・取消できない。 */
  cashFactImmutable?: boolean;
  printedAt: string | null;
  /**
   * 外場の来場を印刷済みにした結果（mark-printed に fieldWorkId を付けたときだけ・保存しない）。
   * MARKED＝外場を閉じた／FINAL＝もう閉じている・伝票が無い（試さない）／FAILED＝閉じられなかった（PC が取り直す）
   */
  fieldPrintMark?: 'MARKED' | 'FINAL' | 'FAILED';
  ledgerConfirmedAt: string | null;
  /** 売鉄記録・売掛金へ計上した日時（V48）。null = 未計上（印刷済みでも売上に数えない） */
  saleConfirmedAt?: string | null;
  cancelledAt?: string | null;
  cancelledBy?: string | null;
  cancelReason?: string | null;
  isNewCustomer?: boolean;
  /**
   * 取引履歴の検索で、控え（顧客名・車号）は検索語と違うのに顧客 id 経由で当たった行。
   * 改名・換車した客を今日の名前／車号で探したときに出る。画面は行に「現：○○」の小字を出す。
   * 普通に当たった行では後端が返さない（non_null）ので undefined。
   */
  matchedViaCustomer?: boolean;
  /** 楽観ロック用バージョン（更新のたびに +1。更新リクエストで送り返す） */
  version?: number;
  /** 続き伝票（V124）なら 1 枚目の id。1 枚目・普通の伝票は undefined（non_null） */
  continuationOfSlipId?: number;
  /** その取引日の何件目か（VOID は採番外 → null。取引履歴でのみ充填） */
  daySeq?: number | null;
  /** その顧客の通算何回目の取引か（1 = 初回。customer_id 無しは null） */
  customerSeq?: number | null;
  /** 緑の「初回」を出すか（後端 first_visit・utils/customerFirstVisit.ts が唯一の読み口） */
  customerFirstVisit?: boolean | null;
  /**
   * 顧客区分。出どころは2通りで、`customerCategoryFromSnapshot` で区別する。
   * - 控え（V42 以降の伝票）= 取引した時点の記録。**当時の事実**
   * - 推定（控えの無い伝票）= 現在のマスタの社名と登録番号からの導出
   * 一覧でのみ充填され、顧客が紐付いておらず控えも無ければ undefined。
   */
  customerCategory?: 'CORPORATE' | 'SOLE_PROPRIETOR' | 'INDIVIDUAL' | null;
  /** 判定の根拠（ツールチップ用）。控えか推定かもこの文言に入る */
  customerCategoryBasis?: string | null;
  /** 推定が positive に決まったか。false = 消去法の「個人」 */
  customerCategoryCertain?: boolean | null;
  /** true = 取引時点の控え（当時の事実）。false = 現在のマスタからの推定 */
  customerCategoryFromSnapshot?: boolean | null;

  // ── 一覧の行で「この人は誰か」を見分けるための材料（検索ページングでのみ充填） ──
  // 判断は utils/customerIdentityFace.ts が唯一の出どころ。JSX でこれらを直接読まないこと。
  // ⚠️ 後端は non_null なので、値が無い項目は<b>鍵ごと応答から消える</b> → すべて optional。

  /** 顧客マスタの特徴メモ（原文）。`splitFeatures` で分ける */
  customerFeatures?: string | null;
  /** 人が明示した顧客区分（V77）。機械の推定 `customerCategory` とは別物 */
  customerKind?: string | null;
  /** 身分証の控えを取った時刻（V74）。無い ＝「取っていない」か「材料が届いていない」 */
  customerIdDocumentCopiedAt?: string | null;
  /** 身分証の種類（運転免許証など）。控えが在っても空のことがある */
  customerIdDocumentType?: string | null;
  /**
   * 顧客マスタに写真が 1 枚でも在るか。<b>写真そのものは運ばれない</b>
   * （800px の JPEG で 1 枚 120〜200KB、1 ページ 100 行なので載せられない）。
   * 実体は `GET /customers/photo-thumbs?ids=` が疎らに返す。
   * この項目が在ること自体が「後端の充填が届いた」印でもある。
   */
  customerHasPhoto?: boolean | null;

  // ── 取引履歴の「証件」列（2026-10-10 v8 草稿・D11 の 8 態。検索ページングでのみ充填） ──
  // 判断は utils/idEvidenceFace.ts が唯一の出どころ。JSX でこれらを直接読まないこと。
  // 🔴 <b>`idEvidence` が無い ＝「材料が届いていない」</b>（後端がまだ古い・充填が落ちた）。
  //    「証件なし」ではない —— 画面は何も描かない（brief §6 の硬い要件）。

  /** 証件の 8 態（`util/SlipIdEvidenceSql.STATE` が正本） */
  idEvidence?: SlipIdEvidence | null;
  /** 台帳が凍結した受付の証件（表）。THIS_SLIP / REUSED のとき */
  idFrontIntakeId?: number | null;
  /** THIS_SLIP＝受付の読取時刻 / REUSED＝元の写しの読取時刻 / ON_FILE＝控えの初回登録 */
  idEvidenceAt?: string | null;
  /** 受付の証件の有効期限が取引日より前（THIS_SLIP / REUSED のときだけ意味を持つ） */
  idExpired?: boolean | null;
  /** 台帳の古物「確認の方法」の原値（ID_PRESENTED / DECLARATION_AND_SIGNATURE / …） */
  idCheckMethod?: string | null;
  /** 控えの初回登録がこの取引より後（ON_FILE のとき「控え（取引後）」） */
  idOnFileAfterTxn?: boolean | null;
  /** NONE で、控えに裏面だけ在る */
  idBackOnly?: boolean | null;
  /** 拡大で裏面を出してよい（個人・裏面あり・表裏ともマイナンバーカードではない。後端が判定） */
  idBackViewable?: boolean | null;

  /** 別収費用（ゴミ代など・裁定 138〔仮番〕）。伝票の合計・税・紙には入らない。 */
  offSlipCharges?: OffSlipChargeLine[];
  items: SlipItem[];
  // ===== 情報未提供の差し引き（扣税・V103）=====
  /** PROVIDED / NOT_PROVIDED / NOT_APPLICABLE / EXCEL。null = 補完機能より前の伝票（未記録） */
  /** テストの回の伝票（V123・BOARD #66）。一覧に「テスト」の徽章 */
  isTest?: boolean | null;
  infoProvisionStatus?: string | null;
  notProvidedReason?: string | null;
  notProvidedNote?: string | null;
  /** 経過措置の控除割合(%)。引いたときだけ入る */
  transitionalRate?: number | null;
  /** 差し引いた額（円）。🔴 totalAmount は既に<b>引いた後</b>（裁定 68-1） */
  deductionAmount?: number | null;
  /** 決定を固めた時刻。非 null = もう動かせない。🔴 printedAt とは別物（印刷取消で戻らない） */
  deductionLockedAt?: string | null;
  /** 伝票の列から分かる範囲で印刷したことがあるか（物理削除の釦を出すか。正本は後端の検査） */
  everPrinted?: boolean | null;
  /** 記録済み明細から導いた整単税別（2026-10-05）。混在・仕入は null */
  salePriceTaxMode?: PriceTaxMode | null;
  legacyMixedSalePriceTaxMode?: boolean;
}

// ========== 顧客の顔写真のサムネ（取引履歴の一覧用） ==========

/**
 * `GET /customers/photo-thumbs?ids=` の 1 行。<b>写真を持つ顧客の分だけ</b>返る
 * （持たない顧客は現れない＝疎ら）。一覧の行に載せる 40px の絵はこれ。
 */
/**
 * `GET /customers/id-thumbs?ids=` の 1 行（後端 `CustomerIdThumbDTO`）。
 * <b>証明書の表（テストでない写し）を持つ顧客だけ</b>が返る（疎ら）。
 * ⚠️ 後端は non_null なので値の無い項目は鍵ごと消える → customerId 以外は optional。
 * 🔴 base64 は <b>img に入れるだけ</b>。store・localStorage へは置かない（証件の画像）。
 */
export interface CustomerListIdThumb {
  customerId: number;
  documentId?: number;
  /** 法人の担当者の写しなら担当者 id（拡大はこの id で同じ写しを引く） */
  contactId?: number;
  docType?: string;
  capturedAt?: string;
  sha256?: string;
  thumbMime?: string;
  thumbBase64?: string;
  width?: number;
  height?: number;
}

export interface CustomerPhotoThumb {
  customerId: number;
  /** その顧客が持っている枚数（1〜3）。行には 1 枚目だけ出す */
  count: number;
  /** 縮小できなかったときは両方 null（写真は在るのに絵が出せない状態） */
  thumbMime?: string | null;
  thumbBase64?: string | null;
}

// ========== 伝票の写真（V73） ==========

/**
 * 詳細一覧の 1 枚ぶん。サムネは載るが<b>原図は載らない</b> ——
 * 原図は開いたときに `getPhoto` で 1 枚だけ引く（4 枚まとめて運ぶと 4MB になる）。
 */
export interface SlipPhotoMeta {
  id: number;
  slipId: number;
  /** 1..4。表示順であり、後端の UNIQUE(slip_id, position) の値そのもの */
  position: number;
  /** 原図の MIME（`byteSize` と同じく原図の属性。表示に使うのは thumb 側） */
  mime: string;
  byteSize: number;
  thumbMime: string;
  thumbBase64: string;
  createdByName: string | null;
  createdAt: string;
}

/** 拡大表示用の 1 枚（原図の base64 つき） */
export interface SlipPhoto extends SlipPhotoMeta {
  imageBase64: string;
}

/**
 * 一覧のサムネ 1 行ぶん。
 * ⚠️ <b>写真が 0 枚の伝票はそもそも配列に現れない</b>（後端が疎に返す）。
 * 「無い＝0 枚」として扱うこと。
 */
export interface SlipPhotoThumb {
  slipId: number;
  count: number;
  thumbMime: string;
  thumbBase64: string;
}

// ========== 取引履歴の証件列（2026-10-10 v8 草稿・D11） ==========

/**
 * 伝票ごとの証件の 8 態（後端 `util/SlipIdEvidenceSql.STATE` が正本。判定の順もそちら）。
 * THIS_SLIP＝この取引で読んだ / REUSED＝既往の写し / ON_FILE＝顧客の控えだけ / NONE＝なし /
 * CORP_QUICK＝法人の快速受付 / SALE＝販売（対象外） / EXCEL＝VBA 同期 / UNKNOWN＝台帳がまだ無い
 */
export type SlipIdEvidence =
  | 'THIS_SLIP' | 'REUSED' | 'ON_FILE' | 'NONE'
  | 'CORP_QUICK' | 'SALE' | 'EXCEL' | 'UNKNOWN';

/**
 * `GET /slips/id-thumbs?slipIds=` の 1 行（後端 `SlipIdThumbDTO`）。
 * <b>出せる小図のある伝票だけ</b>が返る（無い伝票は現れない＝疎ら）。
 * ⚠️ 後端は non_null なので値の無い項目は鍵ごと消える → 全部 optional。
 * 🔴 base64 は <b>img に入れるだけ</b>。store・localStorage へは置かない（証件の画像）。
 */
export interface SlipIdThumb {
  slipId: number;
  evidence?: SlipIdEvidence;
  /** INTAKE＝受付の証件（台帳が凍結した物） / DOCUMENT＝顧客の控え（現在） */
  source?: 'INTAKE' | 'DOCUMENT';
  intakeId?: number;
  documentId?: number;
  customerId?: number;
  contactId?: number;
  docType?: string;
  capturedAt?: string;
  sha256?: string;
  thumbMime?: string;
  thumbBase64?: string;
  width?: number;
  height?: number;
}

// ========== リクエスト ==========

export interface CreateSlipItemRequest {
  /** Existing row identity for update only; the server validates ownership. */
  itemId?: number;
  productId?: number;
  productName: string;
  grossWeight: number;
  emptyWeight?: number;
  dustRate?: number;
  weightDeduction?: number;
  /** 入力した単価の税区分。旧行・未指定は EXCL。 */
  priceTaxMode?: PriceTaxMode | null;
  unitPrice: number;
  taxMaterialClassification?: TaxMaterialClassification;
  taxMaterialOverrideReason?: string;
  /** 格の大秤の出所（V202・大秤データ活用 第 3 条〔仮番〕）。判断と復元は utils/scaleSource。紙・PDF・iPad には載せない */
  grossScaleSource?: ScaleSourceKind | null;
  grossScaleValue?: number | null;
  grossScaleTakeId?: number | null;
  tareScaleSource?: ScaleSourceKind | null;
  tareScaleValue?: number | null;
  tareScaleTakeId?: number | null;
}

export interface CreateSlipRequest {
  customerId?: number;
  /** 個人事業主の伝票で紙の宛名に刷る屋号（null＝本人の名前）。名義の判断は `slipNameChoice` */
  printedTradeName?: string | null;
  /** この伝票に登録番号を刷らない理由（null＝刷る）。必ず送る —— 送らないと旧値が残るのではなく消える（後端は毎回書く） */
  invoiceNumberSuppressed?: 'PERSONAL' | 'CUSTOMER_DENIED' | null;
  /** 開単で操作員が自分で選んだ客の種別（裁定 Q2/Q3）。選んでいなければ送らない —— 後端は控えに使い、档案が空なら写す */
  customerKind?: import('./utils/customerKind').CustomerKind;
  /** 署名なしで強制印刷（大王 2026-10-14）。後端は受付・署名・認人の門を通さず、控えに FORCED_PRINT の印を付ける */
  forcePrint?: boolean;
  /** この伝票を作っている受付（G6）。証件で確かめた人と違う顧客なら後端が 409 で断る */
  counterSessionId?: string;
  counterNameChoiceVersion?: string;
  counterProfileChoiceRev?: string;
  counterAccountSelectionVersion?: string;
  counterVehicleVersion?: string;
  transactionAddress?: string;
  counterPcTabKey?: string;
  customerName: string;
  plateNo: string;
  region: string;
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  operatorName: string;
  remarks: string;
  slipType?: 'PURCHASE' | 'SALE';
  /** 販売の整単税別（2026-10-05）。全行この意味で単価を読む。旧混在の伝票は省略（後端が原値で通す） */
  salePriceTaxMode?: PriceTaxMode;
  /**
   * 販売に適用する消費税率(%)（V25）。**明示値があるときだけ送る**。
   * 常に送ると旧伝票(後端 NULL = 内税で確定済み)が保存し直しただけで外税に化ける。
   * 省略 → 後端が 顧客既定 → 会社既定(10%) で解決する。
   */
  taxRate?: number;
  /** 支払方法（PURCHASE のみ送信。省略 → 後端で CASH） */
  paymentMethod?: 'CASH' | 'MONTHLY' | 'TRANSFER' | 'PAY_LATER';
  /** 後日払いのお支払予定日（yyyy-MM-dd）。後日払いのときだけ送る。省略 → 新規は翌日・更新は据え置き */
  payLaterDueDate?: string;
  /** 更新時の楽観ロック。開いた時点のバージョンを送る（不一致なら後端が 409） */
  version?: number;
  /** 保存の冪等キー（M3/V21）。新規保存の再送で2枚目を作らないためタブ単位で発行 */
  clientRequestKey?: string;
  /** 続き伝票（V124）として作るときの 1 枚目の id。後端が同じ客・同じ種別・作廃でないことを確かめる */
  continuationOfSlipId?: number;
  /** 外場の標签から作るときの来場 id（V182〔仮番〕・裁定 145〔仮番〕）。1 枚目だけ後端が来場と結び、交易履歴で作廃したら来場も終わる */
  fieldWorkId?: string;
  /** 元になったサーバー下書き（V179）。別の PC が伝票にした／取った待ちなら後端が 409 で断る */
  sourceDraftId?: number;
  sourceHolderToken?: string;
  /** 実行パネルが通知を個別制御する保存では、自動通知を重ねて送らない。 */
  skipNotification?: boolean;
  /** 別収費用（ゴミ代など・裁定 138〔仮番〕）。伝票の合計・税・紙には入らない。undefined＝触れない・[]＝全部外す（続き伝票の 2 枚目以降には送らない） */
  offSlipCharges?: OffSlipChargeLine[];
  items: CreateSlipItemRequest[];
  /**
   * 情報未提供の差し引き（扣税・V103）。🔴 送るのは「押したか」だけ。
   * 幾ら引くかは後端が<b>伝票の取引日</b>から決め直す（裁定 65-3）。
   */
  applyTransitionalDeduction?: boolean;
  /** CUSTOMER_* = 客の側（既定で引く）／ SHOP_* = 当店の都合（既定で引かない） */
  notProvidedReason?: string;
  notProvidedNote?: string;
}

// ========== 印刷 ==========

export interface SlipPrintItem {
  lineNo: number;
  productName: string;
  grossWeight: number;
  emptyWeight: number;
  dustRate: number;
  dustDeduction: number;
  weightDeduction: number;
  netWeight: number;
  unitPrice: number;
  amount: number;
}

export interface SlipPrintData {
  slipNo: number;
  transactionDate: string;
  customerName: string;
  plateNo: string;
  region: string;
  operatorName: string;
  remarks: string;
  items: SlipPrintItem[];
  totalNetWeight: number;
  totalAmountBeforeTax: number;
  taxAmount: number;
  totalAmount: number;
}

// ========== お気に入り ==========

export interface FavoriteProduct {
  id: number;
  operatorId: number;
  productId: number;
  useCount: number;
  lastUsed: string | null;
  isFavorited: boolean;
}

// ========== ダッシュボード ==========

export interface TopProduct {
  productName: string;
  totalWeight: number;
  totalAmount: number;
}

export interface Dashboard {
  totalSlipsToday: number;
  totalAmountToday: number;
  topProducts: TopProduct[];
}

// ========== ダッシュボード V2 ==========

export interface DashboardV2 {
  todaySummary: TodaySummaryData;
  weeklyTrend: DailyTrendData[];
  categoryBreakdown: CategoryBreakdownData[];
  topCustomers: TopCustomerData[];
  hourlyActivity: HourlyActivityData[];
  statusSummary: StatusSummaryData;
  cashFlow: CashFlowData;
  topProducts: TopProductV2[];
}

/**
 * Read-only quantities from item units; never reinterpret legacy totalWeight.
 * 単位は kg か 本 のみ（空は kg、品名タイヤは 本。大王 2026-10-09）。unknownUnitRows / unknownUnitAmount は
 * 契約の互換のため残すが、後端は常に 0 を返し、画面は表示しない。
 */
export interface QuantityBreakdown {
  quantities: { unit: string; quantity: number }[];
  unknownUnitRows: number;
  missingDetailSlips: number;
}

/** Line amounts and averages grouped by the recorded unit, without tax reallocation. */
export interface UnitAverage {
  unit: string;
  quantity: number;
  amountWithQuantity: number;
  avgUnitPrice?: number | null;
}

export interface ExcludedAmounts {
  zeroQuantityAmount: number;
  unknownUnitAmount: number;
}

export interface QuantityAnalysis {
  quantityBreakdown?: QuantityBreakdown;
  unitAverages?: UnitAverage[];
  excludedAmounts?: ExcludedAmounts;
}

export interface TodaySummaryData {
  quantityBreakdown?: QuantityBreakdown;
  yesterdayQuantityBreakdown?: QuantityBreakdown | null;
  slipCount: number;
  totalAmount: number;
  totalWeight: number;
  avgAmountPerSlip: number;
  yesterdaySlipCount: number;
  yesterdayTotalAmount: number;
  yesterdayTotalWeight: number;
  /** 売上金額(販売・税込)。バックエンド未対応環境では欠落し得る */
  saleAmount?: number;
  /** 売鉄(販売)の件数。金額だけでは「何枚の売上か」が読めないため別掲 */
  saleCount?: number;
  /** 比較期間の売上金額(同上) */
  yesterdaySaleAmount?: number;
}

export interface DailyTrendData {
  quantityBreakdown?: QuantityBreakdown;
  date: string;
  slipCount: number;
  totalAmount: number;
  totalWeight: number;
}

export interface CategoryBreakdownData {
  quantityBreakdown?: QuantityBreakdown;
  categoryName: string;
  color: string;
  totalAmount: number;
  totalWeight: number;
  itemCount: number;
}

export interface TopCustomerData {
  customerName: string;
  plateNo: string;
  totalAmount: number;
  slipCount: number;
}

export interface HourlyActivityData {
  hour: number;
  slipCount: number;
  totalAmount: number;
}

export interface StatusSummaryData {
  savedCount: number;
  printedCount: number;
  ledgerConfirmedCount: number;
  /** 印刷済み・未記入の買取（後日払いを除く・裁定 250〔仮番〕）。「未処理」＝savedCount＋これ。旧サーバーは返さない */
  unrecordedPurchaseCount?: number | null;
}

export interface CashFlowData {
  totalDeposits: number;
  totalPayments: number;
  totalExpenses: number;
  /** 買掛金の現金支払（P2-17）。balance の控除項 — 明細行に出さないと三行の差と総額が合わない */
  totalPayablePayments?: number;
  balance: number;
}

export interface TopProductV2 {
  quantityBreakdown?: QuantityBreakdown;
  productName: string;
  category: string;
  totalWeight: number;
  totalAmount: number;
  transactionCount: number;
}

// ========== フォーム用 ==========

/** 保存する格の出所（V202）: TRUCK＝大秤から／COPY＝上の皮重と同じ */
export type ScaleSourceKind = 'TRUCK' | 'COPY';
/** 普通でない取り入れ方（大秤データ活用 第 1・2 条〔仮番〕）。安定の取り入れは持たない */
export type ScaleTakeModeKind = 'JUST_LEFT' | 'UNSTABLE';

/**
 * 欄の値の来源（裁定 215〔仮番〕）。印刷・iPad には載せない。保存の時だけ utils/scaleSource が
 * 明細の出所の列（V202・第 3 条〔仮番〕）へ写し、開き直すと同じ印へ戻す
 */
export type ScaleFieldMark =
  | { kind: 'scale'; source: 'small' | 'truck'; seq: number; value: number; /** 読み入れた時刻（epoch ms・画面の札の提示だけ）。履歴から取った値・開き直した伝票は持たない */ at?: number;
      /** scale_takes.id（取り入れの返事・開き直した伝票の保存値）。無いこともある */ takeId?: number;
      /** 取り方（大秤データ活用 第 1・2 条）。普通の取り入れは持たない。開き直した伝票は take_id から引いた値（保存の形には載らない） */ mode?: ScaleTakeModeKind }
  | { kind: 'copy'; value: number; at?: number };
export interface ScaleMarks { gross?: ScaleFieldMark; tare?: ScaleFieldMark }

export interface SlipFormItem {
  /** Saved row identity and recorded unit; copies/new product selections clear both. */
  itemId?: number;
  unit?: string | null;
  /** Local correlation for a save response when rows move or are edited in flight. */
  clientItemKey?: string;
  productId?: number;
  productName: string;
  grossWeight: string;
  emptyWeight: string;
  dustRate: string;
  dustDeduction: string;
  weightDeduction: string;
  /**
   * 商品の固定控除 kg（V129）から自動で入れた重量控除の値。人が打ち直していなければ
   * weightDeduction と同じ文字列のまま —— 商品を選び直したとき、この値のままなら差し替え、
   * 違っていれば（人が打った）残す。保存には送らない（画面だけの印）。
   */
  autoWeightDeduction?: string;
  /** 手入力の 0・空欄も商品選び直しで上書きしない（画面だけの印）。 */
  weightDeductionEdited?: boolean;
  /**
   * 販売伝票で商品から当てた「売りの控除 %」（V177）。空でなく weightDeductionEdited でない間は、
   * 重量が変わるたびに重量控除を計算し直す（手で直したら止まる）。保存には送らない（画面だけの印）。
   */
  saleDeductionRate?: string;
  netWeight: string;
  /**
   * 二回計量の何回目に入れた行か（V179）。画面の「1回目」の札だけに使い、保存・印刷・iPad へは送らない
   * （送る形は toRequestItem・counterDisplayItems が欄を名指しで組む）。無い = 今の回の行
   */
  weighRound?: number;
  /** 「第 N 回」を待ちにした時刻 'yyyy-MM-ddTHH:mm'（行の札に出す・画面だけ） */
  weighRoundAt?: string;
  /**
   * 秤から入れた・上と同じで写した印（裁定 215）。「皮重待ち」の判定と、手で変えた時に読み値を返すためだけ。
   * 値と違えば無効（scaleMarkValid）。保存・印刷・iPad には送らない（送る形は欄を名指しで組む）
   */
  scaleMarks?: ScaleMarks;
  /**
   * 秤の数を手で直したとき、直す前の読み値（大秤データ活用 第 4 条〔仮番〕）。保存前の対比行の「秤の差し引き」だけに使う。
   * 印（scaleMarks）は裁定 215 ⑥ のとおり外して読み値を返す。格を空にしたら消す。保存・印刷・iPad には送らない
   * 'copy' ＝直す前は「上の皮重と同じ」の複写だった（秤の数は上の行を辿る）
   */
  scaleWas?: { gross?: number | 'copy'; tare?: number | 'copy' };
  /** 入力した単価の税区分。旧行・未指定は EXCL。 */
  priceTaxMode?: PriceTaxMode | null;
  /**
   * 区分の切替で販売へ換えたときに入れた単価。今の単価がこの値のままなら、買取へ戻すとき買値へ戻す
   * （違えば人が打った）。保存には送らない（画面だけの印）。
   */
  saleSwitchPrice?: string;
  unitPrice: string;
  amount: string;
  taxMaterialClassification?: TaxMaterialClassification;
  taxMaterialClassificationSource?: TaxMaterialClassificationSource;
  taxMaterialOriginalClassification?: TaxMaterialClassification | null;
  taxMaterialOverrideReason?: string | null;
  taxMaterialOverriddenBy?: string | null;
  taxMaterialOverriddenAt?: string | null;
}

export interface FieldWorkRef {
  workId: string;
  shiftId: string;
  callNumber?: number;
  /** 'PC' = 職員が PC の伝票から「外場へ回す」で作った来場（外場で外されても伝票は PC に残る・赤くしない） */
  origin?: 'PC';
  /** 「外場へ回す」が通った時刻（ms・釦の「外場へ回しました HH:MM」） */
  handedOverAt?: number;
  flashAt?: number;
  /** 外場の値と食い違う手直しがあって上書きしなかった読取の数（最後の更新時点） */
  conflicts?: number;
  /** 操作員が手を入れ、書き戻しで共有の作業へ届いた車牌の欄。届くと食い違いが消えるので、外場の次の直しで上書きしないよう覚える（裁定 176） */
  platePcEdited?: ('number' | 'region' | 'class' | 'kana')[];
  /** 外場がこの来場を削除した（後から 409 で分かった）。タブは普通の PC タブとして残り、入力は消えない */
  discardedAt?: number;
  /** 消した端末・人の名（D 草稿 v5「外場で削除 07:12（DT3-1）」）。後端の extras から。引けなければ null／無い */
  discardedBy?: string | null;
  /** 届いたばかりで、まだ誰もこのタブを開いていない（開いた瞬間に消える。タブ札の「新着」の印） */
  unseen?: boolean;
  /** 外場の端末が入力中の行（租約）。until はこの端末の時計。判断は utils/fieldLiveRows.ts */
  busy?: { lineId: string; readingIds: string[]; until: number; fence: number }[];
  /** 外場の値で今書き換えた欄（行の鍵 field:<readingId> ごと・欄ごとに書き換えた時刻）。光らせるのは各欄の時刻から数秒だけ */
  changedCells?: Record<string, Partial<Record<'productName' | 'grossWeight' | 'emptyWeight' | 'dustRate' | 'weightDeduction', number>>>;
  /** 「外場が入力中」の札を押して、この PC で直すことにした行の鍵と、そのときの租約の世代（fence。世代が変われば効かない） */
  overrides?: { key: string; fence: number }[];
  // ── field-launch/1 の付帯事実（後端の最後に読めた値・旧い下書きには無いので全部 optional） ──
  /** 外場メモ（見るだけ・伝票に刷らない・備考へ写さない） */
  remark?: string | null;
  /** 外場が「内場へ送信」した後（後端 extras の fieldStatus＝complete）。PC から回した来場をもう一度回せる合図（裁定 147） */
  fieldSent?: boolean;
  /** 開いている「外場へ戻す」の時刻。null＝戻していない */
  returnedAt?: number | null;
  /** 戻した後に外場が直し始めた（補録）。もう「戻すを取り消す」はできない（大王 10-22「补录后不能取消」） */
  returnFieldTouched?: boolean;
  /** 外場が直して送り直した時刻（最後の戻しが RESENT で閉じた） */
  resentAt?: number | null;
  /** 外場へ「印刷済み」が伝わった時刻（後端の印刷の記録） */
  printedAt?: number | null;
  /** 外場へ戻してから外場が直した読取の数（再送信の「変更 N か所」） */
  changesSinceReturn?: number;
  /**
   * この PC で利用者が手で入れ直した最初の時刻（外場から届いた値・自動の取り込みでは付かない）。
   * 外場へ戻したまま閉じるとき、これが無ければ一問だけで閉じる（大王問答卡「PC 没手改就只问一次」・裁定 128 の注記）
   */
  pcEditedAt?: number | null;
  /** 印刷済みを伝えられない作業（外場で削除・管理者終了・伝票が無い）。もう試さない */
  printMarkGiveUp?: boolean;
  /**
   * 外場へ戻してから外場が変えた欄（鍵は明細行の clientItemKey）。黄色の地と「外場が変更」の印に使う
   * （D 草稿 v1 ⑤・大王 10-18 Q2）。もう一度戻す・戻すを取り消す・印刷で消える
   */
  returnMarks?: Record<string, FieldReturnMark>;
  /**
   * 「戻すを取り消す」が届かなかった（理由を問わず）時刻。ended＝外場がもう終わっていた。
   * 戻しが閉じた・変わった・取り消せたら消える（D 草稿 v2 b・大王 10-19）
   */
  cancelReturnFailed?: { at: number; ended: boolean } | null;
  /** 戻してある間に署名なしで強制印刷した時刻と操作員（D 草稿 v2 d／e） */
  forcedWhileReturnedAt?: number | null;
  forcedWhileReturnedBy?: string | null;
  /**
   * 戻したまま強制印刷するとき、保存の直前に PC が取り込んでいた外場の位置（V164・T 実測 10-19 A）。
   * mark-printed に添えて送り、外場はこれより後の直しだけを「伝票に入っていない」と数える。null＝まだ何も取り込んでいない
   */
  forcedSeen?: { epoch: number; seq: number } | null;
  /**
   * 同じ車番で今日もう印刷した Web の伝票（黄帯・D 草稿 2uR4VHGvUvLBU6CFikhTyU・大王 10-20）。届いたときに 1 回だけ読む。
   * plateNo＝読んだときの車番（タブの車番が変わったら読み直す）。判断は utils/fieldSamePlate.ts
   */
  samePlate?: { plateNo: string; slips: SamePlateSlip[] };
  /**
   * 外場から来た車牌が系統に既に在るかを読んだ結果（「外場新建」橙標・大王 11-08 卡答・D 稿 QRctRcYn）。
   * 読んだ車牌（車番＋地名・分類番号・かな）ごと。今の車牌と違えば出さない（操作員が直した・✕ で消した）。判断は utils/fieldNewPlate.ts
   */
  newPlate?: { number: string; region: string; class: string; kana: string; isNew: boolean };
}

/** 同じ車番の今日の印刷済み伝票 1 枚（GET /slips/printed-today） */
export interface SamePlateSlip {
  slipId: number;
  slipNo: number;
  /** 初回印刷の時刻 HH:mm（後端が JST で整形） */
  printedTime: string;
  productName?: string | null;
  itemCount: number;
  netWeight?: number | null;
  totalAmount?: number | null;
  slipType?: string | null;
}

/** 外場へ戻してからの 1 行の変化。cells＝外場が変えた欄／row＝外場が足した・消した行 */
export type FieldReturnCell = 'product' | 'gross' | 'tare' | 'dust' | 'deduction';
export type FieldReturnMark = { cells?: FieldReturnCell[]; row?: 'added' | 'removed' };

export function emptySlipFormItem(): SlipFormItem {
  return {
    productName: '',
    grossWeight: '',
    emptyWeight: '',
    dustRate: '',
    dustDeduction: '',
    weightDeduction: '',
    netWeight: '',
    unitPrice: '',
    priceTaxMode: 'EXCL',
    amount: '',
  };
}

// ========== 多標簽系統 ==========

export type AutoSaveStatus = 'idle' | 'saving' | 'saved' | 'error';
export type SaleRecordState = 'unconfirmed' | 'confirmed';

/**
 * 続き伝票（BOARD #34）の 2 枚目以降の 1 枚。1 枚目はタブの {@code savedSlipId} 側が持つ。
 * 金額は後端が確定した値（束の合計はこれを足すだけで、画面で計算し直さない）。
 */
/** 表示専用の保存応答控え。計算や保存要求には使わない。 */
export interface CounterPrintPage {
  slipId: number;
  version?: number | null;
  itemCount: number;
  totalAmount: number;
  taxAmount: number;
  totalNetWeight?: number;
  taxRate?: number | null;
  deductionAmount?: number | null;
  transitionalRate?: number | null;
}

export interface ContinuationSlipRef {
  counterPrintPage?: CounterPrintPage;
  /** 何枚目か（2 始まり） */
  seq: number;
  slipId: number;
  slipNo: number;
  version?: number;
  /** 後端の状態。SAVED 以外（印刷済み等）は行が減っても自動で作廃しない */
  status: string;
  /** この 1 枚が持つ明細 id（別の 1 枚の明細 id を送らないため） */
  itemIds: number[];
  totalAmount: number;
  taxAmount: number;
  deductionAmount: number;
}

export interface SlipTabState {
  /** 伝票 1 枚ごとの印。秤の取り入れの記録を伝票へ結ぶのに使う。標签 ID と違いリセットで変わる（裁定 229〔仮番〕）。古い標签には無い */
  scaleRef?: string;
  /** 本伝票だけの取引表示。顧客住所や本人資料とは別の保存スナップショット。 */
  transactionAddress?: string;
  transactionProfileChoice?: import('./utils/counterTransactionProfile').TransactionProfileChoice;
  /** 同じ保存版の PDF 表示元データ。旧下書きには無い（互換を保持）。 */
  counterPrintPages?: CounterPrintPage[];
  /** 続き伝票の全頁保存が終わるまでは控えも確認も確定させない。 */
  counterGroupSave?: { complete: boolean; fingerprint: string };
  id: string;
  /**
   * 伝票を消した（「新規」・リセット）時刻。SlipForm はこれが変わったら、前の客の受付（受け取ったが結び付いていない）を
   * タブから放す —— 次の客の伝票へ結ばない（0 の決定 2026-09-27・A の査読 #416）。`counterTabReset.ts`
   */
  counterResetAt?: number;
  /** このタブの受付を読み直す合図（SlipForm の復元）。伝票から外れて一覧に戻った受付を、再読込した PC にも持たせる */
  counterRestoreAt?: number;
  /** この合図は署名を捨てる（拆単の元へ戻す）: 受け取り前の受付も残さない。`counterAfterSplitReturn` */
  counterResetForce?: boolean;
  /** 拆単 B2: このタブの人が iPad で署名を終えた受付（次の人へ渡す判断・再読込でも残す） */
  splitSignedSession?: string;
  /** 拆単 B2: 次の人へ渡し終えた受付（同じ受付で二度渡さない） */
  splitHandedSession?: string;
  /** 拆単 B2: 前の人のタブから「このタブの受付を始めて」の合図 */
  splitHandoffAt?: number;
  /** 拆単 B2: 証明書が同じだったので枚を併せた（裁定 194）。denied＝客が「別の方」と言った（もう自動で併せない） */
  splitSame?: { at: number; payAligned: boolean; denied?: boolean };
  /**
   * 開単で操作員が手で選んだ「個人／法人／その他」（大王 2026-10-14）。選んだ時の顧客と reset を一緒に持ち、
   * どちらかが変われば<b>無効</b>（＝別の客に前の客の選択を持ち越さない）。判定は `utils/counterCustomerKind.ts`。
   */
  customerKindChoice?: { kind: import('./utils/customerKind').CustomerKind; customerId: number | null; resetAt?: number };
  /** 証明書で認めない人・客なしを開単の喇叭で「今回だけ」黙らせた（大王 2026-11-08）。形と無効の条件は customerKindChoice と同じ。判定は `utils/counterVoiceFamiliarPc.ts` */
  voiceOnce?: import('./utils/counterVoiceFamiliarPc').VoiceOnceChoice;
  /** PCの本次氏名訂正。受付・顧客・車号・resetが変われば無効、明示顧客選択で消す。 */
  counterNameCorrection?: { sessionId: string; customerId: number; plateNo: string; resetAt: number };
  /** 開単の「✎ 修正」で直した本次の取引住所（裁定 148）。形と無効になる条件は counterNameCorrection と同じ */
  counterAddressCorrection?: { sessionId: string; customerId: number; plateNo: string; resetAt: number };
  /** Last server row identities, used to avoid reviving deleted IDs through input-history undo. */
  savedItemIds?: number[];
  /** 続き伝票（BOARD #34）: 2 枚目以降。無い・空 = 1 枚だけの伝票 */
  continuationSlips?: ContinuationSlipRef[];
  /** 続き伝票を作廃した回数。作り直す n 枚目の冪等キーに混ぜる（作廃した伝票へ引き当てない） */
  continuationVoidCount?: number;
  /**
   * 称重後の拆単（「✂ 伝票を分ける」・大王 2026-10-26・D 草稿 EP2A9）。在る間は {@code items} が各枚の行を枚の順に並べた派生物で、
   * 続き伝票の切り方は分け方から取る。「分けるのをやめる」で {@code base} へ戻す。計算は `utils/slipSplit.ts`
   */
  split?: import('./utils/slipSplit').TabSplit;
  /**
   * 分け台で「別の方／会社」として切り出したタブ（拆単 PR-B1・正本 第三節 5 条）。元のタブ id と何枚目だったか。
   * 顧客は空で始まり、その方の証件・署名・印紙はこのタブだけで扱う（元の取引と合算しない）
   */
  splitOrigin?: { tabId: string; part: number; party: 'OTHER_PERSONAL' | 'OTHER_CORPORATE'; gen?: string };
  /** 元のタブ側の世代。切り離した枚の {@code splitOrigin.gen} と同じ間だけまとまりになる（消す・新規で無くなる） */
  splitGen?: string;
  plateNo: string;
  customerName: string;
  customerNameKana?: string;
  customerId?: number;
  /**
   * PC の操作員が候補から<b>明示的に選んだ</b>顧客（大王 2026-10-07・Q-20261007-06「PC 操作員の明示選択が優先」）。
   * タブの `customerId` と一致している間だけ有効 —— iPad の客が別の法人を選んでも、これが有効なら PC の選択を上書きしない
   * （判断は `operatorPickOverridesParty`）。
   */
  operatorPickedCustomerId?: number;
  region: string;
  operatorName: string;
  remarks: string;
  /** 支払方法（PURCHASE 伝票のみ意味を持つ。既定 CASH） */
  paymentMethod: 'CASH' | 'MONTHLY' | 'TRANSFER' | 'PAY_LATER';
  /** 後日払いのお支払予定日（yyyy-MM-dd）。未指定 = 伝票の日の翌日（後端と同じ既定） */
  payLaterDueDate?: string;
  /** 伝票種別（編集で SALE 伝票を開いた場合に選択 UI を隠すため） */
  slipType?: 'PURCHASE' | 'SALE';
  /**
   * 販売伝票が売鉄記録へ計上済みかを表す画面用スナップショット。
   * undefined は更新前のローカルタブ等で「不明」。不明を未計上と決めつけない。
   */
  saleRecordState?: SaleRecordState;
  /**
   * この標签の「処理が終わっていない確認」（Q-20261008-10）。印刷結果／出納帳記入／売鉄記録の確認ダイアログが開いている、
   * または「あとで」で閉じたまま。標签の小標・「待办 N」・標签を閉じるときの注意が読む。<b>入力ではない</b>（SlipForm が導出して書く）。
   */
  pendingConfirm?: 'print' | 'ledger' | 'sale';
  /** 標签の小標が押された合図（時刻）。SlipForm が見て「あとで」にした確認を開き直す。入力ではない */
  confirmReopenAt?: number;
  /**
   * 販売(SALE)の外税率(%)。10 = 10%（0.10 のような小数比ではない）。
   * undefined = 会社既定(10%)。仕入(PURCHASE)では使わない（内税10%固定）。
   * V25 以前の SALE 伝票を開いた場合も undefined になる — その伝票は内税で
   * 確定済みなので、既定値で補完して再計算してはならない。
   */
  taxRate?: number;
  /** 新しい行へ適用する販売単価の入力区分（混録時は行側が正本）。 */
  salePriceTaxMode?: PriceTaxMode;
  /** V25以前の保存済販売だけ。新規伝票の税率省略とは区別する。 */
  legacySaleInternalTax?: boolean;
  /** 別収費用（ゴミ代など・裁定 138〔仮番〕）。伝票の合計・税・紙には入らない。未読込（undefined）なら保存で送らない（消さない） */
  offSlipCharges?: OffSlipChargeLine[];
  items: SlipFormItem[];
  totalAmount: number;
  taxAmount: number;
  isDirty: boolean;
  hasError: boolean;
  errorMessage: string;
  showProductSelector: number | null;
  saving: boolean;
  savedSlipId: number | null;
  savedSlipNo: number | null;
  /** 楽観ロック: 開いた/保存した時点の伝票バージョン（新規は null） */
  savedSlipVersion: number | null;
  /**
   * このタブを開いた画面へ戻る道（取引履歴から「編集」で来たときだけ入る）。
   *
   * <p>🔴 <b>これが無いと、履歴から編集した人は帰り道を失う。</b> 保存しても画面は
   * 開単のまま、一覧は元のページを表示したまま動かない。利用者は側面の導航か
   * ブラウザの戻るで自力で帰り、一覧は<b>古いままの行</b>を見せる。</p>
   *
   * <p>⚠️ 旧い下書きには無い項目なので optional。増えるだけの変更なので
   * `DRAFT_EPOCH` は上げない（既存の下書きはそのまま読める）。</p>
   */
  returnTo?: string | null;
  /** サーバー下書き(V18)の ID。確定して伝票になるまではこちらに保存される */
  serverDraftId: number | null;
  /** サーバー下書きの版数（他端末との衝突検知用） */
  serverDraftVersion: number | null;
  /**
   * 二回計量の合算（V179・大王 2026-10-24）。待ちにした回（サーバーの pending_round と同じ）。無い = 1 回目。
   * 画面の回数は行の印から数え直す（utils/secondWeigh の currentVisit・大王 2026-12-05「按客人真来的次数」）
   */
  weighRound?: number;
  /** 待ちの客が戻って続けて入れ始めた時刻 'yyyy-MM-ddTHH:mm'（標签の「▶ 第 N 回 来店 HH:MM」・画面だけ） */
  visitAt?: string;
  /**
   * 終わった来店の回数（待ちにした時に「待ちの回 − 1」を記録・payloadJson で持ち回る・画面だけ）。
   * 行を消しても減らない。無い = 12-05 以前の下書きか 1 回目（行の印から数える）
   */
  visitsDone?: number;
  /** 「⏸ 第 N 回待ち」でサーバーに置いた印（タブの黄色い札・状態の帯）。続けて入れたタブには無い */
  pendingWait?: { round: number; at: string };
  /** このタブの印（V179 holder_token）。サーバーの待ちを持っているのがこのタブかを見分ける */
  holderToken?: string;
  /**
   * 待ちの伝票を別の PC が続けて入れた（409 SLIP_DRAFT_MOVED）。このタブは読み取り専用。
   * {@code gone} は行そのものが無い（削除された）／{@code finalized} は伝票になった（誰が・いつ・何番・409 SLIP_DRAFT_FINALIZED）
   * —— 1 回目を二度刷らせない
   */
  draftMoved?: DraftMovedMark;
  /**
   * {@code serverDraftId} の行が自動の控え（AUTO）か。false／無い＝人の保存（MANUAL・待ち）—— その行は控えで上書きしない
   * （総司令 10-24 ③）。控えは {@code autoDraftId} の別の行へ取る
   */
  serverDraftAuto?: boolean;
  /** 人の保存（serverDraftId）とは別に取る、このタブの自動の控えの行（V179 auto_of_draft_id） */
  autoDraftId?: number | null;
  autoDraftVersion?: number | null;
  /** 保存の冪等キー（M3）。初回保存で発行し成功まで保持、成功で破棄。旧下書きには無い */
  clientRequestKey?: string | null;
  autoSaveStatus: AutoSaveStatus;
  lastSavedAt: number | null;
  showPrint: boolean;
  createdAt: number;
  slipStatus: SlipStatus;
  // Pending plate details — editable before customer selection
  pendingPlateRegion: string;
  pendingPlateClass: string;
  pendingPlateKana: string;
  /** Manual edits for this visit's vehicle, including explicit clearing; selection must not backfill them. */
  visitPlateDetailEdits?: { region?: boolean; class?: boolean; kana?: boolean; by?: number };
  /** 候補で押した履歴の車（档案の車を除く）。車牌詳細の「完了」を档案へ書かない印（裁定 204）。判定は plateDetailsGoToMaster */
  chosenHistoryCar?: { customerId: number; plateNo: string; region?: string; plateClass?: string; kana?: string };
  /**
   * 客を掛けたまま車号を手で直す前の車（大王 2026-11-06 問答卡 A「客户留着，只改本单」）。
   * 元の番号へ戻したら詳細も戻し、印を消す。判定は currentVisitVehicle.ts。
   */
  /** 客が掛かったまま車号欄を打ち替えた、その客の id。ここから候補で別の客へ移るときだけ、前の客の支払方法を持ち込まない（大王 2026-11-06 問答卡 A） */
  plateEditedUnderCustomerId?: number;
  manualPlateEdit?: {
    customerId: number;
    plateNo: string;
    region: string;
    plateClass: string;
    kana: string;
    visitPlateDetailEdits?: SlipTabState['visitPlateDetailEdits'];
    vehicleFromMaster?: SlipTabState['vehicleFromMaster'];
  };
  /** Q-29: 名前で選んだ客の档案に車号が無く、最近の伝票に車号が複数あるとき、人が選ぶ候補（1 つなら自動で入れる） */
  plateNoChoices?: string[];
  /** 法人の主档から自動で入れた車牌の欄（画面が淡く「取自客户档案」と出す）。操作員が直したら外す */
  vehicleFromMaster?: { region?: boolean; class?: boolean; kana?: boolean };
  // Track execution counts (for badge indicators)
  actionsDone?: { print?: number; email?: number; line?: number; slack?: number; ledger?: number };
  /**
   * 選択した顧客の「売り先」フラグの快照（`selectCustomer` が書き、顧客解除で消す）。
   * undefined = 判定材料なし（既存伝票の編集・コピー・旧下書き）→ 取引区分の誤選択チェックはスキップする。
   * utils/slipTypeGuard.ts が読む。
   */
  customerIsSalesPartner?: boolean;
  /** 選んだ客に販売伝票の実績がある（customers の hasSales 快照）。扣税の門は読まず、区分の誤選択チェックだけが読む */
  customerHasSales?: boolean;
  /** 操作員がこの来店で付款方式を手で押した（押したら客を選び直しても既定値で上書きしない・Q-20261008-18） */
  paymentMethodPicked?: boolean;
  /** 裁定 96: 証件の方へ替えた名義の控え（付款の戻し先・浮き条の文）。受付が終わる／次の客で消える */
  accountSwapMemo?: import('./utils/counterAccountSwap').AccountSwapMemo;
  /** 「この会社の支払は月結／現金」をまだ聞いていない客を選んだ（判断するまで画面に一度だけ出す。判断したら消す・Q-20261008-18 修訂） */
  paymentDefaultAsk?: { customerId: number; expected: string | null };
  /** 新規顧客の登録番号（インボイス）。顧客作成時に customers.invoice_registration へ渡す。伝票本体には載せない */
  pendingInvoiceRegistration?: string;
  pendingInvoiceRegistrationStatus?: InvoiceRegistrationVerificationStatus;
  pendingInvoiceRegistrationVerificationSource?: InvoiceRegistrationVerificationSource;
  /**
   * 選択中の顧客の住所の控え（申告セット）。差し引きの門が読む。
   * undefined = 未取得 / null・空 = 住所が無い（＝「揃っていない」側）。
   *
   * <p>⚠️ <b>証件から読んだ住所ではない</b>。あちらは `customer_id_documents` に住んでおり、
   * 顧客主档へは入れない規律（入れると税理士 CSV から漏れ出す）。</p>
   */
  customerAddress?: string | null;
  /**
   * 伝票の取引日（YYYY-MM-DD・JST）。経過措置の割合は<b>この日</b>で引く（裁定 65-3）。
   * 新規伝票では undefined ＝ 今日（後端が今日を入れる）。
   */
  transactionDate?: string;
  /** 情報未提供の差し引き（扣税・V103）。操作員が押したか。🔴 押すまで 1 円も動かない */
  applyTransitionalDeduction?: boolean;
  /** 未提供の理由。CUSTOMER_* = 客の側（既定で引く）／ SHOP_* = 当店の都合（既定で引かない） */
  notProvidedReason?: string | null;
  notProvidedNote?: string | null;
  /** 差し引く前の税込合計。画面はこれを取消線つきで併記する（操作員が客へ 2 つの数を言う） */
  totalBeforeDeduction?: number;
  /** 差し引いた額（円）。0 = 引いていない */
  deductionAmount?: number;
  /** 経過措置の控除割合（%）。引いたときだけ入る */
  deductionRate?: number | null;
  /** PROVIDED / NOT_PROVIDED / NOT_APPLICABLE / EXCEL */
  infoProvisionStatus?: string | null;
  /**
   * 決定を固めた時刻（初回印刷）。非 null = <b>もう動かせない</b>（裁定 61-2）。
   * 🔴 printedAt では代用できない —— あちらは印刷取消で null に戻る。
   */
  deductionLockedAt?: string | null;
  /** 選択中の顧客が持っている登録番号の控え。undefined = 未取得 */
  customerInvoiceRegistration?: string;
  customerInvoiceRegistrationStatus?: InvoiceRegistrationVerificationStatus;
  customerInvoiceRegistrationVerifiedAt?: string | null;
  customerInvoiceRegistrationVerificationSource?: InvoiceRegistrationVerificationSource | null;
  /** 選択中の顧客の屋号と、档案に明示された区分（名義の開関・V192〔仮番〕）。undefined = 未取得 */
  customerTradeName?: string | null;
  customerStoredKind?: string | null;
  /** 上の屋号・区分を取ってきた客。今の客と違えば屋号・区分は無いものとして扱う（客の替え直後に前の客の屋号を刷らない） */
  customerSlipNameFor?: number | null;
  /** この伝票の名義（屋号／個人）と、それを選んだときの客。客が違えば既定（屋号）へ戻る */
  slipNameMode?: 'TRADE' | 'PERSONAL';
  slipNameModeFor?: number;
  /** 読み込んだ伝票の「刷らない理由」（客が番号違いと言った印を保存し直しで落とさない） */
  loadedInvoiceNumberSuppressed?: string | null;
  /**
   * 仮一時記録（一時計量票）から続けている開単。無ければ通常の開単。
   * 参考表示「仮条の単価」と、保存できた後の関連づけ（{@code POST /temp-slips/{id}/link}）に使う。
   * 下書き（ローカル・サーバ）にもそのまま入る（項目が増えるだけなので旧下書きと互換）。
   */
  tempSlip?: TempSlipRef;
  /**
   * 外場（FIELD）の来場から自動で開いたタブ。同じ workId は 1 枚しか開かず、外場の再送は同じタブを更新する
   * （品目・重量だけ。単価・金額・税は載せない）。`flashAt` は最後に外場から更新した時刻（札の「更新」表示用）。
   */
  fieldWork?: FieldWorkRef;
}

/** 仮一時記録への参照（タブが持つのは表示と関連づけに要る最小限だけ。冻結内容の本体は後端にある） */
export interface TempSlipRef {
  id: number;
  /** 「仮No. 0042」 */
  label: string;
  /** "2026-10-05T14:32:00" */
  issuedAt: string;
  /** 「仮条の単価（参考）」。price が null = 仮条でも単価が空（0 は 0） */
  prices: Array<{ name: string; price: number | null }>;
}

// ========== 備考常用項 ==========

export interface CommonRemark {
  id: number;
  text: string;
  useCount: number;
  lastUsed: string | null;
  createdAt: string;
}

// ========== 会社設定 ==========

export interface CompanySettings {
  id?: number;
  companyName: string;
  logoImage: string | null;
  sloganText: string;
  postalCode: string;
  address: string;
  phone: string;
  fax: string;
  businessHours: string;
  stampImage: string | null;
  registrationNumber: string;
  /** 古物商許可番号（V120）。本人確認書の見出しに刷る。null = まだ入れていない */
  antiqueDealerLicenseNo?: string | null;
  /** 金属くず買受業の届出番号（V120）。本人確認書の見出しに刷る */
  metalScrapNotificationNo?: string | null;
  footerNote1: string;
  footerNote2: string;
  invoiceTitle: string;
  weightTicketTitle: string;
  copy1Label: string;
  copy2Label: string;
  showFrequentCategory?: boolean;
  /** YYYY-MM-DD。Web 日常主システムの運用開始日。Excel は以後も緊急時経路として書込み可。 */
  webPrimarySince?: string | null;
  /** 受付 iPad の口コミのお願いのリンク（V211・裁定 280〔仮番〕）。空＝出さない。送らなければ後端は今の値を温存する */
  googleReviewUrl?: string | null;
  updatedAt?: string;
}

export interface SlipCopyData {
  customerName: string;
  plateNo: string;
  region: string;
  customerId?: number;
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  /**
   * コピー（mode='copy'）で今日の主档を採ったとき、控えと違っていた項目の「当時の値」。
   * 画面はこれで「顧客情報が変わっています：車号 1234 → 5678 で作成」と 1 度だけ言う。
   * 変わっていなければ undefined。
   */
  changedFromSnapshot?: { customerName?: string; plateNo?: string };
}

export interface DraftData {
  tabs: SlipTabState[];
  /** User-controlled visual order; older local drafts fall back to their tabs array. */
  tabOrder?: string[];
  activeTabId: string;
  savedAt: number;
  /**
   * 下書きの世代（`draftStorage.ts` の `DRAFT_EPOCH`）。伝票 id を振り直したら +1 され、
   * 世代が合わない下書きは読み込み時に捨てられる。省略 = 導入前の古い下書き（同じく捨てる）。
   */
  epoch?: number;
}

// ========== 顧客詳細・統計 ==========

export interface CustomerDetail {
  id: number;
  /** 適格請求書発行事業者登録番号（T + 13桁）。支払明細書に相手の番号として印字する */
  invoiceRegistration?: string;
  invoiceRegistrationStatus?: InvoiceRegistrationVerificationStatus;
  invoiceRegistrationVerifiedAt?: string | null;
  invoiceRegistrationVerificationSource?: InvoiceRegistrationVerificationSource | null;
  /** 登録番号を最後に登録・変更した時刻と人（V192〔仮番〕・読むだけ） */
  invoiceRegistrationEnteredAt?: string | null;
  invoiceRegistrationEnteredBy?: string | null;
  /** 屋号（個人事業主だけ・伝票の宛名の既定）。更新で送らなければ触らない・空文字は外す */
  tradeName?: string | null;
  region: string;
  plateNo: string;
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  name: string;
  nameKana?: string;
  features: string;
  /** 本人確認書類のコピー有無（読み取り専用。Customer と同じ契約） */
  idDocumentCopied?: boolean;
  idDocumentCopiedAt?: string | null;
  /** 顧客区分（V77）。NULL = 未指定 → 画面が推定を出す */
  customerKind?: string | null;
  /** 住所・生年月日・免許証番号（`profileFieldsUpdate: true` でだけ書ける） */
  address?: string | null;
  birthDate?: string | null;
  idDocumentNo?: string | null;
  /** 郵便番号（V111・便6）。`profileFieldsUpdate` の 5 項目のひとつ */
  postalCode?: string | null;
  /** 電話（V111・便6）。顧客主档の番号（担当者の番号とは別） */
  phone?: string | null;
  createdAt: string | null;
  lastTransactionAt: string | null;
  tags: string[] | null;
  photo?: string;
  totalTransactions: number;
  /** V79: totalTransactions のうち履歴退避分。月別・品目集計は public のみ。 */
  archivedTransactions?: number;
  totalAmount: number;
  totalWeight: number;
  /** Recorded public/archive details only; totalWeight is an unclassified legacy scalar. */
  quantityBreakdown?: QuantityBreakdown;
  archivedQuantityCoverage?: ArchivedQuantityCoverage;
  firstTransactionDate: string | null;
  lastTransactionDate: string | null;
  topProducts: ProductStatItem[];
  monthlyTrend: MonthlyStatItem[];
  productComposition: ProductStatItem[];
}

export interface CustomerContact {
  id: number;
  customerId: number;
  name: string;
  phone?: string | null;
  /** 担当者のフリガナ（便5・V108）。null = 未申告 */
  furigana?: string | null;
  /** 担当者の生年月日（便5・V108）。<b>任意</b>（裁定 Q6）。null = 聞いていない */
  birthDate?: string | null;
  primary: boolean;
  ocrDocumentId?: number | null;
  /** 同一会社・担当者に保存された証件写し。旧 API は未返却。 */
  hasIdDocument?: boolean;
  /** この運転手の存档の表面の写しの氏名と登録名との関係（一覧だけ・大王 2026-10-13） */
  idDocumentName?: string | null;
  idNameRelation?: 'SAME' | 'NOTATION' | 'EXPANDS' | 'DIFFERENT' | 'BIRTH_MISMATCH' | null;
  /** Historical material for this exact company/contact, never current visitor verification or reuse permission. */
  counterEvidence?: {
    hasFrontImage?: boolean | null;
    hasBackImage?: boolean | null;
    frontOcrStatus?: string | null;
    frontOcrJsonPresent?: boolean | null;
    frontIsTest?: boolean | null;
    phonePresent?: boolean | null;
    frontMaterialLive?: boolean | null;
    frontMaterialTest?: boolean | null;
  } | null;
  confirmedByName?: string | null;
  confirmedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  /** ドライバーの窓（V12・V189〔仮番〕）の材料。一覧だけ・旧い後端は未返却 */
  manage?: CustomerContactManage | null;
}

export interface CustomerContactManage {
  /** 「もう来ない」で収起した時刻。null＝名簿に出す */
  hiddenAt?: string | null;
  hiddenByName?: string | null;
  /** 作廃を除いた伝票の枚数（visitor_contact_id） */
  slipCount?: number;
  /** 最後に来場した日 YYYY-MM-DD */
  lastVisitDate?: string | null;
  /** 証件の写し（テストを除く・合併で寄せた分を含む） */
  idDocumentCount?: number;
  /** 伝票・写し・署名の痕跡が何も無い＝削除してよい */
  deletable?: boolean;
  /** 同じ人かもしれない同社の id（後端の照合） */
  duplicateOf?: number[];
  duplicateReason?: 'DOC_NO' | 'NAME' | null;
}

/**
 * 受付の申告を主档の空欄へ埋めた結果（便6）。
 *
 * <p>`kept` が在るのは、<b>黙って捨てない</b>ため —— 客が言った番号と登録済みが
 * 違うのは異常ではないが、操作員が知らないまま終わってよい話でもない。</p>
 */
export interface CustomerDeclaredFillResult {
  customer: Customer;
  /** 空だったので埋めた項目（'address' | 'phone'） */
  filled: string[];
  /** 既に値が有ったので触らなかった項目 */
  kept: string[];
}

export interface CustomerContactUpsertRequest {
  name: string;
  phone?: string;
  /** 便5。渡さなければ後端で null（＝未申告）になる */
  furigana?: string;
  /** 便5。`YYYY-MM-DD`。渡さなければ「聞いていない」 */
  birthDate?: string;
  primary: boolean;
}

export interface ProductStatItem {
  productName: string | null;
  txCount: number;
  totalWeight: number;
  totalAmount: number;
  quantityBreakdown?: QuantityBreakdown;
  taxBasisGroups?: CustomerTaxBasisGroup[];
}

export interface ArchivedQuantityCoverage {
  baselineTransactions: number;
  matchedTransactions: number;
  /** Original archive scalar; never add to the classified quantity breakdown. */
  legacyTotalQuantity: number;
  /** Header coverage only: details can still have unknown units. */
  complete: boolean;
}

export interface CustomerTaxBasisGroup {
  taxBasis: 'EXCLUSIVE' | 'INCLUSIVE';
  unitAverages: UnitAverage[];
  excludedAmounts: ExcludedAmounts;
}

export interface MonthlyStatItem {
  month: string;
  txCount: number;
  totalAmount: number;
  totalWeight: number;
  quantityBreakdown?: QuantityBreakdown;
}

// ========== 通用分页 ==========

export interface PageResult<T> {
  total: number;
  page: number;
  size: number;
  totalPages: number;
  list: T[];
  /** 顧客の高級検索で statusCounts=true のときだけ（資料の状態 4 項 × 各選択肢の人数） */
  statusCounts?: DataStatusCounts;
  /** 顧客の一覧・検索だけ: 隠した（休眠）顧客の人数（「隠した N 人」の入口） */
  hiddenCount?: number;
}

export interface CustomerTransactionsResponse {
  total: number;
  page: number;
  size: number;
  list: CustomerTransactionItem[];
}

export interface CustomerTransactionItem {
  id: number;
  slipNo: number;
  transactionDate: string;
  customerName: string;
  plateNo: string;
  operatorName: string;
  totalAmount: number;
  totalNetWeight: number;
  quantityBreakdown?: QuantityBreakdown;
  remarks: string;
}

// ========== 現金管理・出納帳 ==========

export interface CashDeposit {
  id: number;
  depositDate: string;
  depositTime: string;
  amount: number;
  /** OPENING/ADDITIONAL は仕入用の現金補充。EXPENSE_FUND だけが税理士の経費一覧の借方に載る（V23） */
  depositType: 'OPENING' | 'ADDITIONAL' | 'EXPENSE_FUND';
  operatorName: string;
  notes: string;
  /** 金種内訳（V23・枚数）。帯封のまま入れた分を後から追うため。旧データは欠落 */
  yen10000?: number | null;
  yen5000?: number | null;
  yen2000?: number | null;
  yen1000?: number | null;
  yen500?: number | null;
  yen100?: number | null;
  yen50?: number | null;
  yen10?: number | null;
  yen5?: number | null;
  yen1?: number | null;
}

export interface CashLedgerEntry {
  id: number;
  entryDate: string;
  slipId: number;
  slipNo: number;
  customerName: string;
  plateNo: string;
  amount: number;
  operatorName: string;
  confirmedAt: string;
  /**
   * 記帳時点の支払方法スナップショット（V7）。後端は前から返していたが、
   * この型が受け取りを捨てていたため画面に出せなかった。
   * V7 以前の行は NULL — 正規化は必ず normalizeLedgerPaymentMethod を通すこと
   * （後端の日次締めが COALESCE(payment_method,'CASH') で集計しているため）。
   */
  paymentMethod?: 'CASH' | 'MONTHLY' | 'TRANSFER' | null;
  /**
   * 摘要 = その伝票の品目名を「、」で結合したもの（後端が後置充填）。
   *
   * <p>大王の実物の出納帳は摘要で「誰から何を買ったか」が一行で読める。
   * これが無いと、何を買ったか見るのに行ごとにモーダルを開くことになり、
   * 1日50〜90回になる。顧客名は customerName に別で持っているので、
   * ここには品目だけが入る（画面側で並べる）。</p>
   */
  itemSummary?: string | null;
  /**
   * その取引日の何件目か。取引履歴の「当日 N 件目」と同一の SQL 由来（後端が後置充填）。
   * 記帳順ではなく開単順なので、同じ伝票を両画面で見比べても番号が一致する。
   */
  daySeq?: number | null;
  /** その顧客の通算何回目の取引か（1 = 初回 = 新規顧客）。取引履歴の「新規」と同一根拠 */
  customerSeq?: number | null;
  /** 緑の「初回」を出すか（後端 first_visit・utils/customerFirstVisit.ts が唯一の読み口） */
  customerFirstVisit?: boolean | null;
  /**
   * その伝票の買掛金の状態（後端が後置充填）。買掛金そのものが無ければ null。
   *
   * <p>大王「万一払い終わっていない月結・振込があれば、業務上それが分かるように」。
   * 帳簿では現金も月結も振込も同じ顔で並ぶが、現金は渡した瞬間に完了、
   * 後二者は<b>後日払う約束</b>なので、そこを見分けられるようにする。</p>
   *
   * <p>⚠️ <b>null と 'PAID' は意味が違う</b>。null は「そもそも債務が立っていない」
   * （＝現金取引、または顧客未登録で計上できなかった）、'PAID' は「立った債務を
   * 払い終えた」。月結なのに null の行は幽霊債権の signal なので潰さないこと。</p>
   */
  payableStatus?: 'UNPAID' | 'PARTIAL' | 'PAID' | 'CANCELLED' | null;
  /** 買掛金の残額（amount − paidAmount）。買掛金が無ければ null */
  payableRemaining?: number | null;
  /**
   * 相手の登録番号（T+13 桁）。大王 09-27「法人客户一定要带上登録番号」。
   * 出どころは後端が決める（その伝票を最後に刷った控え → 無ければ顧客マスタ）。番号の無い客は欠落 or null
   */
  invoiceRegistration?: string | null;
  /**
   * 情報未提供の差し引き（扣税・V103）。🔴 <b>貸方金額は既に引いた後</b>で、
   * そのまま現金箱と突き合う（裁定 49-3）。ここに来るのは小札の材料だけ。
   */
  infoProvisionStatus?: string | null;
  transitionalRate?: number | null;
  deductionAmount?: number | null;
  /** 後日払いの伝票をこの日に支払った行なら true（帳簿の支払方法は CASH） */
  payLater?: boolean | null;
}

/** 出納帳・品目別集計1行（`GET /cash/ledger/product-summary`）。unit が 'kg' 以外なら avgUnitPrice は必ず null */
export interface LedgerProductSummaryRow extends QuantityAnalysis {
  productName: string;
  unit: string;
  count: number;
  totalWeight: number;
  totalAmount: number;
  avgUnitPrice: number | null;
  slipIds: number[];
}

/** 出納帳・日別合計1行（`GET /cash/ledger/daily-totals`）。refill(補充)は含まない — deposits API と合成する */
export interface LedgerDailyTotalRow {
  date: string;
  count: number;
  cashOut: number;
  nonCashOut: number;
}

/** 出納帳に居てはいけない行の理由（後端 `CashManagementService.MISFILED_*` と 1 対 1） */
export type LedgerMisfiledReason = 'SALE_IN_LEDGER' | 'SALES_PARTNER_AS_PURCHASE';

/**
 * 出納帳に居てはいけない/居るのが怪しい 1 行（`GET /cash/ledger/misfiled`、2026-08-22）。
 *
 * 一覧（`CashLedgerEntry`）は仕入しか返さなくなったので、そちらに `slipType` は無い。
 * 区分が要るのはこの型だけ — 一覧側へ足すと「SALE も入りうる」という誤った含意ができる。
 */
export interface LedgerMisfiledRow {
  entryId: number;
  entryDate: string;
  slipId: number;
  slipNo: number;
  customerName: string | null;
  amount: number;
  paymentMethod: 'CASH' | 'MONTHLY' | 'TRANSFER' | null;
  slipType: 'PURCHASE' | 'SALE';
  /**
   * 伝票の版数（V17）。訂正の要求にそのまま載せること。
   * 送らないと後端が版数照合を省くので、一覧を開いたあとに VBA の再同期が金額を
   * 書き換えていても、古い値を見せたまま新しい記録を不可逆に訂正してしまう。
   */
  slipVersion: number | null;
  customerSalesPartner: boolean;
  reason: LedgerMisfiledReason;
}

/**
 * まだ出納帳に届いていない・届いたら {@link LedgerMisfiledRow}
 * （`SALES_PARTNER_AS_PURCHASE`）と同じ形の事故になる伝票 1 行
 * （`GET /cash/ledger/unconfirmed-sales-partner`、2026-08-22）。
 *
 * `LedgerMisfiledRow` とは形が違うので共有しない —— 出納帳の行（`entryId`/`entryDate`）は
 * 無く、代わりに印刷日時 `printedAt` を持つ。直し方も違う: 出納帳から外す手順は無く、
 * `PATCH /slips/{id}/slip-type` で区分を訂正するだけでよい（まだ何も記帳されていないので、
 * 外す対象自体が存在しない）。
 */
export interface LedgerUnconfirmedSalesPartnerRow {
  slipId: number;
  slipNo: number;
  customerName: string | null;
  amount: number;
  paymentMethod: 'CASH' | 'MONTHLY' | 'TRANSFER' | null;
  printedAt: string;
  /** 伝票の版数（V17）。{@link LedgerMisfiledRow.slipVersion} と同じ理由で訂正の要求にそのまま載せる */
  slipVersion: number | null;
}

export interface ExpenseCategory {
  id: number;
  name: string;
  icon: string;
  sortOrder: number;
  isActive: boolean;
}

export interface CashExpense {
  cashCommandDisposition?: 'CREATED' | 'REPLAYED_SNAPSHOT';
  id: number;
  expenseDate: string;
  expenseTime: string;
  categoryId: number | null;
  categoryName: string;
  amount: number;
  description: string;
  operatorName: string;
  /** 新しい三口座現金管理に紐づく支払イベント。存在する行の現金事実は不変。 */
  cashPayoutEventId?: number | null;
  cashReturnEventId?: number | null;
  cashFactImmutable?: boolean;
}

export interface DailyCashCount {
  id?: number;
  countDate: string;
  yen10000: number;
  yen5000: number;
  /** 廃止済み(RetiredCashDenominationException)。送信禁止・読み取り専用の残骸 */
  yen2000?: number;
  yen1000: number;
  yen500: number;
  yen100: number;
  yen50: number;
  yen10: number;
  yen5: number;
  yen1: number;
  countedTotal: number;
  expectedTotal: number;
  difference: number;
  closedBy: string;
  closedAt: string;
  notes: string;
}

export interface DailyCashSummary {
  date: string;
  totalDeposits: number;
  /** 全支払方法の伝票支払合計（現金 + 月結/振込） */
  totalSlipPayments: number;
  /** 現金(CASH)伝票支払のみの合計。理論残高の算出基礎。旧バックエンドでは欠落し得る */
  totalCashSlipPayments?: number;
  /** 買掛金の現金支払合計（理論残高から控除）。旧バックエンドでは欠落し得る */
  totalCashPayablePayments?: number;
  /** 式の版（2026-10-08〜）。1＝旧式で結算した日（承継・買掛現金を引く・印紙なし）／2＝新式（手填の初期資金＋補充−実付額）／3＝伝票合計で引き、印紙代は決算時に取り出す（2026-10-18）。旧バックエンドでは欠落 */
  formulaVersion?: 1 | 2 | 3;
  /** 出納帳の現金合計（伝票合計のまま）。新式の日の totalCashSlipPayments は実付額（印紙控除後）なので、非現金の算出にはこちらを使う */
  cashSlipLedgerAmount?: number;
  /** 印紙控除の合計（実付額＝出納帳の現金合計−これ）。旧バックエンドでは欠落 */
  stampDeductionTotal?: number;
  totalExpenses: number;
  ledgerCount: number;
  expectedRemaining: number;
  /** 前日繰越。理論残高 = 繰越 + 入金 − 支払 − 費用。旧バックエンドでは欠落し得る */
  openingBalance?: number;
  /** 繰越元の締め日（L14）。前日でなければ間に未締めの日がある。旧バックエンドでは欠落し得る */
  openingBalanceDate?: string | null;
  /** 前日未締め警告（L14）。空白期間に現金の動きがあるときだけ後端が文面を返す */
  prevCloseWarning?: string;
  /**
   * 開始残高の出どころ（Q-20260926-16）。MANUAL = その日に手で決めた / CARRY = 前回の実測を引き継いだ。
   * EMPTY＝新式（formulaVersion 2）で初期資金が未入力の日（式の開始残高は 0・前回の実測は参考値）。
   * 旧後端では欠落し得る（欠落 = CARRY と同じ扱い）
   */
  openingSource?: 'MANUAL' | 'CARRY' | 'EMPTY';
  /** 手で決めていなければ入っていた額（前回の実測。無ければ 0）。「昨日の実測より ±X」の元 */
  carriedBalance?: number;
  /** 手で決めたときだけ来る */
  openingManual?: {
    amount: number; notes?: string | null; setBy?: string; setAt?: string | null;
    /** 手で決めた時点の「前回の実測」の控え（後から前日の実測を直しても動かない） */
    carriedAmount?: number | null; carriedFrom?: string | null;
  };
  /** 手で決めた日に入金から外した旧「開始残高の修正」入金の合計（無ければ返らない） */
  legacyOpeningAdjustExcluded?: number;
  cashCount: DailyCashCount | null;
}

// ========== 在庫管理 ==========

export interface StockLevel {
  productId: number;
  productName: string;
  category: string;
  inboundWeight: number;
  outboundWeight: number;
  adjustmentWeight: number;
  currentStock: number;
}

export interface InventoryTransaction {
  id: number;
  productId: number;
  productName: string;
  transactionType: 'INBOUND' | 'OUTBOUND' | 'ADJUSTMENT';
  weight: number;
  ledgerEntryId?: number;
  slipId?: number;
  outboundShipmentId?: number;
  snapshotId?: number;
  operatorName: string;
  notes: string;
  createdAt: string;
}

export interface OutboundShipment {
  id: number;
  shipmentNo: string;
  shipmentDate: string;
  buyerName: string;
  operatorName: string;
  notes: string;
  totalWeight: number;
  totalAmount: number;
  items: OutboundShipmentItem[];
  createdAt: string;
}

export interface OutboundShipmentItem {
  id?: number;
  productId: number;
  productName: string;
  weight: number;
  unitPrice: number;
  amount: number;
}

export interface InventorySnapshot {
  id: number;
  snapshotDate: string;
  periodStart: string;
  periodEnd: string;
  status: 'DRAFT' | 'CONFIRMED';
  operatorName: string;
  notes: string;
  items: InventorySnapshotItem[];
  createdAt: string;
  confirmedAt?: string;
}

export interface InventorySnapshotItem {
  id?: number;
  productId: number;
  productName: string;
  systemWeight: number;
  actualWeight: number;
  difference: number;
}

export interface InventoryKpi {
  totalStock: number;
  productCount: number;
  todayInbound: number;
  todayOutbound: number;
}

// ========== 請求書番号 ==========

/**
 * invoices 表には性質の違う 2 種類の行が同居している:
 *   ACTIVE / INACTIVE …… 顧客詳細で手入力する「請求書番号メモ」
 *   ISSUED / PARTIAL / PAID / CANCELLED …… 出荷を集約して発行した請求書（F8-D）
 * 金額系のフィールドは後者にしか入らない。
 */
export interface Invoice {
  id: number;
  invoiceNo: string;
  customerId: number;
  customerName: string;
  status: 'ACTIVE' | 'INACTIVE' | 'ISSUED' | 'PARTIAL' | 'PAID' | 'CANCELLED';
  notes: string;
  createdAt: string;
  updatedAt: string;

  issueDate?: string | null;
  closingDate?: string | null;
  dueDate?: string | null;
  subtotal?: number | null;
  taxAmount?: number | null;
  totalAmount?: number | null;
  paidAmount?: number | null;
  /** 紐付く出荷の件数 */
  shipmentCount?: number | null;
}

/** 請求書に紐付く出荷 1 件（一覧行の展開） */
export interface InvoiceShipment {
  id: number;
  shipmentNo: string;
  shipmentDate: string | null;
  status: string;
  totalInclTax: number;
  /** 締まった額（振込手数料として締めた分も含む） */
  paidAmount: number;
  /** うち振込手数料として締めた額（裁定 275）。旧い後端は持たない */
  feeAmount?: number;
  slipId: number | null;
}

/** 月末一括発行の顧客ごとの結果 */
export interface InvoiceGenerateResult {
  customerId: number;
  customerName: string | null;
  status: 'OK' | 'ERROR';
  invoiceId?: number;
  invoiceNo?: string;
  totalAmount?: number;
  shipmentCount?: number;
  message?: string;
}

// ========== 特殊開票ルール ==========

export interface BillingRule {
  id: number;
  customerId: number;
  conditionType: 'AMOUNT' | 'PRODUCT' | 'OTHER';
  conditionOperator: 'GTE' | 'LTE' | 'EQ';
  conditionValue: number;
  actionDescription: string;
  priority: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// ========== 出荷管理 (Shipment) ==========

export type ShipmentStatus =
  | 'draft' | 'shipped' | 'pending_confirm' | 'adjusting'
  | 'confirmed' | 'awaiting_payment' | 'partial_paid' | 'settled' | 'voided';

export interface ShipmentItem {
  id?: number;
  lineNo: number;
  productId: number;
  productName: string;
  priceTaxMode?: PriceTaxMode | null;
  agreedUnitPrice: number;
  finalUnitPrice?: number;
  ourWeight: number;
  theirWeight?: number;
  tareWeight?: number;
  grossWeight?: number;
  netWeight: number;
  finalWeight?: number;
  lineAmount: number;
  qualityNotes?: string;
}

export interface ShipmentAdjustment {
  id: number;
  lineId?: number;
  adjustmentType: string;
  originalValue: number;
  adjustedValue: number;
  reason?: string;
  operatorName?: string;
  createdAt: string;
}

export interface StockWarning {
  productName: string;
  currentStock: number;
  requestedWeight: number;
}

export interface Shipment {
  id: number;
  shipmentNo: string;
  shipmentDate: string;
  customerId?: number;
  customerName: string;
  status: ShipmentStatus;
  ourTotalWeight: number;
  theirTotalWeight?: number;
  subtotalExclTax: number;
  taxAmount: number;
  totalInclTax: number;
  finalAmount?: number;
  paymentDueDate?: string;
  vehiclePlate?: string;
  driverInfo?: string;
  transportType?: 'PICKUP' | 'DELIVERY';
  freightBearer?: 'OURS' | 'THEIRS';
  freightAmount?: number;
  operatorName: string;
  notes?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
  confirmedAt?: string;
  items: ShipmentItem[];
  adjustments?: ShipmentAdjustment[];
  photoCount?: number;
  stockWarnings?: StockWarning[];
  paidAmount?: number;
}

export interface ShipmentPhoto {
  id: number;
  shipmentId: number;
  photoType: 'SCALE_READING' | 'LOADING' | 'QUALITY_CHECK' | 'COUNTERPARTY_TICKET';
  imageData: string;
  fileName?: string;
  takenAt: string;
}

export interface CreateShipmentRequest {
  customerId?: number;
  customerName: string;
  shipmentDate?: string;
  paymentDueDate?: string;
  vehiclePlate?: string;
  driverInfo?: string;
  transportType?: 'PICKUP' | 'DELIVERY';
  freightBearer?: 'OURS' | 'THEIRS';
  freightAmount?: number;
  operatorName: string;
  notes?: string;
  tags?: string[];
  status?: 'draft' | 'shipped';
  items: CreateShipmentItemRequest[];
  photos?: { photoType: string; imageData: string; fileName?: string }[];
}

export interface CreateShipmentItemRequest {
  productId: number;
  productName: string;
  priceTaxMode?: PriceTaxMode | null;
  agreedUnitPrice: number;
  ourWeight: number;
  theirWeight?: number;
  tareWeight?: number;
  grossWeight?: number;
  qualityNotes?: string;
}

// 出荷フォーム用（文字列型入力フィールド）
// ========== 売掛金管理 (Accounts Receivable) ==========

export interface Payment {
  id: number;
  customerId: number;
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  evidenceFile?: string;
  notes?: string;
  operatorName?: string;
  createdAt: string;
  allocations?: PaymentAllocation[];
}

export interface PaymentAllocation {
  id: number;
  paymentId: number;
  shipmentId: number;
  shipmentNo?: string;
  allocatedAmount: number;
  createdAt: string;
}

export interface CollectionLog {
  id: number;
  customerId: number;
  shipmentId?: number;
  actionDate: string;
  method: string;
  content?: string;
  response?: string;
  nextAction?: string;
  operatorName?: string;
  createdAt: string;
}

export interface OverdueInfo {
  shipmentId: number;
  shipmentNo: string;
  customerName: string;
  totalInclTax: number;
  paidAmount: number;
  remainingAmount: number;
  paymentDueDate: string;
  overdueDays: number;
  severity: 'normal' | 'mild' | 'moderate' | 'severe' | 'critical';
}

export interface CustomerBalance {
  customerId: number;
  customerName: string;
  totalUnpaid: number;
  overdueAmount: number;
  overdueCount: number;
  maxOverdueDays: number;
  creditLimit: number;
  creditRating: string;
}

// ========== 買掛金管理 (Accounts Payable) ==========

export type PayableStatus = 'UNPAID' | 'PARTIAL' | 'PAID' | 'CANCELLED';

export interface Payable {
  id: number;
  slipId: number;
  slipNo: number;
  customerId: number;
  customerName: string;
  /** 期日 YYYY-MM-DD */
  dueDate: string;
  amount: number;
  paidAmount: number;
  remaining: number;
  status: PayableStatus;
  overdue: boolean;
  /** 元伝票の状態（VOID=作廃済み / DELETED=伝票が存在しない）。旧サーバーは返さない */
  slipStatus?: string;
  /** 元伝票が作廃・削除され、債務の根拠を失った行。旧サーバーは返さない */
  slipVoided?: boolean;
}

export interface PayableSummary {
  unpaidCount: number;
  unpaidAmount: number;
  partialCount: number;
  partialAmount: number;
  overdueCount: number;
  overdueAmount: number;
  dueTodayCount: number;
  dueTodayAmount: number;
  /** 期限から 8 日以上過ぎた分（overdue の内数・ホームで赤・大王 11-06 卡①）。旧サーバーは返さない */
  overdueLongCount?: number;
  overdueLongAmount?: number;
  /** P1: 元伝票が作廃・削除された未決済買掛金の件数（旧サーバーは返さない） */
  detachedCount?: number;
  /** P1: 同・未払残の合計 */
  detachedAmount?: number;
  /** P1: 同・支払済額の合計。ゼロでない＝どの仕入にも対応しない支払が存在する */
  detachedPaidAmount?: number;
  /** 前払残高 */
  prepaidTotal: number;
}

export interface PayablePayment {
  cashCommandDisposition?: 'CREATED' | 'REPLAYED_SNAPSHOT';
  id: number;
  customerId: number;
  customerName: string;
  paymentDate: string;
  method: 'CASH' | 'TRANSFER';
  bankName?: string | null;
  /** 振込先（V127・BOARD #42）。V127 以前の支払は空 */
  bankBranch?: string | null;
  accountType?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
  amount: number;
  note?: string | null;
  operatorName: string;
  status: 'ACTIVE' | 'VOIDED';
  createdAt: string;
  cashPayoutEventId?: number | null;
  cashReturnEventId?: number | null;
  cashFactImmutable?: boolean;
}

export interface PayablePaymentAllocation {
  payableId: number;
  amount: number;
}

export interface CreatePayablePaymentRequest {
  customerId: number;
  paymentDate: string;
  method: 'CASH' | 'TRANSFER';
  bankName?: string;
  /** 振込は 5 欄とも必須（後端が 400 で止める・V127） */
  bankBranch?: string;
  accountType?: string;
  accountNumber?: string;
  accountHolder?: string;
  amount: number;
  note?: string;
  usePrepaid?: boolean;
  /** 省略 → 後端が期日の古い順に自動充当し、余りは前払残高へ */
  allocations?: PayablePaymentAllocation[];
  /** 現金だけ。実際の手渡しを金額・PINで明示確認する。振込では送らない。 */
  cashHandover?: {
    confirmationAmount: number;
    handoverState: 'CASH_DELIVERED';
    pin: string;
  };
}

export interface CreatePayablePaymentResponse {
  cashCommandDisposition?: 'CREATED' | 'REPLAYED_SNAPSHOT';
  id: number;
  allocations: PayablePaymentAllocation[];
  prepaidUsed: number;
  prepaidAdded: number;
}

export type BankReconciliationOutcome = 'PENDING' | 'MATCHED' | 'DIFFERENCE';

export interface BankReconciliationRow {
  paymentId: number;
  customerId: number;
  customerName: string;
  paymentDate: string;
  bankName?: string | null;
  systemAmount: number;
  recordedAmount: number;
  paymentStatus: 'ACTIVE' | 'VOIDED';
  reconciliationId?: number | null;
  outcome: BankReconciliationOutcome;
  statementAmount?: number | null;
  /** 銀行明細額 - システム支払額 */
  differenceAmount?: number | null;
  note?: string | null;
  reconciledBy?: string | null;
  reconciledAt?: string | null;
  reconciliationCount: number;
}

export interface CreateBankReconciliationRequest {
  statementAmount: number;
  note?: string;
}

// ========== 印刷タスク (F3: Print Reliability) ==========

export interface PrintResultRequest {
  /** SKIPPED = 印刷ダイアログまで開いて「印刷せずに閉じる」（print_logs にだけ残す。補打キュー行きにしない） */
  result: 'SUCCESS' | 'FAILED' | 'MANUAL_FAILED' | 'SKIPPED';
  printType: 'FIRST' | 'REPRINT';
  errorMessage?: string;
}

export interface PrintResultResponse {
  logged: boolean;
  taskId?: number;
}

export interface PrintTask {
  id: number;
  slipId: number;
  slipNo: number;
  status: string;
  failureReason: string | null;
  operatorName: string;
  createdAt: string;
}

// ========== 税理士報告 (Tax Reports) ==========

/** 月次報告のステータス */
export type TaxReportStatusCode =
  | 'NOT_STARTED'
  | 'GENERATED'
  | 'SENT'
  | 'CHANGED_AFTER_SENT'
  | 'CORRECTION_GENERATED';

/** 報告ファイル種別（売上/仕入/経費/仕入税額根拠 + ZIP + 補助 2 種） */
export type TaxReportFileType =
  | 'SALES'
  | 'PURCHASE'
  | 'EXPENSE'
  | 'PURCHASE_TAX_BASIS'
  | 'ZIP'
  | 'PENDING_OUTBOUND'
  | 'VOIDED_PURCHASE';

/** 対象月のデータ状況（タイル表示用） */
export interface TaxReportDataStatus {
  purchaseCount: number;
  saleCount: number;
  expenseCount: number;
  depositCount: number;
  pendingShipmentCount: number;
  voidedPurchaseCount: number;
  daysWithoutClose: number;
}

export interface TaxReportStatus {
  /** 'YYYY-MM' */
  yearMonth: string;
  status: TaxReportStatusCode;
  version: number;
  generatedAt: string | null;
  sentAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  /** 生成後に報告対象の元データが変わったため、この版は送付不可 */
  contentStale: boolean;
  /** 最新版・レビュー確認済み ZIP・元データ鮮度を満たす場合のみ true */
  canSend: boolean;
  /** 送付後にデータが変更され、修正版の生成が必要 */
  correctionRequired: boolean;
  /** 退避日より前の凍結月。元データ突き合わせ無し・生成不可・既存版の確認と送付のみ。旧後端は省略 */
  archivedMonth?: boolean;
  /**
   * 実際の履歴退避日（`archive_YYYYMMDD` の最大日付、'YYYY-MM-DD'）。退避が無い環境と旧後端は省略/null。
   * 凍結帯の「{cutoff} より前」はこれを使う（表示月から導くと 2026-07 で無関係な日付を名乗る）。
   */
  archiveCutoffDate?: string | null;
  dataStatus: TaxReportDataStatus;
  /** 最新版の生成ファイル一覧（メタのみ。未生成は空配列） */
  files?: TaxReportFile[];
}

export interface TaxReportPreflightCheck {
  code: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
  count: number;
  /**
   * 対象の仕入伝票番号サンプル（最大20件）。伝票番号を持たない行
   * （出荷/経費/入金由来）は含まれないため count より少ないことがある。
   * 旧バックエンド互換のため省略可。
   */
  sampleSlipNos?: number[];
}

export interface TaxReportPreflightResult {
  checks: TaxReportPreflightCheck[];
  canGenerate: boolean;
}

/** 預検12（SALE_NOT_IN_REPORT）の実行体 = 派生出荷の補完。1 行 = 対象伝票 1 枚 */
export interface TaxReportBackfillRow {
  slipId: number;
  slipNo: number;
  transactionDate: string | null;
  customerName: string | null;
  /** slips.total_amount は NULL 可（V1 baseline に NOT NULL も DEFAULT も無い）— 表示は formatYen 経由で */
  totalAmount: number | null;
  /** CASH は補完後に売掛金で消込が要る — 確認ダイアログの判断材料 */
  paymentMethod: string | null;
  /** dryRun 時「対象」、実行時は作成された出荷番号。blocked の行は理由が入る */
  result: string;
  /** true = 補完できていない（作廃済み出荷あり等）。件数にも金額にも数えない */
  blocked: boolean;
}

export interface TaxReportBackfillResult {
  dryRun: boolean;
  /** 補完できた（できる）件数。blocked は含まない */
  count: number;
  totalAmount: number;
  /** 人手が要る件数（作廃済み派生出荷など）。count とは排他で、合計が rows.length */
  blockedCount: number;
  blockedAmount: number;
  rows: TaxReportBackfillRow[];
}

export interface TaxReportFile {
  fileType: TaxReportFileType;
  fileName: string;
  /** ファイルサイズ（バイト）。旧データは欠落し得る */
  byteSize?: number | null;
  /** データ行数（ヘッダ除く・ZIP は null） */
  rowCount?: number | null;
}

export interface TaxReportGenerateRequest {
  /** WARNING を確認済みで続行する場合 true */
  force?: boolean;
  /** 修正版生成時は必須 */
  correctionReason?: string;
}

export interface TaxReportGenerateResponse {
  reportId: number;
  version: number;
  status: TaxReportStatusCode;
  files: TaxReportFile[];
  checks: TaxReportPreflightCheck[];
}

export interface TaxReportMailDraft {
  to: string;
  cc: string;
  subject: string;
  body: string;
  /** Strict draft metadata is present for version/digest-bound requests. */
  version?: number | null;
  attachmentSha256?: string | null;
  attachmentFileName?: string | null;
  draftSha256?: string | null;
}

/** 税理士提出資料だけに使う正式送付先（一般通知の宛先とは独立）。 */
/** 経費一覧の繰越の起点（V139）。金額はマイナス可 */
export interface ExpenseOpeningRow {
  id: number;
  asOfDate: string;
  amount: number;
  note: string | null;
  setBy: string | null;
  setAt: string;
}

/** 保存前プレビュー（何も書かない）。applies=false は起点が対象月の 1 日より後で、その月の繰越は変わらない */
export interface ExpenseOpeningPreview {
  /** 起点の日に既に在る経費用の入金の件数（旧い後端は返さない） */
  asOfDayDepositsCount?: number;
  applies: boolean;
  asOfDate: string;
  startAmount: number;
  depositsTotal: number;
  depositsCount: number;
  expensesTotal: number;
  expensesCount: number;
  carryover: number;
  csvLine: string;
}

export interface TaxReportRecipientSettings {
  email: string;
}

/** 凍結済み CSV から読んだ業務集計（ライブデータの再計算ではない） */
export interface TaxReportReviewSummary {
  fileType: TaxReportReviewFileType;
  rowCount: number;
  shipmentCount: number | null;
  detailRowCount: number;
  totalAmount: number;
  totalDebit: number;
  totalCredit: number;
  /** Java `BigDecimal totalNetWeightKg` serializes as this exact JSON field. */
  totalNetWeightKg: number;
  /** Frozen CSV quantities grouped by the suffix stored in each row. */
  quantityBreakdown?: QuantityBreakdown;
  openingBalance: number | null;
  closingBalance: number;
}

export type TaxReportReviewFileType = 'PURCHASE' | 'SALES' | 'EXPENSE';

export interface TaxReportReviewResponse {
  yearMonth: string;
  version: number;
  status: TaxReportStatusCode;
  generatedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  /** 凍結 ZIP 実バイトの小文字 SHA-256 */
  attachmentSha256: string;
  contentStale: boolean;
  /** 退避日より前の凍結月。元データ突き合わせ無し・生成不可・既存版の確認と送付のみ。旧後端は省略 */
  archivedMonth?: boolean;
  summaries: TaxReportReviewSummary[];
  previousMonthSummaries: TaxReportReviewSummary[] | null;
  warnings: TaxReportPreflightCheck[];
}

export interface TaxReportReviewColumn {
  key: string;
  label: string;
  index: number;
}

export interface TaxReportReviewFileRows {
  fileType: TaxReportReviewFileType;
  version: number;
  headers: string[];
  columns: TaxReportReviewColumn[];
  rows: string[][];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface TaxReportReviewConfirmation {
  version: number;
  reviewedAt: string;
  reviewedBy: string | null;
  attachmentSha256: string;
}

export interface TaxReportVersionedAttachmentRequest {
  version: number;
  attachmentSha256: string;
  /** 表示済みの正式メール草稿を固定する摘要。テスト送付には不要。 */
  draftSha256?: string;
  /** テスト送付先のみ。空または未指定は固定された正式宛先への送付 */
  to?: string;
}

/** POST send-mail の実際の応答。`test=false` のときだけ sentAt が入り得る。 */
export interface TaxReportMailSendResponse {
  to: string;
  test: boolean;
  attachment: string;
  sentAt?: string;
}

export interface TaxReportHistoryEntry {
  yearMonth: string;
  version: number;
  status: TaxReportStatusCode;
  generatedAt: string | null;
  sentAt: string | null;
  operatorName: string;
  correctionReason: string | null;
}

// ========== マスタ整備 (F4: Master Data Governance) ==========

/** 経費科目（統制された勘定科目マスタ） */
export interface ExpenseAccount {
  id: number;
  /** 勘定科目コード */
  code: string;
  /** 大分類（人件費 / 車両費 …） */
  majorCategory: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  /** 未分類の受け皿科目（削除不可） */
  isFallback: boolean;
  /** この科目に紐づく旧表記（別名）の件数 */
  aliasCount?: number;
}

/**
 * 単品の改価に理由を添えるための入力。`productApi.update` の payload に混ぜる。
 * 一括調整には元から理由欄が在ったが、単品には無く履歴が数字だけになっていた。
 */
export interface ProductUpdateWithReason extends Partial<Product> {
  changeReason?: string;
  /** 売値を未設定へ戻す（salePrice と同時には送らない＝後端が 400） */
  clearSalePrice?: boolean;
  /**
   * どこで直したか（調価履歴の「方式」・2026-11-20）。後端は知らない値を黙って空にする（保存は止めない）。
   * 価格表（GRID）は後端が自分で付けるので前端からは送らない
   */
  changeSource?: 'BOARD' | 'SELECTOR' | 'UNDO' | 'COMPETITOR';
}

/**
 * 記録フォームの科目選択肢（GET /expense-accounts/options）。
 *
 * <p>経費を記録するのは OPERATOR も同じなので、この一覧だけは全ロールが読める。
 * ただし管理用の一覧（別名件数・無効科目・内部フラグを含む）は ADMIN のままなので、
 * <b>選択肢に要る 4 項目だけ</b>のこの型で受ける。有効な科目のみ・正典順。</p>
 */
export interface ExpenseAccountOption {
  id: number;
  code: string;
  name: string;
  majorCategory: string;
}

/** 小口現金の「その場で科目を足す」の結果。`created=false` は同名の既存科目を返した（新しくは作っていない） */
export interface ExpenseAccountQuickCreateResult {
  account: ExpenseAccountOption;
  created: boolean;
}

/**
 * 科目の作成・更新リクエスト。
 * 更新（PUT）では isActive を<strong>必ず</strong>送ること —
 * 省略すると後端は現在値を維持するため、無効科目の編集が黙って
 * 有効化されることは無いが、意図した状態を毎回明示する
 * （api/expenseAccounts.ts の updateAccount が型で強制する）。
 */
export interface ExpenseAccountUpsertRequest {
  code: string;
  majorCategory: string;
  name: string;
  sortOrder: number;
  isActive?: boolean;
}

/** 旧摘要 → 科目 の別名マッピング */
export interface ExpenseAccountAlias {
  id: number;
  /** 登録された表記そのまま（例: ガソリン代） */
  alias: string;
  /** 後端が正規化した形（例: ガソリン）— 同じ正規形は同じ科目に集約される */
  normalizedAlias: string;
  accountId: number;
  /** 由来: MANUAL / LEGACY など */
  source: string;
}

export interface ExpenseAccountAliasCreateRequest {
  alias: string;
  accountId: number;
}

/** 一括自動分類の結果 */
export interface ExpenseClassifyResult {
  classified: number;
  unmatched: number;
  /** 未分類のまま残った摘要のサンプル */
  unmatchedSamples: string[];
}

/** 未分類の経費（元の摘要のまま残っている行） */
export interface UnclassifiedExpense {
  expenseId: number;
  /** YYYY-MM-DD */
  date: string;
  /** 伝票・出納帳に入力された元の摘要（税理士CSVはこれをそのまま出力する） */
  originalText: string;
  amount: number;
  /** 後端の推奨科目（null = 推奨なし） */
  suggestedAccountId: number | null;
}

/** 顧客統合プレビューの片側（統合元 / 統合先で同じ形） */
export interface CustomerMergeSide {
  id: number;
  name: string;
  plateNo: string;
  region: string;
  features: string;
  slipCount: number;
  lastTransactionAt: string | null;
  totalAmount: number;
  /** 未払買掛金の件数 */
  openPayables: number;
  prepaidBalance: number;
  defaultPaymentMethod: 'CASH' | 'MONTHLY' | 'TRANSFER' | null;
  closingDay: number | null;
  paymentDay: number | null;
}

export interface CustomerMergePreview {
  source: CustomerMergeSide;
  target: CustomerMergeSide;
  /**
   * 後端が突き合わせた食い違い（支払条件の相違、統合元が既に統合済み など）。
   * UI はこれを警告として並べる。旧後端では未定義のこともある。
   */
  conflicts?: string[];
}

export interface CustomerMergeRequest {
  sourceCustomerId: number;
  reason: string;
}

export interface CustomerMergeResult {
  mergeId: number;
  /** 移動した件数（伝票・買掛金・請求書 …）。キーは後端定義 */
  movedCounts: Record<string, number>;
  targetCustomerId: number;
}

/** 伝票入力時の打ち間違いで自動作成された疑いのある商品 */
export interface AutoCreatedProduct {
  id: number;
  name: string;
  category: string;
  unitPrice: number;
  dustRate: number;
  autoCreated: boolean;
  /** 自動作成のきっかけになった伝票番号 */
  createdFromSlipNo?: number | null;
  createdAt?: string | null;
}

// ========== 同期健全性 (F5: Excel → Web 同期の早期発見) ==========
// 現場入力は今も Excel。VBA が約10分ごとに伝票を Web へ push するが、
// 数値エラー・重量0・金額0 の伝票では push が黙って諦め、操作者に何も表示されない
// （Excel 側の自己チェックはその場合まさに「OK」と出る）。
// 結果として Excel にはあるのに Web には存在しない伝票が生まれる。ここはその検知装置。

export type SyncHealthStatus = 'OK' | 'WARN' | 'ALERT';

/**
 * 欠番の種別。
 * - MISSING: Web に存在せず、再利用の痕跡もない = Excel から届いていない可能性が高い
 * - RECYCLED_OR_MISSING: 番号が再利用された痕跡があり、未着かどうか断定できない
 */
export type SyncHealthGapKind = 'MISSING' | 'RECYCLED_OR_MISSING';

export interface SyncHealthGap {
  slipNo: number;
  kind: SyncHealthGapKind;
}

export interface SyncHealth {
  /** YYYY-MM-DD */
  businessDate: string;
  /** この結果を算出した時刻（ISO） */
  generatedAt: string;
  status: SyncHealthStatus;
  /**
   * その日に Web が観測した伝票番号の範囲。
   * 後端は null プロパティを JSON から省略するため、伝票が0件の日は undefined で届く。
   */
  slipNoMin?: number | null;
  slipNoMax?: number | null;
  /**
   * 実際に走査した伝票番号の窓（前日の最大番号+1 〜 当日の最大番号）。
   * 日跨ぎの取りこぼしを拾うため当日自身の範囲より広い。
   * 画面の「確認範囲」はこちらを出す（当日範囲を出すと何を見たかを誤って伝える）。
   * 後端が未対応（旧デプロイ）なら省略される。
   */
  scanFrom?: number | null;
  scanTo?: number | null;
  /**
   * 後端が走査を打ち切った（番号幅が上限超）。
   * true のとき gapCount 0 は「異常なし」を意味しない。
   */
  scanSkipped?: boolean;
  /**
   * 営業日なのに終業後まで伝票が1件も届いていない日（後端の status は WARN）。
   * この日の gapCount 0 は「欠番なし」ではなく「検査が成立していない」。
   * 緑の断言を出さないための判断材料。旧デプロイでは省略される。
   */
  zeroSlipBusinessDay?: boolean;
  /**
   * syncLagMinutes の起点が実際の取込実績ではなく「当日の営業開始時刻」である日。
   * true のとき WARN 段では色を上げない — 後端 computeStatus と同じ口径にするため。
   * これが無いと「ピルは緑・カードは琥珀」の 1 画面 2 状態になる。
   */
  lagBaselineIsFloor?: boolean;
  /** 実効しきい値（分）。省略時は前端の既定 30 / 60 を使う */
  staleWarnMinutes?: number | null;
  staleAlertMinutes?: number | null;
  gapCount: number;
  /** 先頭 N 件のみ（後端が上限 500 で打ち切る）。総数は gapCount */
  gaps: SyncHealthGap[];
  /** Excel(VBA)経由で同期された件数 */
  vbaSyncedCount: number;
  /** Web で直接入力された件数 */
  webCreatedCount: number;
  /** 同日中に再送解消していない同期エラー件数（後端の状態判定に使われるのはこちら） */
  vbaErrorCount: number;
  /** 同期エラー行の実数（解消済みを含む参考値）。旧後端では省略される */
  vbaErrorRawCount?: number;
  /** 最後に VBA 同期が成功した時刻（ISO）。一度も無ければ省略される */
  lastVbaSyncAt?: string | null;
  /**
   * VBA の「読み取り」経路が最後に到達した時刻（ISO）。補助信号。
   * ⚠️ VBA の10分プルタイマーは現状起動されていないため、これは定期的な鼓動ではなく
   * 「Excel が操作された」痕跡。表示のみに使い、状態判定（色）には使わない。
   * 記録が無ければ省略される。
   */
  lastVbaHeartbeatAt?: string | null;
  /** 上記からの経過分（表示用）。ハートビートが無ければ省略される */
  heartbeatMinutes?: number | null;
  /** 当日最後の伝票が Web に載った時刻（ISO）。旧後端では省略される */
  lastSlipAt?: string | null;
  /** 最終同期からの経過分。表示用。同期実績が無ければ省略される */
  staleMinutes?: number | null;
  /**
   * 状態判定に使う同期ラグ = max(0, lastSlipAt - lastVbaSyncAt)。
   * しきい値（staleWarnMinutes / staleAlertMinutes）が当たるのはこちら。
   * 色調はこの値で決める — staleMinutes で色を付けるとピルと食い違う。
   * 旧後端では省略され、その場合は staleMinutes で代用する。
   */
  syncLagMinutes?: number | null;
  /** 営業時間内か（営業時間外は同期が止まっていても警報にしない） */
  inBusinessHours: boolean;
  /**
   * Excel(VBA)由来の健全性信号を測定しない運用（後端 app.sync-health.vba-enabled=false）。
   * true のとき lastVbaSyncAt / staleMinutes / lastVbaHeartbeatAt / heartbeatMinutes /
   * syncLagMinutes は測定されず省略され、vbaErrorCount は常に 0。
   * UI はそれらを数字として描かず「Excel 連携は使用していません」と明示すること
   * （意味を失った 0 と、本当に 0 件だった日を見分けられなくなる）。
   * 否定形なのは既定値を現状維持にするため — 旧後端は省略し、undefined は「連携あり」。
   */
  vbaChannelRetired?: boolean;
  /** YYYY-MM-DD。Web 日常主システムの運用開始日。 */
  webPrimarySince?: string | null;
  /** 対象日に受け入れた切替後の Excel/VBA 書込み数。 */
  emergencyExcelWriteCount?: number;
  lastEmergencyExcelWriteAt?: string | null;
  /** 後端が付ける注意書き（例: 由来が判別できないケースの説明） */
  notes: string[];
}

/** 推移ビューの1日分（GET /sync-health/range の要素） */
export interface SyncHealthRangeRow {
  businessDate: string;
  status: SyncHealthStatus;
  gapCount: number;
  vbaSyncedCount: number;
  webCreatedCount: number;
  vbaErrorCount: number;
  /**
   * 保存済みスナップショットから返された行（直近日はライブ再計算される）。
   * 詳細ビューと数字が食い違ったときの説明材料になるため UI に出す。
   */
  fromSnapshot?: boolean;
  /** その日のスナップショットが保存された時刻（ISO・監査証跡）。未保存なら省略される */
  snapshotAt?: string | null;
  /** 走査省略（詳細画面の scanSkipped と同じ判定）。この日の gapCount 0 は「問題なし」ではない */
  scanSkipped?: boolean;
}

/** ダッシュボードのバナー用サマリー */
export interface SyncHealthSummary {
  todayStatus: SyncHealthStatus;
  todayGapCount: number;
  /** 同期実績が無ければ省略される */
  staleMinutes?: number | null;
  inBusinessHours: boolean;
  /** 過去に未解消のまま残っている警告日数 */
  unresolvedAlertDays: number;
  /**
   * Excel(VBA)由来の健全性信号を測定しない運用か（互換フィールド名は維持）。
   * true のとき staleMinutes は測定されず省略される。バナーは Excel を語らないこと。
   */
  vbaChannelRetired?: boolean;
  webPrimarySince?: string | null;
  emergencyExcelWriteCount?: number;
  lastEmergencyExcelWriteAt?: string | null;
}

// ========== 欠番の補完入力（POST /slips/recover, ADMIN 限定） ==========

/**
 * 補完入力の明細1行。後端 CreateSlipRequest.CreateSlipItemRequest と同じ形。
 * productName / grossWeight / unitPrice は後端 @NotNull（欠けると 400）。
 */
export interface RecoverSlipItemRequest {
  productName: string;
  /** 総重量。補完入力では「正味重量」をここに入れ、dustRate=0 で送る */
  grossWeight: number;
  unitPrice: number;
  /** 明示的に 0 を送る（商品マスタの既定ダスト率が勝手に効くのを防ぐ） */
  dustRate?: number;
}

/**
 * 欠番の補完入力。後端は VBA 同期と同じ CreateSlipRequest を受ける。
 * slipNo / transactionDate（元の取引日）は必須 — 欠けると 400。
 */
export interface RecoverSlipRequest {
  slipNo: number;
  /** 元の取引日 YYYY-MM-DD。省略すると本日で登録され日次集計・税務CSVが狂う */
  transactionDate: string;
  customerName: string;
  /** 後端 @NotNull。ログイン中の操作者名を入れる */
  operatorName: string;
  plateNo?: string;
  region?: string;
  remarks?: string;
  items: RecoverSlipItemRequest[];
}

/** POST /slips/recover のレスポンス（VbaSyncResultDTO） */
export interface RecoverSlipResult {
  /** CREATED / EXISTED / UPDATED / ERROR */
  status: string;
  message?: string | null;
  slipNo?: number | null;
  slipId?: number | null;
}

// ========== 伝票の下書き（V18: サーバー保存） ==========

/**
 * サーバー側の下書き。
 * 伝票(slips)とは別テーブルで、伝票番号を消費せず、検証もされない。
 * 情報が揃った時点で「確定」すると、初めて正式な伝票になる。
 */
export interface SlipDraft {
  id: number;
  operatorId?: number | null;
  operatorName?: string | null;
  /** 一覧表示用の非正規化列（本体は payloadJson） */
  plateNo?: string | null;
  customerName?: string | null;
  itemCount: number;
  totalAmount?: number | null;
  /** タブの中身そのもの。一覧 API では空文字が返る */
  payloadJson: string;
  version: number;
  createdAt?: string;
  updatedAt?: string;
  /** V179: MANUAL = 人が保存した下書き、AUTO = 黙って取った控え */
  kind?: 'MANUAL' | 'AUTO';
  plateDetail?: string | null;
  /** V179「⏸ 第 N 回待ち」。無い = 待ちではない。2 以上 = 次に量る回 */
  pendingRound?: number | null;
  pendingAt?: string | null;
  pendingByName?: string | null;
  /** 誰かが「続けて入れる」で開いた時刻・人（無い = 客を待っている） */
  resumedAt?: string | null;
  resumedByName?: string | null;
  /** いまこの伝票を持っているタブの印。自分のタブの印と違えば別の PC へ移った */
  holderToken?: string | null;
  holderName?: string | null;
}

/** 下書きの保存リクエスト（検証されないので全て任意） */
/** 待ちのタブが読み取り専用になった訳（V179） */
export interface DraftMovedMark {
  holderName?: string | null;
  gone?: boolean;
  finalized?: { byName?: string | null; at?: string | null; slipNo?: number | null };
}

export interface SaveSlipDraftRequest {
  /** 「⏸ 第 N 回待ち」で既存の下書きへ印を付けるときだけ */
  id?: number | null;
  /** 自動の控えを人の保存の子として取るときの親（V179） */
  autoOfDraftId?: number | null;
  kind?: 'MANUAL' | 'AUTO';
  plateDetail?: string | null;
  /** このタブの印（V179）。待ちの伝票を別の PC が取った後の書き込みを止める */
  holderToken?: string | null;
  plateNo?: string | null;
  customerName?: string | null;
  itemCount: number;
  totalAmount?: number | null;
  payloadJson: string;
  /** 更新時のみ。送ると他端末との衝突を検知する */
  version?: number | null;
}

// ========== 仕入記録（升目、設計 §B） ==========

export interface PurchaseMatrixCell extends QuantityAnalysis {
  weight: number;
  amount: number;
  count: number;
  /** null = 単価を出してはいけない(重量0 / 単位がkgでない / その品目に単位が混在)。0 とは別物 */
  avgUnitPrice: number | null;
}

export interface PurchaseMatrixRow extends QuantityAnalysis {
  bucketLabel: string;
  bucketStart: string;
  bucketEnd: string;
  cells: Record<string, PurchaseMatrixCell>;
  /** Resolved category cells, calculated by the backend with the same recorded-unit rules. */
  categoryCells?: Record<string, PurchaseMatrixCell>;
  totalWeight: number;
  totalAmount: number;
  totalCount: number;
  /** 行の加重平均単価。鉄と銅を混ぜた「混合平均」なので品目構成が変わるだけで動く */
  avgUnitPrice: number | null;
}

export interface PurchaseMatrixProductTotal extends QuantityAnalysis {
  previousQuantityBreakdown?: QuantityBreakdown;
  previousUnitAverages?: UnitAverage[];
  previousExcludedAmounts?: ExcludedAmounts;
  productName: string;
  unit: string;
  totalWeight: number;
  totalAmount: number;
  /** null = 単価を出せない（重量0 または unit が kg でない） */
  avgUnitPrice: number | null;
  /** 前期比(%)。前期データが無ければ null */
  prevPeriodDeltaPct: number | null;
  /**
   * 単価の前期比(%)。金額の前期比とは別物 —— 数量が倍・単価据え置きの月は
   * 金額 +100% だが単価 0%。単価表示中に金額の前期比を出すと画面が嘘をつく
   */
  prevPeriodUnitPriceDeltaPct: number | null;
  /** この品目で単価を出してよいか(kg 単位・単位の混在なし) */
  unitPriceEligible: boolean;
  /** 解決後のカテゴリ(1品目=1カテゴリ) */
  category: string;
  /** 実分類が2つ以上あった = マスタ確認の合図 */
  categoryConflict: boolean;
}

export interface PurchaseMatrixGrandTotal extends QuantityAnalysis {
  previousQuantityBreakdown?: QuantityBreakdown;
  previousUnitAverages?: UnitAverage[];
  previousExcludedAmounts?: ExcludedAmounts;
  totalWeight: number;
  totalAmount: number;
  totalCount: number;
  prevPeriodDeltaPct: number | null;
  /** 全体の加重平均単価(kg 品目のみの混合平均) */
  avgUnitPrice: number | null;
  prevPeriodUnitPriceDeltaPct: number | null;
}

/** 二重計上の疑い(V19 の売り先フラグ由来)。2種類を混ぜない */
export interface PurchaseMatrixMisfiledWarning {
  /** 伝票は仕入だが相手が売り先 = **この画面の数字に入っている** */
  includedCount: number;
  includedAmount: number;
  /** 伝票が既に売り = 口径で既に外れている(出納帳に行だけ残った残骸) */
  excludedCount: number;
  excludedAmount: number;
  rows: LedgerMisfiledRow[];
}

/** カテゴリ(鉄類/銅類/…)1つぶん。1品目=1カテゴリに解決済みなので Σ = grand が成り立つ */
export interface PurchaseMatrixCategoryTotal extends QuantityAnalysis {
  category: string;
  /** このカテゴリの品目名。金額降順 = 展開したときの列の並び */
  products: string[];
  totalWeight: number;
  totalAmount: number;
  totalCount: number;
  avgUnitPrice: number | null;
  /** 実分類が2つ以上あった品目を含む = マスタ確認の合図 */
  hasCategoryConflict: boolean;
}

/** 仕入先別の1行。「誰にいくら払ったか」 */
export interface PurchaseMatrixSupplierRow extends QuantityAnalysis {
  /** null = 顧客マスタ未登録(控え名で束ねた行) */
  customerId: number | null;
  customerName: string;
  /** V19 の売り先フラグ = 「売りを買いとして数えていないか」の目印 */
  salesPartner: boolean;
  /** 伝票枚数 */
  slipCount: number;
  /** 明細行数(升目の「件」と同じ数え方) */
  lineCount: number;
  totalWeight: number;
  totalAmount: number;
  avgUnitPrice: number | null;
  /** true = 非kg明細(タイヤ等)を除いて単価を出した */
  unitPricePartial: boolean;
  /** 最終「記帳」日。取引日ではない */
  lastEntryDate: string | null;
}

export interface PurchaseMatrixResponse {
  /** その期間に取引のあった品目だけ。金額降順 */
  products: string[];
  rows: PurchaseMatrixRow[];
  productTotals: PurchaseMatrixProductTotal[];
  grand: PurchaseMatrixGrandTotal;
  /** カテゴリ別の合計。金額降順。列の折り畳みに使う */
  categoryTotals: PurchaseMatrixCategoryTotal[];
}

export interface PurchaseMatrixBreakdownRow extends QuantityAnalysis {
  paymentMethod: 'CASH' | 'MONTHLY' | 'TRANSFER';
  totalWeight: number;
  totalAmount: number;
}

export interface PurchaseMatrixCoverage {
  totalDays: number;
  /** 未記入の残留が無い日数(totalDays - missingDays) */
  coveredDays: number;
  /** 印刷済み・出納帳未記入の伝票が1件以上残っている日数 */
  missingDays: number;
  /** 未記入の伝票件数(日数ではなく件数) */
  pendingCount: number;
  pendingAmount: number;
  /** ドリルダウン用: 未記入伝票の明細一覧(printedAt昇順) */
  pendingSlips: PurchaseMatrixPendingSlip[];
}

/** カバレッジカードのドリルダウン行: 印刷済みだが出納帳へまだ記入されていない伝票1件 */
export interface PurchaseMatrixPendingSlip {
  slipId: number;
  slipNo: number;
  customerName: string;
  plateNo: string;
  totalAmount: number;
  paymentMethod: 'CASH' | 'MONTHLY' | 'TRANSFER' | null;
  printedAt: string;
  version: number | null;
}

export interface PurchaseMatrixCellSlip {
  /** Original snapshot. A missing value must never use the legacy unit fallback. */
  recordedUnit?: string | null;
  entryId: number;
  slipId: number;
  slipNo: number;
  customerName: string;
  entryDate: string;
  paymentMethod: 'CASH' | 'MONTHLY' | 'TRANSFER' | null;
  netWeight: number;
  amount: number;
  unit: string;
}

export type PurchaseMatrixGranularity = 'day' | 'week' | 'month' | 'year';

/* ══════════ 顧客の取引履歴（伝票入力画面の浮動パネル） ══════════
 *
 * 後端は Jackson の non_null なので **null の欄は応答から丸ごと消える**。
 * だから任意欄は全部 optional にしてある（`?? ''` で受ける側が楽になる）。
 */

/** 履歴の明細 1 行 */
export interface CustomerHistoryItem {
  lineNo: number;
  productName: string;
  /** 伝票を切った時点の分類スナップショット（V12）。今のマスタではない */
  category?: string;
  netWeight?: number;
  /**
   * 単位のスナップショット（V40）。**記録が無い行は補わない** —— 旧表記の
   * 6,018 行は NULL のままで、kg と決めつけると重量が別単位と混ざる。
   */
  unit?: string;
  unitPrice?: number;
  amount: number;
}

/** 履歴の伝票 1 枚 */
export interface CustomerHistorySlip {
  /**
   * 一覧と展開の鍵。**必ず前置きを持つ**（'A:123' = 移行前 / 'P:456' = 現行）。
   * 2026-09-01 のアーカイブで伝票 id が振り直されたので、両側の id は平気で重なる。
   */
  key: string;
  source: 'ARCHIVE' | 'PUBLIC';
  id: number;
  slipNo: number;
  transactionDate: string;
  slipType: 'PURCHASE' | 'SALE';
  /** 'SAVED' 下書き / 'PRINTED' / 'LEDGER_CONFIRMED' / 'VOID' … */
  status?: string;
  paymentMethod?: string;
  /** 常に税込（仕入は内税・販売は外税だが、ここへ届く時点で税込） */
  totalAmount: number;
  taxAmount?: number;
  totalNetWeight?: number;
  operatorName?: string;
  remarks?: string;
  customerNameSnapshot?: string;
  plateNoSnapshot?: string;
  items: CustomerHistoryItem[];
}

/** 履歴の見出しに出す顧客（主档の現在の姿） */
export interface CustomerHistoryCustomer {
  id: number;
  name: string;
  nameKana?: string;
  plateNo?: string;
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  region?: string;
}

/** 後端が数えた通算。画面の絞り込み後の数とは別物（母数として見せる） */
export interface CustomerHistorySummaryTotals {
  settledCount: number;
  archivedCount: number;
  amount: number;
  netWeight: number;
  firstAt?: string;
  lastAt?: string;
}

export interface CustomerHistoryResponse {
  customer: CustomerHistoryCustomer;
  summary: CustomerHistorySummaryTotals;
  slips: CustomerHistorySlip[];
  /** true = 上限（cap）で切った。画面は「全部ではない」と言わなければならない */
  truncated: boolean;
}
