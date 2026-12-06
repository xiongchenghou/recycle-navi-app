import type { CounterSession } from '../api/counter';
import type { Customer, SlipTabState } from '../types';
import { currentDocumentChoice, parseIdentityResolution } from './counterIdentityResolution';
import { hasSeparateVisitor, separateVisitor, transactionNameChoice } from './counterSeparateVisitor';
import { hasTransactionProfileContext, transactionProfileContext, transactionProfileChoiceForTab, registeredFallbackForTab} from './counterTransactionProfile';

/** 生のOCRではなく、今回本人が確認した氏名だけを伝票の表示名へ。法人名は触らない。 */
export function confirmedCounterVisitName(session: CounterSession, tab: SlipTabState | undefined): string | null {
  if (!tab || session.receptionMode === 'CORPORATE_QUICK' || !session.profileConfirmedAt ||
      session.pcTabKey !== tab.id || (session.plateNo || '').trim() !== tab.plateNo.trim() ||
      !tab.customerId || session.customerId !== tab.customerId) return null;
  const resolution = parseIdentityResolution(session.identityResolution);
  if (session.partyConfirmedCustomerId !== tab.customerId &&
      !(resolution?.outcome === 'ONE' && resolution.customerId != null)) return null;
  try {
    const declared = JSON.parse(session.submittedJson || '{}').declared;
    if (!declared || declared.party === 'CORPORATE' || declared.registrationKind === 'CORPORATE') return null;
    return typeof declared.name === 'string' && declared.name.trim() ? declared.name.trim() : null;
  } catch { return null; }
}

function signatureRevision(session: CounterSession): { previousName: string; voidedAt: string } | null {
  // 🔴 受付行の派生欄だけを読む。PC の GET /counter/sessions/{id} は display を返さないので、
  //    displayJson から読むと本番では永久に null（2026-10-15 発見・#729 と同じ根）
  const mark = session.signatureRevision;
  if (!mark || typeof mark.previousName !== 'string' || typeof mark.voidedAt !== 'string' || !mark.voidedAt) return null;
  return { previousName: mark.previousName, voidedAt: mark.voidedAt };
}

/** 署名し直し 1 回ごとに変わる鍵（サーバが前の署名を無効にした時刻）。無ければ null */
export function counterSignatureRevisionKey(session: CounterSession): string | null {
  const mark = signatureRevision(session);
  return mark ? `${session.id}@${mark.voidedAt}` : null;
}

/**
 * 🔴 署名後に客が氏名を直して署名し直した便（2026-10-14・A 審査 条件⑤）。
 * 伝票の名前が<b>前に署名した氏名のまま</b>なら、新しく署名した氏名を返す（新しい署名に旧い名前を付けて刷らない）。
 * 操作員が別の名前にしていたらその選択は動かさない（null）—— 「別人?」の一声は呼ぶ側が出し直す。
 * 氏名が変わると認人の結果は空になるので {@link confirmedCounterVisitName} はこの便に名前を返さない。法人は触らない。
 */
export function resignedCounterVisitName(session: CounterSession, tab: SlipTabState | undefined): string | null {
  const mark = signatureRevision(session);
  if (!mark || !tab || session.receptionMode === 'CORPORATE_QUICK' || !session.signedAt ||
      session.pcTabKey !== tab.id || (session.plateNo || '').trim() !== tab.plateNo.trim()) return null;
  const key = (v: string | null | undefined) => (v || '').replace(/\s+/gu, '');
  try {
    const declared = JSON.parse(session.submittedJson || '{}').declared;
    if (!declared || declared.party === 'CORPORATE' || declared.registrationKind === 'CORPORATE') return null;
    const next = typeof declared.name === 'string' ? declared.name.trim() : '';
    if (!next || !key(mark.previousName) || key(next) === key(mark.previousName)) return null;
    return key(tab.customerName) === key(mark.previousName) ? next : null;
  } catch { return null; }
}

/**
 * 🔴 PC の操作員が明示的に選んだ顧客は、iPad の客が選んだ法人（partyConfirmedCustomerId）より優先する
 * （大王 2026-10-07 問答卡）。印がいま画面の顧客と一致している間だけ true（古い印・クリア後は無効）。
 * 同じ車号に「公司客户＋個人」が居る客で、どちらを選んでも法人名へ戻される事故（Q-20261007-06）の止め具。
 */
