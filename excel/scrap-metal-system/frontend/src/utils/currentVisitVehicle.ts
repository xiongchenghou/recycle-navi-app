import type { Customer, SlipTabState } from '../types';
type VehicleFromMaster = NonNullable<SlipTabState['vehicleFromMaster']>;
/**
 * 選んだ客の主档にある車牌の詳細（地名・分類・かな）を、この来店の空欄へ入れる。
 *
 * 大王 Q-20261007-09（原話「只要候选客户列表，也就是我们选中的这个客户上有车牌详细，就带出」）で 10-02 の「法人一律不带」を外し、
 * 法人・個人とも、選んだ客の候補行が持つ値（＝その行に表示される 1 台）を使う。複数台あっても候補行に出ている 1 台だけで、
 * 候補行に値が無ければ入れない。
 * ただし 10-08 の問答カード（Q-20261008-17）で「車号が違っても入れる」は取り替えた: 本単の車号が空か主档と同じ（規範化後）のときだけ。
 *
 * 守るもの: 操作員がこの来店で入れた欄・消した欄（`visitPlateDetailEdits`）と、すでに入っている欄は触らない。
 * 🔴 `counterEvidence.requiresContact` では止めない（Q-20261008-17）。後端はこれを<b>法人すべて</b>に付ける（電話などの連絡先の扱いの印）ので、
 * ここで止めると法人の車牌詳細が一つも入らなかった（38 号の Cools）。車牌詳細の可否は候補行の値だけで決める。
 * 入れた欄には `vehicleFromMaster` の印を付ける（画面が淡く「取自客户档案」と出す）。
 */
/**
 * 客を選ぶ瞬間の「この来店」の状態。印（visitPlateDetailEdits）には、操作員がそれを付けたときの客の章（by）が付く。
 * 章の客と別の客を選ぶなら印を捨てる: 前の客で車牌詳細を「クリア」した印が、次の客の主档の回填まで止めてしまうため（Q-20261008-17）。
 * 同じ客を選び直したとき、章の無い印（この来店で手で決めた・客を選ぶ前の操作・故意の空欄）は守る（操作員が消した欄を勝手に戻さない）。
 */
export function visitForCustomerPick<T extends { customerId?: number | null; visitPlateDetailEdits?: SlipTabState['visitPlateDetailEdits'] }>(
  live: T, picked: { id?: number },
): T {
  const by = live.visitPlateDetailEdits?.by;
  // 章（by＝その印を付けたときの客）が在り、いま選ぶ客と違うときだけ捨てる。章の無い印（この来店で手で決めた・客を選ぶ前の操作）は守る
  return by !== undefined && by !== null && by !== picked.id ? { ...live, visitPlateDetailEdits: undefined } : live;
}

/**
 * 操作員が候補を手で押した: この客の車が欲しいという意思なので、消した欄の印より档案を優先する（大王 2026-11-07 の報告「车牌详细又挂不上去」）。
 * 空の欄のうち<b>実際に档案から入る欄</b>の印だけ外す。入っている欄・車号が合わず入らない欄・档案に値の無い欄の印は残す。
 * 🔴 入っている欄が档案と違えば別の車なので一項も戻さない（横浜＋档案の分類番号のような混ざった車牌を作らない）。
 * 証件の認人・受付の回填など自動の道はこれを通らず、{@link visitForCustomerPick} のまま印を守る。
 */
