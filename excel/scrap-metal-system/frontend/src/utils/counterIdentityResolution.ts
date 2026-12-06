import type { TranslationKey } from '../i18n/types';
/**
 * 証件から控えを引き当てた結果を、PC の受付条が読める形へ（便1・V114）。
 *
 * <p>後端は JSON 文字列で寄越す。<b>判断はここ 1 か所</b>に置く ——
 * 画面で `JSON.parse` を散らすと、壊れた値が来た日に受付条ごと落ちる。</p>
 */

export type IdentityOutcome = 'ONE' | 'AMBIGUOUS' | 'NOT_FOUND';
export interface PendingDocumentChoice {
  state: 'NEEDS_CHOICE';
  intakeId: number;
  intakeSha256: string;
  reason: string;
}

export interface IdentityResolution {
  outcome: IdentityOutcome;
  customerId?: number;
  candidates: number[];
  hints: number[];
  reason: string;
  /**
   * 操作員が手で選んでいた顧客（④・0 の決定 2026-09-27）。手選びの受付でも照合は走り、結果にこの印が付く。
   * 自動転記はこの印を見て写さない（09-27 裁定「手選びへ広げない」）。
   */
  pickedCustomerId?: number;
  documentResolution?: PendingDocumentChoice;
  /** 現在の証件で操作員が明示確認できる候補。全照合候補とは別。 */
  operatorChoiceCandidateIds?: number[];
  operatorChoiceRecheckRequired?: boolean;
  /** 「車号＋証件の姓」で機械が一意に認定した（basis=PLATE_SURNAME・Q-20261008-01）。印は<b>その証件</b>（autoIntakeId）にだけ効く */
  plateSurnameAuto?: true;
  autoIntakeId?: number;
  /** 取消（「別の人」）が証件の版を照らすための sha256（サーバーが現在の版と突き合わせる） */
  autoIntakeSha256?: string;
}

/**
 * 壊れていても落ちない。読めなければ null（＝「まだ引き当てていない」と同じ扱い）。
 *
 * <p>⚠️ 知らない outcome は null へ倒す —— 値が化けた便で
 * 「1 件に決まった」と画面が言うと、操作員は確かめずに進んでしまう。</p>
 */
export function parseIdentityResolution(raw: string | null | undefined): IdentityResolution | null {
  if (!raw || !raw.trim()) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const outcome = o['outcome'];
    if (outcome !== 'ONE' && outcome !== 'AMBIGUOUS' && outcome !== 'NOT_FOUND') return null;
    const nums = (v: unknown): number[] =>
      Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
    const customerId = typeof o['customerId'] === 'number' ? o['customerId'] : undefined;
    const doc = o['documentResolution'] as Record<string, unknown> | null;
    const documentResolution: PendingDocumentChoice | undefined = doc?.state === 'NEEDS_CHOICE'
      && Number.isSafeInteger(doc.intakeId) && (doc.intakeId as number) > 0
      && typeof doc.intakeSha256 === 'string' && /^[0-9a-f]{64}$/.test(doc.intakeSha256)
      ? { state: 'NEEDS_CHOICE', intakeId: doc.intakeId as number, intakeSha256: doc.intakeSha256,
        reason: typeof doc.reason === 'string' ? doc.reason : '' } : undefined;
    const plateSurnameAuto = outcome === 'ONE' && doc?.state === 'EXISTING' && doc.basis === 'PLATE_SURNAME'
      && Number.isSafeInteger(doc.intakeId) && (doc.intakeId as number) > 0;
    return {
      outcome,
      customerId,
      candidates: nums(o['candidates']),
      hints: nums(o['hints']),
      reason: typeof o['reason'] === 'string' ? o['reason'] : '',
      pickedCustomerId: typeof o['pickedCustomerId'] === 'number' ? o['pickedCustomerId'] : undefined,
      ...(o['operatorChoiceRecheckRequired'] === true ? { operatorChoiceRecheckRequired: true } : {}),
      ...(plateSurnameAuto ? { plateSurnameAuto: true as const, autoIntakeId: doc!.intakeId as number,
        ...(typeof doc!.intakeSha256 === 'string' && /^[0-9a-f]{64}$/.test(doc!.intakeSha256) ? { autoIntakeSha256: doc!.intakeSha256 } : {}) } : {}),
      ...(documentResolution ? { documentResolution, operatorChoiceCandidateIds: [...new Set(nums(o['operatorChoiceCandidateIds'])
        .filter(id => Number.isSafeInteger(id) && id > 0))] } : {}),
    };
  } catch {
    return null;
  }
}

/** 受付条に出す一言。null = 何も出さない（引き当てていない便） */
export function currentDocumentChoice(r: IdentityResolution | null, intakeId: number | null | undefined): PendingDocumentChoice | null {
  return r?.documentResolution && r.documentResolution.intakeId === intakeId ? r.documentResolution : null;
}