export function operatorPickOverridesParty(tab: Pick<SlipTabState, 'customerId' | 'operatorPickedCustomerId'> | undefined): boolean {
  return !!tab && tab.operatorPickedCustomerId != null && tab.operatorPickedCustomerId === tab.customerId;
}

/** 取り消し・期限切れで終わった受付（その認人はもう誰の根拠にもならない） */
export function counterSessionAbandoned(session: Pick<CounterSession, 'status'>): boolean {
  return session.status === 'CANCELLED' || session.status === 'EXPIRED';
}

/**
 * 🔴 受付を取り消したら、その受付の証件で認めたお客様を<b>タブから外す</b>か（大王 2026-10-15 草稿 v2 承認「不连累下一位客人」）。
 *
 * <p>本番 2026-10-15 16:08：車号を 6000 と打ち間違えた受付で中村様の証件が読まれ、タブに中村様が付いた。受付は取り消したが
 * タブには中村様が残り、16:23 に<b>同じタブ</b>で次の 6000 の客を受け付けたため、中村様の旧写しが自動で採用された。</p>
 *
 * <p>外すのは「この受付の認人で付いた客」だけ。操作員が自分で選んだ客（{@link operatorPickOverridesParty}）・
 * 保存済みの伝票・受け取り済み／伝票に結んだ受付・別のタブの受付は触らない。</p>
 */
export function counterCancelledRecognitionToRelease(
  session: CounterSession,
  tab: Pick<SlipTabState, 'id' | 'customerId' | 'operatorPickedCustomerId' | 'savedSlipId'> | undefined,
): boolean {
  if (!tab || !counterSessionAbandoned(session)) return false;
  if (session.pcTabKey !== tab.id || session.slipId != null || session.collectedAt) return false;
  if (tab.savedSlipId != null || tab.customerId == null || session.customerId == null) return false;
  if (tab.customerId !== session.customerId || operatorPickOverridesParty(tab)) return false;
  return true;
}

/** Only the server's unique document match may turn a plate-only tab into an existing customer. */
export function recognizedCounterCustomerId(
  session: CounterSession,
  tab: SlipTabState | undefined,
  activeSessionId: string | null,
): number | null {
  const resolution = parseIdentityResolution(session.identityResolution);
  // 🔴 取り消し・期限切れの受付の認人で、タブへ客を付け直さない（2026-10-15 車号 6000：消した名前が戻ってきた）
  if (counterSessionAbandoned(session)) return null;
  if (!tab || activeSessionId !== session.id || session.pcTabKey !== tab.id ||
      (session.plateNo || '').trim() !== tab.plateNo.trim() ||
      !session.customerId) return null;
  if (operatorPickOverridesParty(tab) && tab.customerId !== session.customerId) return null;
  if (session.partyConfirmedCustomerId === session.customerId) return session.customerId;
  if (tab.customerId != null || resolution?.outcome !== 'ONE' || resolution.customerId !== session.customerId) return null;
  return session.customerId;
}

/** The fetched master must still agree with the same tab and the verified server result. */
export function recognizedCounterCustomerPatch(
  session: CounterSession,
  tab: SlipTabState | undefined,
  activeSessionId: string | null,
  customer: Customer,
): Partial<SlipTabState> | null {
  if (recognizedCounterCustomerId(session, tab, activeSessionId) !== customer.id || !tab) return null;
  const sameName = (v: string) => v.replace(/\s+/gu, '');
  // An operator-entered different name or invoice must be resolved deliberately.
  const customerChoseParty = session.partyConfirmedCustomerId === customer.id;
  let confirmedName = '';
  if (session.profileConfirmedAt && session.submittedJson) {
    try {
      const name = JSON.parse(session.submittedJson)?.declared?.name;
      if (typeof name === 'string') confirmedName = name.trim();
    } catch { /* 不正な申告を認定根拠にしない。 */ }
  }
  const customerConfirmedName = confirmedName !== '' && sameName(tab.customerName) === sameName(confirmedName);
  if (tab.customerName && sameName(tab.customerName) !== sameName(customer.name) && !customerChoseParty && !customerConfirmedName) return null;
  if (tab.pendingInvoiceRegistration?.trim() &&
      tab.pendingInvoiceRegistration.trim() !== (customer.invoiceRegistration || '').trim()) return null;
  return {
    customerId: customer.id,
    // iPad／証件による認定で付いた顧客は「PC の明示選択」ではない（古い印を残さない）
    operatorPickedCustomerId: undefined,
    customerName: customerChoseParty ? customer.name : tab.customerName || customer.name,
    customerNameKana: customerChoseParty ? customer.nameKana || '' : tab.customerNameKana || customer.nameKana || '',
    customerIsSalesPartner: customer.isSalesPartner === true,
    customerHasSales: customer.hasSales === true,
    customerAddress: customer.address ?? null,
    customerInvoiceRegistration: customer.invoiceRegistration,
    customerInvoiceRegistrationStatus: customer.invoiceRegistrationStatus,
    customerInvoiceRegistrationVerifiedAt: customer.invoiceRegistrationVerifiedAt,
    customerInvoiceRegistrationVerificationSource: customer.invoiceRegistrationVerificationSource,
    // 名義の開関（裁定 171〔仮番〕）: 屋号・区分は届いたときだけ、この客のものとして控える
    ...(customer.tradeName !== undefined && customer.customerKind !== undefined
      ? { customerTradeName: customer.tradeName ?? null, customerStoredKind: customer.customerKind ?? null, customerSlipNameFor: customer.id }
      : {}),
    // The current vehicle and transaction settings belong to this visit, not the old master.
  };
}