export function visitForCandidateClick<T extends Parameters<typeof currentVisitVehicle>[0]>(
  live: T, picked: NonNullable<Parameters<typeof currentVisitVehicle>[1]>,
): T {
  const visit = visitForCustomerPick(live, picked);
  const edits = visit.visitPlateDetailEdits;
  if (!edits) return visit;
  const differs = (own: string, master: string | null | undefined) => {
    const a = own.trim(); const b = master?.trim() ?? '';
    return a !== '' && b !== '' && a !== b;
  };
  if (differs(visit.pendingPlateRegion, picked.plateRegion) || differs(visit.pendingPlateClass, picked.plateClass)
    || differs(visit.pendingPlateKana, picked.plateKana)) return visit;
  const filled = currentVisitVehicle({ ...visit, visitPlateDetailEdits: undefined }, picked);
  const next = { ...edits };
  if (!visit.pendingPlateRegion && filled.pendingPlateRegion) delete next.region;
  if (!visit.pendingPlateClass && filled.pendingPlateClass) delete next.class;
  if (!visit.pendingPlateKana && filled.pendingPlateKana) delete next.kana;
  if (next.region === edits.region && next.class === edits.class && next.kana === edits.kana) return visit;
  return { ...visit, visitPlateDetailEdits: next.region || next.class || next.kana ? next : undefined };
}

/** 操作員が車牌詳細を直した／消した印を付ける。客が付いているときは、その客の章（by）を押す */
export function markVisitPlateEdit(
  prev: SlipTabState['visitPlateDetailEdits'],
  fields: ReadonlyArray<'region' | 'class' | 'kana'>,
  customerId: number | null | undefined,
): NonNullable<SlipTabState['visitPlateDetailEdits']> {
  const next: NonNullable<SlipTabState['visitPlateDetailEdits']> = { ...prev };
  for (const f of fields) next[f] = true;
  if (customerId !== undefined && customerId !== null) next.by = customerId;
  return next;
}

/** 車号の照合用。全角→半角、空白を除き、数字だけなら先頭の 0 を落とす（0038＝38）。全部 0 は照合できない＝空（「まだ入れていない」かどうかは {@link isTypedZeroPlate} で見る） */
export function normalizePlateNo(raw: string | null | undefined): string {
  const t = (raw ?? '').normalize('NFKC').replace(/\s+/g, '');
  return /^\d+$/.test(t) ? t.replace(/^0+/, '') : t;
}

/**
 * 受付へ渡す「履歴の車を押した」印（裁定 204・大王 2026-11-06 問答卡「先修错，两辆并列」）。
 * 認人のとき後端がこの印を見て、档案の主車を書き換えない（10-11 裁定 3 は手で直した値と客が iPad で直した値にだけ効く）。
 * 押した後に客・車号・詳細のどれかが変わっていれば渡さない。印の無い送信は受付の印を消す。
 */
export function historyCarDisplayMark(
  tab: Pick<SlipTabState, 'plateNo' | 'pendingPlateRegion' | 'pendingPlateClass' | 'pendingPlateKana' | 'chosenHistoryCar'> & { customerId?: number | null } | null | undefined,
): { customerId: number; plateNo: string; plateRegion: string; plateClass: string; plateKana: string } | undefined {
  const chosen = tab?.chosenHistoryCar;
  if (!tab || !chosen || chosen.customerId !== tab.customerId || chosen.region === undefined) return undefined;
  if (normalizePlateNo(chosen.plateNo) !== normalizePlateNo(tab.plateNo)) return undefined;
  if (chosen.region !== tab.pendingPlateRegion || chosen.plateClass !== tab.pendingPlateClass || chosen.kana !== tab.pendingPlateKana) return undefined;
  return { customerId: chosen.customerId, plateNo: tab.plateNo, plateRegion: chosen.region, plateClass: chosen.plateClass ?? '', plateKana: chosen.kana ?? '' };
}

/** 操作員が打った 0 号（車で来ていない・買い手の登記）。空（まだ入れていない）とは別物（大王 2026-11-06 問答卡「0 不换，空才补」） */
export function isTypedZeroPlate(raw: string | null | undefined): boolean {
  return /^0+$/.test((raw ?? '').normalize('NFKC').replace(/\s+/g, ''));
}

/**
 * 候補で車を押して選んだとき（大王 2026-11-04 問答卡）: 本単の車を一度空にしてから候補の車を入れる。
 * 車号欄に別の車号や前の車の詳細が残っていても、押した車だけになる（車号だけの車なら詳細は空）。
 */