export function documentChoiceCandidateIds(r: IdentityResolution | null, intakeId: number | null | undefined): number[] {
  if (!currentDocumentChoice(r, intakeId)) return [];
  const ids = r?.operatorChoiceCandidateIds ?? [];
  const picked = r?.pickedCustomerId;
  return (picked != null && ids.includes(picked) ? [picked, ...ids.filter(id => id !== picked)] : ids).slice(0, AMBIGUOUS_CANDIDATES_SHOWN);
}

export type BannerT = (key: TranslationKey, params?: Record<string, string | number>) => string;

export function identityBanner(r: IdentityResolution | null, intakeId?: number | null, t?: BannerT, awaitingPcCompany = false): {
  tone: 'ok' | 'ask' | 'none';
  text: string;
} | null {
  /* 文言は t があれば i18n（中国語の画面に日本語を出さない・Q-20261008-11）。無ければ従来の日本語。reason は後端の文言で、そのまま添える */
  const say = (key: TranslationKey, ja: string, params: Record<string, string | number> = {}) => (t ? t(key, params) : ja);
  /* 🔴 客が OCR で「法人」を選んで会社を待っている（後端の awaitingPcCompany・2026-10-10 P0）。
     ここで「候補から選ばず」と言うと操作員は会社を選ばず止まる（それが死路だった）。顧客欄で会社を選べば先へ進むと言う */
  if (awaitingPcCompany) {
    return { tone: 'ask', text: say('slip.counterCompany.awaiting', 'お客様が OCR で「法人」を選び、会社を待っています。顧客欄で会社を選ぶか、新しい会社なら車号と会社名を入れて「顧客登録」を押すと、そのまま先へ進めます（証明書の読み直しは不要）。') };
  }
  if (!r) return null;
  const pending = currentDocumentChoice(r, intakeId);
  if (pending) return { tone: 'ask', text: pending.reason };
  /* 手選びの受付（④）。操作員はもう人を選んでいるので、言うのは「同じ方か・違う方か」だけ。
     当たらない・複数は黙る（控えが無い老客で毎回「見つかりませんでした」と出ると、ただの雑音になる） */
  if (r.pickedCustomerId != null) {
    if (r.outcome !== 'ONE' || r.customerId == null) return null;
    return r.customerId === r.pickedCustomerId
      ? { tone: 'ok', text: say('identityBanner.sameAsPicked', `証明書でも同じ方でした（${r.reason}）`, { reason: r.reason }) }
      : { tone: 'ask', text: say('identityBanner.differsFromPicked', `選んだお客様と証明書の方が違います（${r.reason}）`, { reason: r.reason }) };
  }
  if (r.outcome === 'ONE') {
    if (r.plateSurnameAuto && r.autoIntakeId === intakeId) {
      return { tone: 'ok', text: say('identityBanner.plateSurnameAuto', `車号＋姓で自動認定しました。違う方なら「別の人」を押してください（${r.reason}）`, { reason: r.reason }) };
    }
    // 🔴 <b>なぜこの人に決めたか</b>を書く（裁定）。黙って名前が変わると、
    //    操作員は「誰が決めたのか」が判らないまま先へ進む
    return { tone: 'ok', text: say('identityBanner.resolved', `証明書から引き当てました（${r.reason}）`, { reason: r.reason }) };
  }
  if (r.outcome === 'NOT_FOUND' && r.hints.length > 0) {
    // 🔴 同じ車号の以前のお客様（姓だけ・証件未登録）が居る（大王 2026-09-29）。黙って新しい顧客を作らない
    return { tone: 'ask', text: say('identityBanner.legacyHint', `以前のお客様に同じ方がいるかもしれません。同じ方なら押してください（${r.reason}）`, { reason: r.reason }) };
  }
  if (r.outcome === 'AMBIGUOUS') {
    if (r.candidates.length === 0) {
      return {
        tone: 'ask',
        text: say('identityBanner.noCandidates', `照合候補がありません。候補から選ばず、必要情報を確認してください（${r.reason}）`, { reason: r.reason }),
      };
    }
    return { tone: 'ask', text: say('identityBanner.candidates', `候補が ${r.candidates.length} 人います。どなたか選んでください（${r.reason}）`, { count: r.candidates.length, reason: r.reason }) };
  }
  return { tone: 'none', text: say('identityBanner.notFound', `控えに見つかりませんでした（${r.reason}）`, { reason: r.reason }) };
}

/** 受付条に並べる候補の上限。控えの重複は 2〜3 件が普通で、これを超えるなら顧客欄で探すほうが早い */
export const AMBIGUOUS_CANDIDATES_SHOWN = 5;