/** 本次の手入力は証件照合とは別。服務端が確認・署名・収下した申告だけ新客保存へ渡す。 */
function collectedManualDeclaration(session: CounterSession, tab: SlipTabState): boolean {
  if (session.mode === 'SALE' || session.receptionMode === 'CORPORATE_QUICK' ||
      !['IN_PROGRESS', 'COMPLETED'].includes(session.status ?? '') ||
      !session.profileConfirmedAt || !session.signedAt || !session.collectedAt ||
      session.intakeId != null || session.identityConfirmedAt) return false;
  try {
    const submitted = JSON.parse(session.submittedJson || '{}');
    const source = submitted.declarationSource;
    const declared = submitted.declared;
    if (!source || !['MANUAL', 'MANUAL_REUSED', 'OPERATOR_TRANSCRIBED', 'NAME_SIGN'].includes(source.kind) ||
        (source.kind === 'MANUAL_REUSED' && !(typeof source.sessionId === 'string' && source.sessionId.trim())) ||
        submitted.idDocument != null || submitted.identityConfirmed === true ||
        !declared || declared.party === 'CORPORATE' || declared.registrationKind === 'CORPORATE') return false;
    // B2: 氏名と署名だけの便（銅なし・1 万円未満）は電話・住所を求めない —— 氏名だけで新客にしてよい
    const required = source.kind === 'NAME_SIGN' ? ['name'] : ['name', 'address', 'phone'];
    if (!required.every(field => typeof declared[field] === 'string' && declared[field].trim())) return false;
    return declared.name.replace(/\s+/gu, '') === tab.customerName.replace(/\s+/gu, '');
  } catch { return false; }
}

/** Only this tab's unresolved document state blocks formal save; editing the plate is not a new visit. */
export function counterDocumentChoiceBlocksSave(session: CounterSession, tab: SlipTabState): boolean {
  /* 大王 2026-10-12 A: 署名済みで選び直せない受付は「登録の氏名と住所で保存」の控えだけで通す（署名を伝票へ結ぶため）。
     受付・タブ・顧客・控えの氏名住所が同じときだけ */
  const fallback = registeredFallbackForTab(session, tab);
  if (fallback) return session.customerId !== tab.customerId || session.pcTabKey !== tab.id
    || tab.customerName !== fallback.name.value || tab.transactionAddress !== fallback.address.value;
  const context = transactionProfileContext(session);
  if (hasTransactionProfileContext(session) && !context) return true;
  if (context) {
    const choice = transactionProfileChoiceForTab(session,tab);
    return !context.ready || !context.signed || !context.collected || !choice || session.customerId !== tab.customerId || session.pcTabKey !== tab.id || session.plateNo !== tab.plateNo
      || (!!context.vehicle && (context.vehicle.plateNo !== tab.plateNo
        || context.vehicle.plateRegion !== (tab.pendingPlateRegion ?? '') || context.vehicle.plateClass !== (tab.pendingPlateClass ?? '') || context.vehicle.plateKana !== (tab.pendingPlateKana ?? '')))
      || tab.customerName !== choice.name.value || (tab.transactionAddress !== undefined && tab.transactionAddress !== choice.address.value);
  }
  if(hasSeparateVisitor(session)) return !separateVisitor(session) || !transactionNameChoice(session)
    || session.customerId!==tab.customerId || session.pcTabKey!==tab.id || session.plateNo!==tab.plateNo;
  if (session.mode === 'SALE' || tab.slipType === 'SALE' || session.receptionMode === 'CORPORATE_QUICK'
    || session.pcTabKey !== tab.id || (session.slipId != null && session.slipId !== tab.savedSlipId)
    || !Number.isSafeInteger(session.intakeId) || !session.intakeId || session.intakeId < 0) return false;
  const resolution = parseIdentityResolution(session.identityResolution);
  return !!currentDocumentChoice(resolution, session.intakeId) || resolution?.operatorChoiceRecheckRequired === true;
}