export function forChosenCar<T extends Pick<SlipTabState, 'plateNo' | 'region' | 'pendingPlateRegion' | 'pendingPlateClass' | 'pendingPlateKana' | 'visitPlateDetailEdits'>>(tab: T): T {
  return { ...tab, plateNo: '', region: '', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', visitPlateDetailEdits: undefined };
}

/**
 * 車牌詳細の「完了」をこの客の档案へ書いてよいか（裁定 204・大王 2026-11-05「履歴の車はこの伝票だけ」）。
 * 档案の詳細は档案の車号の車のもの。別の車の詳細を書くと、次にその車号で来たとき別の車の地名が入る
 * （伝票保存時の空欄補完 backfillCustomerPlateDetails の「車号が違えば触らない」と同じ口径）。
 * 候補で押した履歴の車は、車号が档案と同じでも詳細が別の車なので書かない（印は同じ客・同じ車号の間だけ効く）。
 * 本単の車号が空・档案に車号が無いときは比べる車が無いので今まで通り（Q-27）。
 */
export function plateDetailsGoToMaster(
  visitPlateNo: string | null | undefined,
  masterPlateNo: string | null | undefined,
  customerId: number,
  chosenHistoryCar?: SlipTabState['chosenHistoryCar'],
): boolean {
  const visit = normalizePlateNo(visitPlateNo);
  if (chosenHistoryCar && chosenHistoryCar.customerId === customerId
    && normalizePlateNo(chosenHistoryCar.plateNo) === visit) return false;
  const master = normalizePlateNo(masterPlateNo);
  return visit === '' || master === '' || visit === master;
}

export function currentVisitVehicle(
  tab: Pick<SlipTabState, 'plateNo' | 'region' | 'pendingPlateRegion' | 'pendingPlateClass' | 'pendingPlateKana' | 'visitPlateDetailEdits'>,
  candidate?: Partial<Pick<Customer, 'id' | 'name' | 'plateNo' | 'corporate' | 'customerKind' | 'counterEvidence' | 'plateRegion' | 'plateClass' | 'plateKana'>>,
  /** 詳細が档案ではなく伝票の履歴から来た車（候補で車を押した等）。値は入れるが「顧客台帳から」の印は付けない */
  source?: { detailsFromSlip?: boolean },
) {
  const current: {
    plateNo: string; region?: string; pendingPlateRegion: string; pendingPlateClass: string; pendingPlateKana: string;
    vehicleFromMaster?: VehicleFromMaster;
  } = { plateNo: tab.plateNo, region: tab.region, pendingPlateRegion: tab.pendingPlateRegion,
    pendingPlateClass: tab.pendingPlateClass, pendingPlateKana: tab.pendingPlateKana };
  if (!candidate) return current;
  // 🔴 0 は打った値。客を選んでも車号も詳細も替えない（大王 2026-11-06。10-08 の「0 も空」を覆す）
  if (isTypedZeroPlate(tab.plateNo)) return current;
  // 🔴 車号が合うときだけ入れる（大王 2026-10-08 問答カード・10-07 Q-09 の「違っても入れる」を取り替え）。
  // 本単の車号が空、または規範化して主档と同じ（0038＝38）。違えば一項も入れない（別の車の詳細を本単の車へ付けない）。
  // 法人も個人も同じ。主档に車号が無い客は照合できないので入れない。
  const visitPlate = normalizePlateNo(tab.plateNo);
  // 候補行に車号が無い客は照合できない＝同じ車と言えない。本単の車号が空でも入れない（A の査読 2026-10-08）
  if (normalizePlateNo(candidate.plateNo) === '') return current;
  if (visitPlate !== '' && visitPlate !== normalizePlateNo(candidate.plateNo)) return current;
  // 車号框が空なら、候補行の車号を車号として回写する（大王 10-08「名前で選んでも 38 が入るように」）
  const candidatePlate = (candidate.plateNo ?? '').trim();
  if (visitPlate === '' && normalizePlateNo(candidatePlate) !== '') current.plateNo = candidatePlate;
  const edits = tab.visitPlateDetailEdits;
  const pick = (own: string, edited: boolean | undefined, master: string | undefined) =>
    own || (edited ? '' : master?.trim() || '');
  const region = pick(tab.pendingPlateRegion, edits?.region, candidate.plateRegion);
  const plateClass = pick(tab.pendingPlateClass, edits?.class, candidate.plateClass);
  const kana = pick(tab.pendingPlateKana, edits?.kana, candidate.plateKana);
  const flags: VehicleFromMaster = {};
  if (region && !tab.pendingPlateRegion) flags.region = true;
  if (plateClass && !tab.pendingPlateClass) flags.class = true;
  if (kana && !tab.pendingPlateKana) flags.kana = true;
  return { ...current, region, pendingPlateRegion: region, pendingPlateClass: plateClass, pendingPlateKana: kana,
    vehicleFromMaster: !source?.detailsFromSlip && Object.keys(flags).length > 0 ? flags : undefined };
}

type ManualPlateEdit = NonNullable<SlipTabState['manualPlateEdit']>;
type PlateEditTab = Pick<SlipTabState, 'customerId' | 'plateNo' | 'pendingPlateRegion' | 'pendingPlateClass' | 'pendingPlateKana'
  | 'visitPlateDetailEdits' | 'vehicleFromMaster' | 'manualPlateEdit'>;

/**
 * 今の客の「直す前の車」。無ければ今の車を控える。
 * 車号が空でも控える: 1 字目を打った後の 2 字目で、途中の「5」を直す前の車と取り違えないため。
 */
/**
 * 車号の照合用の鍵。全部 0 は {@link normalizePlateNo} では空になるが、0 は操作員が打った車（買い手の登記）なので '0' として数える
 * （大王 2026-11-06「0 不换」。手直し判定で 0 を空と取り違えると、0 へ打ち替えても客が留まるのに橙の一行が出ない）
 */
function plateKey(raw: string | null | undefined): string {
  return isTypedZeroPlate(raw) ? '0' : normalizePlateNo(raw);
}

function plateEditBase(tab: PlateEditTab): ManualPlateEdit | undefined {
  if (!tab.customerId) return undefined;
  if (tab.manualPlateEdit?.customerId === tab.customerId) return tab.manualPlateEdit;
  return {
    customerId: tab.customerId,
    plateNo: tab.plateNo,
    region: tab.pendingPlateRegion,
    plateClass: tab.pendingPlateClass,
    kana: tab.pendingPlateKana,
    visitPlateDetailEdits: tab.visitPlateDetailEdits,
    vehicleFromMaster: tab.vehicleFromMaster,
  };
}

/**
 * 客を掛けたまま車号の欄を打ち替えたとき（大王 2026-11-06 問答卡 A「客户留着，只改本单」）。
 * 客・支払方法は動かさない。別の番号は別の車なので詳細は空にし、档案から埋め戻させない。
 * 元の番号へ戻ったら直す前の車へ戻す。客が居ないときは何もしない。
 * 車号が空から打ち始めたときは手直しではない（詳細はそのままの車・一行も出さない）。その印として空の番号を控える。
 */
export function plateEditKeepingCustomer(tab: PlateEditTab, nextPlateNo: string): Partial<SlipTabState> {
  const base = plateEditBase(tab);
  if (!base) return {};
  if (!plateKey(base.plateNo)) return { manualPlateEdit: base };
  if (plateKey(nextPlateNo) === plateKey(base.plateNo)) {
    return {
      manualPlateEdit: undefined,
      pendingPlateRegion: base.region,
      pendingPlateClass: base.plateClass,
      pendingPlateKana: base.kana,
      visitPlateDetailEdits: base.visitPlateDetailEdits,
      vehicleFromMaster: base.vehicleFromMaster,
    };
  }
  return {
    manualPlateEdit: base,
    pendingPlateRegion: '',
    pendingPlateClass: '',
    pendingPlateKana: '',
    visitPlateDetailEdits: markVisitPlateEdit(undefined, ['region', 'class', 'kana'], tab.customerId),
    vehicleFromMaster: undefined,
  };
}

/** 元の番号へ戻り、詳細も档案のままなら「未保存」と言わない（別の番号の間は未確認） */
export function plateConfirmedAfterEdit(edit: Partial<SlipTabState>): boolean {
  const restored = 'manualPlateEdit' in edit && !edit.manualPlateEdit;
  return restored && !edit.visitPlateDetailEdits && Boolean(edit.pendingPlateRegion || edit.pendingPlateClass || edit.pendingPlateKana);
}

/** 車号の ✕（裁定 133: 車号だけ消す）。次に打った番号を別の車と分かるように、消す前の車だけ控える */
export function plateClearKeepingCustomer(tab: PlateEditTab): Partial<SlipTabState> {
  const base = plateEditBase(tab);
  return base ? { manualPlateEdit: base } : {};
}

/**
 * 「＋ 車を追加」で新しい車にしたとき（大王 2026-11-06 問答卡）: 元の車を控えて橙の一行「333→444 本伝票のみ」を出す。
 * 手で打ち替えたのと同じ印なので、車号欄で元の番号へ戻せば元の車の詳細が戻る。元の車が無い客は何も出さない。
 */
export function manualPlateEditForNewCar(
  customerId: number,
  from: { plateNo: string; plateRegion?: string | null; plateClass?: string | null; plateKana?: string | null } | null | undefined,
): SlipTabState['manualPlateEdit'] {
  if (!from || !normalizePlateNo(from.plateNo)) return undefined;
  return { customerId, plateNo: from.plateNo, region: from.plateRegion ?? '', plateClass: from.plateClass ?? '', kana: from.plateKana ?? '' };
}

/** 橙の一行に出す「元→今」。今の客の印で、今の番号が元と違うときだけ。番号が空のときは出さない */
export function manualPlateNotice(tab: Pick<SlipTabState, 'customerId' | 'plateNo' | 'manualPlateEdit'>): { from: string; to: string } | null {
  const mark = tab.manualPlateEdit;
  if (!mark || !tab.customerId || mark.customerId !== tab.customerId) return null;
  const now = plateKey(tab.plateNo);
  const from = plateKey(mark.plateNo);
  if (!now || !from || now === from) return null;
  return { from: mark.plateNo, to: tab.plateNo };
}

/** 档案の車号が今の番号へ変わったら、もう「この伝票だけ」ではない。印を残すかどうか */
export function manualPlateEditAfterMasterUpdate(
  mark: SlipTabState['manualPlateEdit'],
  masterPlateNo: string | null | undefined,
  visitPlateNo: string,
): SlipTabState['manualPlateEdit'] {
  return mark && normalizePlateNo(masterPlateNo) === normalizePlateNo(visitPlateNo) ? undefined : mark;
}

/**
 * 客が掛かったまま車号を打ち替えた後、候補で<b>別の</b>客へ移るところか。
 * 打ち替えただけでは客を外さなくなったので、移る瞬間に前の客の支払方法を持ち込まないための判定（裁定 17・213②）。
 * 同じ客を押し直すのは移動ではない。車号に触っていない切り替えは対象外（従来どおり）。
 */
export function plateEditSwitchesCustomer(
  tab: Pick<SlipTabState, 'customerId' | 'plateEditedUnderCustomerId'>, nextCustomerId: number,
): boolean {
  return tab.customerId != null && tab.plateEditedUnderCustomerId === tab.customerId && nextCustomerId !== tab.customerId;
}