/**
 * 「候補が N 人います。どなたか選んでください」のとき、<b>その N 人</b>を受付条に並べるための顧客番号
 * （大王 2026-09-29「好多好多客户都是这样…我怎么处理啊」）。並べない便は空配列。
 *
 * <p>🔴 それまで帯は人数しか言わず、誰なのかを画面のどこにも出していなかった —— 操作員は「選べ」と
 * 言われても選ぶ相手が判らず、保存は下書きへ回り続けた（`counterIdentityNeedsDraft` の AMBIGUOUS）。
 * 本番で多いのは<b>同じ人の控えが 2 件の顧客に分かれている</b>形（証件の人を別の顧客として作った）。</p>
 *
 * <p>⚠️ 機械は 1 人を選ばない（09-25 裁定「多人一致なら出さない」）。並べるだけで、押すのは人。
 * 手選びの受付（pickedCustomerId）は操作員がもう選んでいるので並べない（`identityBanner` と同じ）。</p>
 */
export function ambiguousCandidateIds(r: IdentityResolution | null): number[] {
  if (!r || r.documentResolution || r.outcome !== 'AMBIGUOUS' || r.pickedCustomerId != null) return [];
  return [...new Set(r.candidates)].slice(0, AMBIGUOUS_CANDIDATES_SHOWN);
}

/**
 * 証件で誰にも当たらなかった（NOT_FOUND）とき、同じ車号の<b>以前のお客様</b>（Excel 時代・姓だけ・証件未登録）の顧客番号
 * （大王 2026-09-29 問答卡「PC 上点一下确认」）。
 * 🔴 2026-10-22 から後端は `hints` を書かない（大王「没扫过证件、没证件图片的人登记时不要再弹出来干扰」）。
 * ここは、それより前に書かれた受付の行（hints 入り）のためだけに残す。
 *
 * <p>押された人へ伝票を付け、保存で主档を証件の全名・住所・生年月日へ補う（`CounterIdAutoTranscribeService`）。
 * 押さずに「別の方（新規登録）」を選べば従来どおり新しい顧客になる。機械は結び付けない。</p>
 */
export function legacyCandidateIds(r: IdentityResolution | null): number[] {
  if (!r || r.documentResolution || r.outcome !== 'NOT_FOUND' || r.pickedCustomerId != null) return [];
  return [...new Set(r.hints)].slice(0, AMBIGUOUS_CANDIDATES_SHOWN);
}

const nameKey = (v: string | null | undefined) => (v ?? '').normalize('NFKC').replace(/\s+/gu, '');

/**
 * 以前のお客様（姓だけ）を選んだタブで、伝票の氏名を<b>客が iPad で確かめた全名</b>へ替えるか（大王 2026-09-29「直接给他覆盖成它的新名称」）。
 * 替えるなら全名、替えないなら null。
 *
 * <p>条件: 証件で誰にも当たらず（NOT_FOUND）、タブの顧客が手選びの人か並べた以前のお客様、
 * 全名がタブの氏名で<b>始まり</b>、しかも長い（後端 `legacyNameCompatible` と同じ前方一致。林≠小林）。</p>
 */
export function legacyUpgradeName(r: IdentityResolution | null, tabCustomerId: number | null | undefined,
  tabCustomerName: string | null | undefined, declaredName: string | null | undefined): string | null {
  if (!r || r.outcome !== 'NOT_FOUND' || tabCustomerId == null || !declaredName) return null;
  if (r.pickedCustomerId !== tabCustomerId && !r.hints.includes(tabCustomerId)) return null;
  const current = nameKey(tabCustomerName);
  const full = nameKey(declaredName);
  return current && full.length > current.length && full.startsWith(current) ? declaredName.trim() : null;
}

/** 「別の人」の入力に要る物。無ければ null（釦を出さない） */
export interface UndoAutoRecognitionTarget { customerId: number; intakeId: number; intakeSha256: string }

/**
 * 「車号＋姓で自動認定」を取り消せる受付か（Q-20261008-01）。署名・同意・受け取り・伝票結び付けの前だけ。
 * サーバーも同じ条件で 409 を返す —— ここは「押せない釦を出さない」ための前判断で、権限の砦ではない。
 */
export function canUndoAutoRecognition(
  session: { status?: string; intakeId?: number | null; customerId?: number | null; signedAt?: string | null; collectedAt?: string | null; slipId?: number | null } | null | undefined,
  r: IdentityResolution | null,
): UndoAutoRecognitionTarget | null {
  if (!session || !r || !r.plateSurnameAuto || r.pickedCustomerId != null || r.outcome !== 'ONE') return null;
  if (session.status !== 'IN_PROGRESS' || session.signedAt || session.collectedAt || session.slipId != null) return null;
  if (r.customerId == null || session.customerId !== r.customerId) return null;
  if (r.autoIntakeId == null || session.intakeId !== r.autoIntakeId || !r.autoIntakeSha256) return null;
  return { customerId: r.customerId, intakeId: r.autoIntakeId, intakeSha256: r.autoIntakeSha256 };
}