/** 客がまだ OCR で署名・収下を終えていない（待つしかない）受付 */
export function counterProfileChoiceWaitsForCustomer(session: CounterSession): boolean {
  const context = transactionProfileContext(session);
  return !!context && !context.ready && ['WAITING_SIGNATURE','WAITING_COLLECTION',null].includes(context.reason);
}

/** 🔴 大王 2026-10-14「阻挡营业…打印总是被挡」・10-10「宁可错了也不能挡营业」: 客が確認を終えた受付は、
 *  「订单姓名与地址」の一組が決まらなくても保存・印刷を止めない（画面の値で保存し、後端が SAVE_FALLBACK の控えで受ける） */
export function counterProfileChoiceSavesWithFallback(session: CounterSession): boolean {
  return !!transactionProfileContext(session) && !counterProfileChoiceWaitsForCustomer(session);
}

/** Keep an unfinished or contradictory counter identity as a draft, never auto-create a duplicate. */
export function counterIdentityNeedsDraft(session: CounterSession, tab: SlipTabState, legacyDeclined = false): boolean {
  if (hasTransactionProfileContext(session) || transactionProfileContext(session)) return counterDocumentChoiceBlocksSave(session,tab);
  if(hasSeparateVisitor(session)) return counterDocumentChoiceBlocksSave(session,tab);
  const resolution = parseIdentityResolution(session.identityResolution);
  if (session.pcTabKey !== tab.id || (session.plateNo || '').trim() !== tab.plateNo.trim()) return true;
  if (counterDocumentChoiceBlocksSave(session, tab)) return true;
  if (session.partyConfirmedCustomerId != null && session.partyConfirmedCustomerId === session.customerId) return false;
  if (session.partyProfileConfirmed) return true;
  if (resolution?.outcome === 'AMBIGUOUS') return true;
  if (resolution?.outcome === 'ONE') return !session.customerId || resolution.customerId !== session.customerId;
  if (session.customerId != null) return true;
  if (!resolution && collectedManualDeclaration(session, tab)) return false;
  /* 🔴 NOT_FOUND は客が iPad を終えるまで確定しない（1.3 独審 HOLD・0feb）。客が氏名を直せば
     ONE に変わるので、いま新客を作ると直した後に同じ人の控えが 2 つになる。
     終わった受付（送信・取消・期限切れ）の NOT_FOUND は初めての客として登録してよい。 */
  if (resolution?.outcome === 'NOT_FOUND') {
    // 🔴 同じ車号の以前のお客様が並んでいる間は新客を作らない（大王 2026-09-29）。「同じ方」か「別の方（新規登録）」を押す
    if (resolution.hints.length > 0 && !legacyDeclined) return true;
    return session.status !== 'COMPLETED' && session.status !== 'CANCELLED' && session.status !== 'EXPIRED';
  }
  return !resolution && session.status !== 'COMPLETED' && session.status !== 'CANCELLED';
}

/**
 * 証件で「この人」と確かめた受付（後端の ONE）なのに、タブでは別の顧客が選ばれているか。
 * 当たれば確かめた顧客の id、食い違いが無ければ null。
 *
 * <p>🔴 1.3 独審 HOLD（0feb）: 以前は顧客が空のタブしか受付を読み直さなかったので、
 * 証件で A と確かめた後に操作員が B を選ぶと検査が丸ごと飛んだ。後端の attachSlip が
 * 受付の客を B へ書き換え、署名も証件の写しも B に付く。同名なら氏名の食い違い表示も鳴らない。</p>
 *
 * <p>⚠️ 証件の裏付けが無い受付（操作員が先に選んで送った・NOT_FOUND・AMBIGUOUS）は別人の証拠にしない
 * —— 操作員が自分の選択を直すのは普通のこと。空のタブは {@link counterIdentityNeedsDraft} が見る。</p>
 */
export function counterVerifiedCustomerConflict(session: CounterSession, tab: SlipTabState): number | null {
  if(hasSeparateVisitor(session)) return session.customerId===tab.customerId ? null : session.customerId ?? null;
  if (tab.customerId == null) return null;
  if (session.partyConfirmedCustomerId != null) return tab.customerId === session.partyConfirmedCustomerId ? null : session.partyConfirmedCustomerId;
  if (session.partyProfileConfirmed) return null;
  const resolution = parseIdentityResolution(session.identityResolution);
  if (resolution?.outcome !== 'ONE' || resolution.customerId == null) return null;
  // 顧客統合は受付の customer_id を統合先へ移すが、JSON の id は旧いまま。どちらを選んでいても同じ人
  if (tab.customerId === resolution.customerId || tab.customerId === session.customerId) return null;
  return session.customerId ?? resolution.customerId;
}

/**
 * 「受け取る」で届いた受付の申告（ナンバー・法人の担当者・申告の連絡先）を、いまタブで選ばれている顧客へ
 * <b>書き戻してはいけない</b>か。いけないときは証件で確かめた人の顧客番号、書き戻してよければ null。
 *
 * <p>🔴 2026-09-25 本地 E2E ①: 証件で A と一意に確かめた受付（ONE）のタブで操作員が B を選んだまま
 * 「受け取る」を押すと、書き戻しは伝票の顧客 B へ走っていた —— A が iPad で申告した電話が B の主档の空欄へ入る。
 * 保存は HOLD で止まるが、主档へ入った電話は戻らない。#268 以後は、B が次に来て証件が B に当たると
 * iPad が A の電話を B に見せる。</p>
 *
 * <p>判断は保存の HOLD と同じ {@link counterVerifiedCustomerConflict}（ONE だけを別人の証拠にする・
 * 統合の追従・先に選んで送った受付／NOT_FOUND／AMBIGUOUS は操作員の選択どおり）。</p>
 *
 * <p>⚠️ {@link counterSessionAppliesToSlip} は<b>掛けない</b>。あれは「この伝票へ結び付くか」の判断で、
 * 書き戻しは結び付きと関係なく<b>今のタブの顧客の主档</b>へ行く。収下できる受付ではほぼ真で、偽になるのは
 * 端（クリア前の伝票へ結ばれた受付を収下した・収下の間際に取消／期限切れになった）だけ —— 掛けても
 * そこで<b>門が緩む</b>だけになる。後端の門（{@code /declared-fields}・{@code /plate-details} の
 * {@code counterSessionId}）も受付の状態を見ない。</p>
 */
export function counterCollectedWriteConflict(session: CounterSession, tab: SlipTabState | undefined): number | null {
  return tab ? counterVerifiedCustomerConflict(session, tab) : null;
}

/**
 * この受付が、いまタブで保存しようとしている伝票に<b>まだ結び付き得るか</b>。
 * 結び付き得ない受付は、この伝票の身元について何も言わない（別人扱いも、下書きへの足止めも、自動の紐付けもしない）。
 *
 * <p>🔴 タブを「クリア」して次の客を打っても、受付条は閉じるまで前の客の受付を指したまま
 * （doReset は収下の控え {@code collectedCounterSessionIdRef} だけを空にする）。
 * それを読むと、前の客の証件で次の客の保存が止まる。</p>
 *
 * <p>結び付くのは attachSlip が受け付ける受付だけ —— 収下済みで IN_PROGRESS / COMPLETED、
 * しかも前端がこの伝票の番として覚えている物（{@code collectedSessionId}）。
 * まだ収下していない生きた受付は、この後この伝票へ結ばれるので数える。</p>
 */
/**
 * 🔴 P0（2026-10-07）: 収下は済んだが「どの受付を収下したか」の覚え（{@code collectedCounterSessionIdRef}）が無いとき、
 * サーバーの事実だけから<b>この伝票の番の受付</b>を取り戻してよいか。
 *
 * <p>伝票↔受付の結び付け（attach-slip）を送るのは前端だけで、しかもこの覚えが有るときだけ。覚えは組件の内存にしか無く、
 * 再読込・別の受付が先に占有（handleCounterCollected が即 reject）・タブの再描画で空になる。空のまま保存すると
 * 「収下済みだが覚えが無い」で受付を数えず、<b>例外もなく伝票だけが保存・印刷され、署名の無い紙が出る</b>
 * （本番 62064・62066・62067・62068…）。</p>
 *
 * <p>取り戻してよいのは、この受付が<b>このタブ・同じ顧客・同じ車号</b>のもので、署名済み・収下済み・まだどの伝票にも
 * 結ばれていない（または<b>この伝票</b>に結ばれている）ときだけ。タブをクリアした後（{@code counterResetAt} が収下より新しい）の
 * 前の客の受付は取り戻さない（クリアで覚えを捨てるのは、前の客の署名を次の客の伝票へ付けないための設計）。</p>
 */
export function counterCollectedPointerRecoverable(session: CounterSession, tab: SlipTabState, discarded: boolean,
  pointer: string | null = null): boolean {
  if (discarded || session.mode === 'SALE') return false;
  // 覚えが既に別の有効な受付を指しているなら、それを顶き替えない（空のときだけ取り戻す）
  if (pointer != null && pointer !== session.id) return false;
  if (!session.collectedAt || !session.signedAt) return false;
  if (!['IN_PROGRESS', 'COMPLETED'].includes(session.status ?? '')) return false;
  // 顧客が未確定のタブ（新しいお客様・受付が後から顧客を確定した）でも取り戻す。選ばれているなら同じ顧客だけ
  if (session.pcTabKey !== tab.id || (tab.customerId != null && session.customerId !== tab.customerId)) return false;
  if ((session.plateNo || '').trim() !== tab.plateNo.trim()) return false;
  // 既に伝票へ結ばれている（自分の伝票でも）なら結び付けは済んでいる。取り戻す必要が無く、後処理を二重に流さない
  if (session.slipId != null) return false;
  if (tab.counterResetAt != null) {
    // 解析できない時刻は「クリアより前ではない」と言い切れない＝取り戻さない（fail-closed）
    const collectedAt = Date.parse(session.collectedAt);
    if (!Number.isFinite(collectedAt) || collectedAt < tab.counterResetAt) return false;
  }
  return true;
}

export function counterSessionAppliesToSlip(session: CounterSession, tab: SlipTabState,
  collectedSessionId: string | null): boolean {
  // 取消は内容を捨てた・期限切れは収下済みでも自動では結ばない（attachSlip が断る）
  if (session.status === 'CANCELLED' || session.status === 'EXPIRED') return false;
  // 既に別の伝票（クリア前の伝票を含む）へ結び付いている
  if (session.slipId != null && session.slipId !== tab.savedSlipId) return false;
  // 収下は済んだが、この伝票の番として覚えている受付ではない（クリア・再読込で控えが消えた）
  if (session.collectedAt && session.id !== collectedSessionId) return false;
  return true;
}

/**
 * 保存で名乗る受付（G6・BOARD #35・2026-09-26）。後端はこの受付が<b>証件で一意に確かめた人</b>と
 * 伝票の顧客が違えば 409 {@code COUNTER_IDENTITY_MISMATCH} で保存を断る（前端の HOLD と同じ判断を後端でも）。
 * この伝票へ結び付き得ない受付は名乗らない —— 無関係な受付で保存を止めない。
 */
export function counterSessionIdForSave(session: CounterSession | null, tab: SlipTabState,
  collectedSessionId: string | null): string | undefined {
  if (!session) return undefined;
  if (session.id === collectedSessionId && counterCollectedProfileBelongsToTab(session, tab)) return session.id;
  return counterSessionAppliesToSlip(session, tab, collectedSessionId) ? session.id : undefined;
}

/** The dedicated, owned receipt can rebuild a lost local collection pointer; never infer it from a generic completed row. */
export function counterCollectedProfileBelongsToTab(session: CounterSession, tab: SlipTabState): boolean {
  const context = transactionProfileContext(session);
  if (!hasTransactionProfileContext(session) || !context?.vehicle || !context.ready || !context.signed || !context.collected
    || !context.canReselect || context.reason !== null || !session.signedAt || !session.collectedAt
    || !['IN_PROGRESS','COMPLETED'].includes(session.status ?? '') || session.pcTabKey !== tab.id
    || !tab.customerId || session.customerId !== tab.customerId
    || (session.plateNo || '').trim() !== tab.plateNo.trim()) return false;
  const vehicle = context.vehicle;
  if (vehicle.plateNo !== tab.plateNo.trim() || vehicle.plateRegion !== (tab.pendingPlateRegion || '').trim()
    || vehicle.plateClass !== (tab.pendingPlateClass || '').trim() || vehicle.plateKana !== (tab.pendingPlateKana || '').trim()) return false;
  return tab.savedSlipId == null ? context.slipId == null
    : context.slipId === tab.savedSlipId && context.expectedSlipVersion === tab.savedSlipVersion;
}

/**
 * 受付を下書きへ回すときに操作員へ言う理由の i18n キー（A 独審 #265・2026-09-25）。
 *
 * <p>🔴 NOT_FOUND＋受付未完成で「車号の候補から選んで」と言ってはいけない。初めての客には選べる人が
 * 居ないうえ、同じ車号（0〜9999・撞号は普通）の別人を選ばせる —— NOT_FOUND で選んだ人は前後端とも
 * 止めないので、新客の署名と写しが別人に付く。本番の証件控えはまだ 5 件で、開業日はこれが主経路。
 * 出口は 2 つ: 初めての方は iPad で送信し終えてから保存（新規登録）／登録済みの方（転居等）は氏名を確かめて選ぶ。</p>
 */
export function counterIdentityDraftMessageKey(session: CounterSession, legacyDeclined = false):
  'slip.customerIdentity.counterFirstVisitPending' | 'slip.customerIdentity.counterCheck' | 'slip.customerIdentity.counterLegacyPick' {
  const resolution = parseIdentityResolution(session.identityResolution);
  if (resolution?.outcome === 'NOT_FOUND' && resolution.hints.length > 0 && !legacyDeclined) return 'slip.customerIdentity.counterLegacyPick';
  return resolution?.outcome === 'NOT_FOUND'
    ? 'slip.customerIdentity.counterFirstVisitPending'
    : 'slip.customerIdentity.counterCheck';
}

/**
 * 受付が消えていた（404）か（A 独審 #265）。消えた受付は二度とこの伝票へ結び付かないので、
 * 「受付が無い」と同じに扱って保存を進める。通信の失敗・500 は読めなかっただけなので止める側。
 */
export function isCounterSessionGone(err: unknown): boolean {
  return (err as { response?: { status?: number } } | null | undefined)?.response?.status === 404;
}

/**
 * 🔴 UX-023（2026-11-15 本番 単 64757）: 受付が指すお客様が消えている（削除・統合）と分かった「受付 × お客様」の帳簿。
 *
 * <p>受付の読みは 1.5 秒ごとに来て、そのたびに受付が指すお客様を読みに行く。開単頁でお客様を削除した直後は
 * 受付がまだ旧い番号を指しているので、覚えないと 404 を黙って捨てて 1 分に 10 回読み直していた。</p>
 *
 * <p>知らせるのは初めて知ったときだけ（{@link mark} が true）。受付が別のお客様を指し直せば別の鍵なので、
 * その人はふつうに読む（営業は止めない）。</p>
 */
export function createCounterCustomerGoneLedger() {
  const gone = new Set<string>();
  const key = (sessionId: string, customerId: number) => `${sessionId}:${customerId}`;
  return {
    has: (sessionId: string, customerId: number): boolean => gone.has(key(sessionId, customerId)),
    /** 覚える。初めてなら true（＝画面で一度だけ言う） */
    mark: (sessionId: string, customerId: number): boolean => {
      const k = key(sessionId, customerId);
      if (gone.has(k)) return false;
      gone.add(k);
      return true;
    },
  };
}

/** An explicit company choice may change the transaction party; tell the PC operator. */
export function counterCompanySwitchNotice(session: CounterSession, tab: SlipTabState | undefined, target: { id?: number; name: string }): { from: string; to: string } | null {
  if (!tab || session.pcTabKey !== tab.id || (session.plateNo || '').trim() !== tab.plateNo.trim() || !session.partyProfileConfirmed) return null;
  try {
    const declared = JSON.parse(session.submittedJson || '{}').declared;
    if (declared?.party !== 'CORPORATE') return null;
  } catch { return null; }
  if (!tab.customerName?.trim() || !target.name.trim()) return null;
  if (tab.customerId === target.id && tab.customerName === target.name) return null;
  return { from: tab.customerName, to: target.name };
}
