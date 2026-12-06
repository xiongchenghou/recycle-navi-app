import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ntaApi,
  ntaErrorFace,
  type CompanyCandidate,
  type CompanySearchItem,
  type CompanySearchKnown,
  type CompanySearchResult,
  type CorporationHit,
  type LegalPosition,
  type RegistrationStatus,
} from '../../api/nta';
import {
  invoiceVerificationPatch,
  normalizeInvoiceRegistration,
  ntaRowPickable,
  ntaRowUse,
  type NtaRowUse,
  registrationStatusFace,
  stripLegacyInvoiceFromName,
  validateInvoiceRegistration,
  hasValidInvoiceCheckDigit,
  type RegistrationFace,
} from '../../utils/invoiceRegistration';
import {
  PAGE_SIZE,
  PLACE_CHIPS_MAX,
  PLACE_STRIP_MIN,
  autoAdvance,
  compareKey,
  displayName,
  homePlaceOf,
  inPath,
  itemAddress,
  itemNumber,
  itemPlace,
  kindChar,
  kindOptions,
  nameRank,
  nearness,
  pageButtons,
  pageOf,
  parseLegalName,
  passesKinds,
  passesRegOnly,
  placeOptions,
  rankItems,
  type ParsedName,
  type RegState,
} from '../../utils/companySearch';
import { useI18n } from '../../i18n/useI18n';
import { PREFECTURES, prefectureCodeOf } from '../../utils/prefecture';
import { applyPatch, applyRows, type ApplyField, type ApplyRow } from '../../utils/companyApply';
import { Alert, Button, Modal, Spinner } from '../ui';
import SelectField from '../ui/SelectField';

/**
 * 「国税庁で登録番号を調べて、客の番号として記録する」全画面（大王 2026-10-16 草稿 v7 承認）。
 *
 * <p>大王 10-16: 客は株／有・前株／後株をよく言い違えるが、会社の県・市・区は分かっている。だから会社を決めるのは
 * <b>会社名の本体＋場所</b>だけ。v3 の「種類の札・名称の一致の仕方・並べ替え・左の絞り込み・表示件数」は全部やめた。</p>
 * <ul>
 *   <li>開いた直後に開単のお名前で 1 回だけ自動でしらべる（後端が種類を外して本体で引く）。以後は「しらべる」/ Enter だけ
 *     （規約・操作者 10 回/分。打つたびに検索しない）</li>
 *   <li>並びは全自動: 閉鎖は最後 → 本体が同じ → 旧名称 → 含む、同じ組の中は客の住所に近い順 → 登録済み → 客の言った種類</li>
 *   <li>5 件をこえたときだけ、一覧の上に県の釦を平らに並べる（件数つき・客の県が緑で先頭・8 つをこえたら「ほか N か所」）。
 *     県を押すと市、市を押すと区が出る。どこで止めてもいい。<b>住所は打たせない</b>（大王 v5 評論）。国税庁へは聞き直さない</li>
 *   <li>10-17 大王: 場所の釦の上に<b>種類の釦</b>（前株・後株・前有・後有・前合・後合 … 件数つき・客の言った種類が緑で先頭）。
 *     押すまで何も落とさない（10-16 の既定のまま）。複数押せる。件数は場所で絞った後、場所の件数は種類で絞った後</li>
 *   <li>最上段の緑の帯は「本店のお客さまが使っている番号」（国税庁で登録済みと確かめたもの）</li>
 *   <li>「この番号を使う」→ その場で確認カード。<b>客の名前を替えるは既定で勾なし</b>。住所は空のときだけ既定で勾</li>
 *   <li>🔴 10-23 大王「写清楚＋不印假号」: 法人番号はあるがインボイス未登録・失効・閉鎖の行は<b>使う釦を出さず、理由だけ書く</b>
 *     （旧「未登録のまま使う／閉鎖のまま使う」は廃止。T＋法人番号は国税庁に無い番号で、伝票の宛名に刷られていた）。
 *     客が言い張る番号は手入力で記録できる（Q-07「客户坚持就让这么记录」・VERIFIED_NOT_FOUND・伝票には刷らない）</li>
 *   <li>個人事業主は名前で引けない。国税庁に無ければ T 番号の欄を黄色にしてそこへ游標を置く。国税庁に無くても 1 回で記録する</li>
 * </ul>
 * <p>インボイスの登録状況は表示中の頁の分だけ 10 件ずつ照会し、番号ごとに覚える（頁を戻っても引き直さない）。</p>
 */

export interface PickMeta {
  source: 'nta' | 'manual';
  corporation?: CorporationHit;
  status: RegistrationFace;
  verification: ReturnType<typeof invoiceVerificationPatch>;
  /** 「名前に残った旧番号を外す」に✓が付いていたときだけ、掃除後の顧客名。保存するかは呼び出し側の責務 */
  cleanedName?: string;
  /**
   * 国税庁の正式名へ替える。確認カードで勾を付けたときだけ（v3 で既定は勾なし）。
   * 旧い名前は後端の顧客更新が旧識別子として残す（Excel 同期・顧客検索はそちらでも当たる）
   */
  officialName?: string;
  /** 本店所在地を住所へ入れる。呼び出し側が currentAddress を渡したときだけ・勾を付けたときだけ */
  address?: string;
}

export interface Props {
  /** 今の顧客名(検索語の元。打ったまま使う) */
  initialName: string;
  /** 今マスタに入っている番号(あれば上部に表示) */
  currentValue?: string;
  /**
   * 今マスタに入っている住所。<b>渡したときだけ</b>「本店所在地を住所へ」を選ばせる（渡さない呼び出し側で
   * 空扱いにして既存の住所を上書きしないため）。空文字は「住所が空」
   */
  currentAddress?: string | null;
  /** 客の住所（近い順に並べ、場所の釦の緑に使う）。渡さなければ currentAddress から読む */
  homeAddress?: string | null;
  onPick: (registrationNumber: string, meta: PickMeta) => void;
  /**
   * 登録番号を消す（客が番号を持たない／間違えて入れた）。渡したとき、いま番号が入っている場合だけ「番号を消す」を出す。
   * 確認は出さない（消しても、また入れ直せる）。
   */
  onClear?: () => void;
  onClose: () => void;
}

type ErrorFace = ReturnType<typeof ntaErrorFace>;

/**
 * 国税庁の利用規約が定める免責文言。⚠️ ここだけは例外的に i18n の鍵にしない —
 * 中国語/英語へ訳すと規約の文言そのものではなくなり、かな禁止ガード(i18n.guard.test.ts)
 * にも掛かる。日本語の定数のまま3言語共通で表示する。
 */
const DISCLAIMER_CORPORATE_NUMBER =
  'このサービスは、国税庁法人番号システムWeb-API機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない';
const DISCLAIMER_QUALIFIED_INVOICE =
  'このサービスは、適格請求書発行事業者公表システムWeb-API機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない';

/** 1 頁ぶんの照会で国税庁へ送る番号の上限（10 件 × 2 回）。残りは「続けて照会」で（操作者 10 回/分を食い潰さない） */
const LOOKUP_PER_PAGE = 20;
const LOOKUP_BATCH = 10;

/** 確認カード・応答の形が崩れていたときの顔（投げると描画中に落ちて開単画面ごと白くなる） */
function malformedResponseFace(): ErrorFace {
  return ntaErrorFace(new Error('NTA_MALFORMED_RESPONSE'));
}

function itemToCandidate(it: CompanySearchItem): CompanyCandidate {
  return {
    corporateNumber: it.corporateNumber, registrationNumber: it.registrationNumber, name: displayName(it),
    furigana: it.furigana ?? null, prefectureName: it.prefectureName ?? null, cityName: it.cityName ?? null,
    streetNumber: it.streetNumber ?? null, postCode: it.postCode ?? null, closed: it.closed,
    invoiceRegistered: null, score: 0, reasons: [],
  };
}

function itemToHit(it: CompanySearchItem): CorporationHit {
  return {
    corporateNumber: it.corporateNumber ?? '', registrationNumber: it.registrationNumber ?? '', name: displayName(it),
    furigana: it.furigana ?? null, kind: '', kindLabel: '', prefectureName: it.prefectureName ?? null,
    cityName: it.cityName ?? null, streetNumber: it.streetNumber ?? null, postCode: it.postCode ?? null,
    closed: it.closed, closeDate: null, updateDate: '',
  };
}

/** 名前の中の核を強調する（大小・全半角を揃えた位置ではなく、そのままの位置で当たるときだけ） */
function Highlight({ text, core }: { text: string; core: string }) {
  const i = core ? text.indexOf(core) : -1;
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="rounded-sm bg-amber-200/70 px-0.5 text-inherit dark:bg-amber-400/30">{core}</mark>{text.slice(i + core.length)}</>;
}

export default function InvoiceRegistrationPicker({ initialName, currentValue, onPick, onClear, onClose, currentAddress, homeAddress }: Props) {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const manualRef = useRef<HTMLInputElement>(null);

  // ---- 検索（開いた直後に 1 回だけ自動。以後は Enter / ボタンだけ） ----
  const [searchTerm, setSearchTerm] = useState(() => initialName.trim());
  /** 取り切れなかった（truncated）ときに「この県だけでしらべ直す」で絞った県。ふだんは全国 */
  const [searchedPrefecture, setSearchedPrefecture] = useState('');
  const [result, setResult] = useState<CompanySearchResult | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<ErrorFace | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  /** 今の結果が開いた直後の自動検索のものか（案内の文だけが変わる） */
  const [autoSearched, setAutoSearched] = useState(false);
  const searchSeq = useRef(0);

  const home = useMemo(() => homePlaceOf(homeAddress ?? '') ?? homePlaceOf(currentAddress ?? ''), [homeAddress, currentAddress]);

  // ---- 手元の絞り込み（場所・登録済みだけ）と頁 ----
  const [path, setPath] = useState<string[]>([]);
  const [morePlaces, setMorePlaces] = useState(false);
  const [regOnly, setRegOnly] = useState(false);
  const [kinds, setKinds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [cursor, setCursor] = useState(0);
  const [openNumber, setOpenNumber] = useState<string | null>(null);

  // ---- 登録状況（番号ごとに覚える） ----
  const [lookups, setLookups] = useState<Record<string, RegistrationStatus>>({});
  const [lookupFailed, setLookupFailed] = useState<Record<string, true>>({});
  const inFlight = useRef(new Set<string>());

  function resetLocal() {
    setPath([]);
    setMorePlaces(false);
    setRegOnly(false);
    setKinds([]);
    setPage(1);
    setCursor(0);
    setOpenNumber(null);
  }

  function runSearch(term: string, pref = '', auto = false) {
    const trimmed = term.trim();
    if (trimmed === '') return;
    const seq = ++searchSeq.current;
    setHasSearched(true);
    setAutoSearched(auto);
    setSearchedPrefecture(pref);
    setSearchLoading(true);
    setSearchError(null);
    resetLocal();
    // 閉鎖・旧名称も含めて 1 回だけ聞く（閉鎖は最後に灰色で並べる）
    ntaApi.companySearch({ q: trimmed, prefecture: pref || undefined, closed: true, history: true, region: homeAddress ?? currentAddress ?? undefined })
      .then((res) => {
        if (seq !== searchSeq.current) return;
        const data = res.data as Partial<CompanySearchResult> | undefined;
        if (!data || !Array.isArray(data.items) || !Array.isArray(data.legalForms)) throw new Error('NTA_MALFORMED_RESPONSE');
        const known = Array.isArray(data.known) ? data.known : [];
        setResult({ ...(data as CompanySearchResult), known });
        const fromNumber = data.items.map((it) => it.registration).filter((r): r is RegistrationStatus => !!r?.registrationNumber);
        if (fromNumber.length > 0) {
          setLookups((prev) => ({ ...prev, ...Object.fromEntries(fromNumber.map((r) => [r.registrationNumber, r])) }));
        }
      })
      .catch((err) => {
        if (seq !== searchSeq.current) return;
        setResult(null);
        setSearchError(err instanceof Error && err.message === 'NTA_MALFORMED_RESPONSE' ? malformedResponseFace() : ntaErrorFace(err));
      })
      .finally(() => {
        if (seq !== searchSeq.current) return;
        setSearchLoading(false);
      });
  }

  // 開いた直後に 1 回だけ。以後は Enter かボタンでのみ検索する（国税庁の規約は短時間の大量アクセスを禁じる。
  // 依存に searchTerm を足して「打つたびに検索」にしてはいけない）
  useEffect(() => {
    runSearch(searchTerm, '', true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    // IME 変換確定の Enter を検索と誤解しない
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    e.stopPropagation();
    runSearch(searchTerm);
  }

  const query: ParsedName = useMemo(() => ({
    type: result?.query.type ?? null,
    position: (result?.query.position ?? null) as LegalPosition | null,
    core: result?.query.core ?? '',
  }), [result]);
  const queryIsNumber = !!result?.query.number;
  const queryTypeName = result?.legalForms.find((x) => x.key === query.type)?.full ?? '';

  function statusOf(it: CompanySearchItem): RegistrationStatus | undefined {
    return lookups[itemNumber(it)] ?? it.registration ?? undefined;
  }
  function faceOf(it: CompanySearchItem): RegistrationFace {
    return registrationStatusFace(statusOf(it), initialName);
  }
  function rowUseOf(it: CompanySearchItem): NtaRowUse {
    return ntaRowUse(faceOf(it).registered, it.closed);
  }
  function regOf(it: CompanySearchItem): RegState {
    const r = faceOf(it).registered;
    return r === 'yes' ? 'yes' : r === 'unknown' ? 'unknown' : 'no';
  }

  const ranked = useMemo(() => (result ? rankItems(result.items, query, home, regOf) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [result, query, home, lookups]);
  /** 場所の釦の母数（登録済みだけ を通した後・場所で絞る前） */
  const regPassed = useMemo(() => ranked.filter((it) => passesRegOnly(it, regOnly, regOf)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ranked, regOnly, lookups]);
  /** 種類の釦の母数は場所で絞った後、場所の釦の母数は種類で絞った後（互いの件数が噛み合う） */
  const kindPassed = useMemo(() => regPassed.filter((it) => passesKinds(it, kinds)), [regPassed, kinds]);
  const places = useMemo(() => kindPassed.map(itemPlace), [kindPassed]);
  const view = useMemo(() => kindPassed.filter((it) => inPath(itemPlace(it), path)), [kindPassed, path]);
  const kindOpts = useMemo(() => kindOptions(regPassed.filter((it) => inPath(itemPlace(it), path)), query, kinds), [regPassed, path, query, kinds]);
  const paged = pageOf(view, page, PAGE_SIZE);

  // 表示中の頁の登録状況を照会する（まだ知らない番号だけ・頁あたり 20 件まで・10 件ずつ）
  const pageNumbers = paged.rows.map(itemNumber).filter((n) => n !== '');
  const unknownOnPage = pageNumbers.filter((n) => !lookups[n] && !lookupFailed[n]);
  const pageKey = unknownOnPage.join(',');
  function lookupNumbers(numbers: string[]) {
    const todo = numbers.filter((n) => !inFlight.current.has(n)).slice(0, LOOKUP_PER_PAGE);
    for (let i = 0; i < todo.length; i += LOOKUP_BATCH) {
      const batch = todo.slice(i, i + LOOKUP_BATCH);
      batch.forEach((n) => inFlight.current.add(n));
      ntaApi.getRegistrations(batch)
        .then((r) => {
          const results = (r.data as Partial<{ results: RegistrationStatus[] }> | undefined)?.results;
          if (!Array.isArray(results)) throw new Error('NTA_MALFORMED_RESPONSE');
          setLookups((prev) => ({ ...prev, ...Object.fromEntries(results.map((x) => [x.registrationNumber, x])) }));
        })
        .catch(() => {
          // 札が「未查询」のままになるだけ。行は使える
          setLookupFailed((prev) => ({ ...prev, ...Object.fromEntries(batch.map((n) => [n, true as const])) }));
        })
        .finally(() => batch.forEach((n) => inFlight.current.delete(n)));
    }
  }
  useEffect(() => {
    if (unknownOnPage.length > 0) lookupNumbers(unknownOnPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageKey]);
  const failedOnPage = pageNumbers.filter((n) => !lookups[n] && lookupFailed[n]);

  // ---- 顧客へ反映する選択（確認カード） ----
  const { cleaned, found: legacyFound } = useMemo(() => stripLegacyInvoiceFromName(initialName), [initialName]);
  const showLegacyStrip = legacyFound !== null && cleaned !== initialName;
  // 既定はオフ（大王裁定 2026-09-03: 見ていないのに改名されない側へ倒す）
  const [stripLegacy, setStripLegacy] = useState(false);
  const [applyChecked, setApplyChecked] = useState<Partial<Record<ApplyField, boolean>>>({});

  /** 顧客へ写す名前・住所の元。旧名称でしか当たらなかった行は国税庁の履歴（旧商号・旧所在地）なので、
   *  登録状況の照会で返った現行の名前・住所を使う。照会できていなければ名前・住所は写さない */
  function currentCandidateOf(it: CompanySearchItem): CompanyCandidate | null {
    if (it.name) return itemToCandidate(it);
    const st = statusOf(it);
    if (!st?.name) return null;
    return { ...itemToCandidate(it), name: st.name, prefectureName: null, cityName: null, streetNumber: st.address ?? null, postCode: null };
  }
  function applyRowsOf(it: CompanySearchItem): ApplyRow[] {
    const candidate = currentCandidateOf(it);
    if (!candidate) return [];
    return applyRows({ name: initialName, address: currentAddress ?? '' }, candidate)
      .filter((r) => r.field !== 'registration' && (r.field !== 'address' || currentAddress !== undefined))
      // v3: 客の名前を替えるのは既定で勾なし（09-26 の「違えば正式名へ」を覆す）。住所は空のときだけ勾のまま
      .map((r) => (r.field === 'name' ? { ...r, defaultChecked: false } : r));
  }
  function checkedOf(rows: ApplyRow[]) {
    return Object.fromEntries(rows.map((r) => [r.field, applyChecked[r.field] ?? r.defaultChecked])) as Partial<Record<ApplyField, boolean>>;
  }

  /** 頁を移るときは游標も新しい頁の先頭へ・開いている確認カードは閉じる（見えない行を Enter で開かない） */
  function goPage(p: number) {
    setPage(p);
    setCursor((p - 1) * PAGE_SIZE);
    setOpenNumber(null);
  }

  function openConfirm(it: CompanySearchItem) {
    const number = itemNumber(it);
    if (!number || !ntaRowPickable(rowUseOf(it))) return;
    setApplyChecked({});
    setOpenNumber(number);
  }

  function confirmPick(it: CompanySearchItem) {
    const number = itemNumber(it);
    // 確認カードを開いた後に照会が返って「未登録」と判ったら記録しない（カードも閉じている）
    if (!number || !ntaRowPickable(rowUseOf(it))) return;
    const face = faceOf(it);
    const rows = applyRowsOf(it);
    const patch = applyPatch(rows, checkedOf(rows));
    onPick(number, {
      source: 'nta', corporation: itemToHit(it), status: face, verification: invoiceVerificationPatch(face),
      cleanedName: showLegacyStrip && stripLegacy ? cleaned : undefined,
      ...(patch.name ? { officialName: patch.name } : {}),
      ...(patch.address ? { address: patch.address } : {}),
    });
  }

  // ---- 番号だけで記録（緑の帯・手入力・個人事業主）。1 回の操作の中で照会し、引けなくても止めない ----
  const [numberBusy, setNumberBusy] = useState(false);
  async function recordNumber(number: string, source: 'nta' | 'manual') {
    if (numberBusy) return;
    setNumberBusy(true);
    let status: RegistrationStatus | undefined = lookups[number];
    if (!status) {
      try {
        const res = await ntaApi.getRegistrations([number]);
        const results = (res.data as Partial<{ results: RegistrationStatus[] }> | undefined)?.results;
        status = Array.isArray(results) ? results[0] : undefined;
      } catch { status = undefined; }
    }
    const face = registrationStatusFace(status, initialName);
    onPick(number, { source, status: face, verification: invoiceVerificationPatch(face),
      cleanedName: showLegacyStrip && stripLegacy ? cleaned : undefined });
  }

  const [manualValue, setManualValue] = useState('');
  const manualNormalized = normalizeInvoiceRegistration(manualValue);
  const manualError = validateInvoiceRegistration(manualNormalized);
  // 形が合っても検査用数字が違えば記録させない（10-30 渡辺製作所: T2810… を T2801… と打ち直した）
  const manualCheckDigitBad = manualNormalized !== '' && manualError === null && !hasValidInvoiceCheckDigit(manualNormalized);
  const manualReady = manualNormalized !== '' && manualError === null && !manualCheckDigitBad;
  const nothingFound = hasSearched && !searchLoading && !searchError && !!result && result.items.length === 0;
  // 番号で引いて国税庁に無かったときは、その番号をそのまま記録できるようにする（Q-07）
  const searchedNumber = queryIsNumber && nothingFound ? result?.query.number ?? '' : '';

  // 国税庁に無い（個人の屋号が多い）→ T 番号の欄へ游標を置く
  useEffect(() => {
    if (nothingFound && !searchedNumber) manualRef.current?.focus();
  }, [nothingFound, searchedNumber]);
  // 1 件に決まったら「この番号を使う」に游標を置く（Enter 2 回で記録）
  const onlyNumber = view.length === 1 ? itemNumber(view[0]) : '';
  useEffect(() => {
    if (!onlyNumber || openNumber) return;
    rootRef.current?.querySelector<HTMLButtonElement>('[data-testid="nta-use"]')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyNumber, result]);

  // ---- 場所の釦（県 → 市 → 区）。5 件をこえたときだけ ----
  const showStrip = !!result && !queryIsNumber && ranked.length > 0 && (ranked.length > PLACE_STRIP_MIN || path.length > 0);
  // 種類の釦: 場所と同じく 5 件をこえたときだけ。種類が 1 つしか無ければ押す意味が無いので出さない（押した後は出し続ける）
  const showKindStrip = showStrip && (kindOpts.length > 1 || kinds.length > 0);
  const nextOptions = path.length < 3 ? placeOptions(places, path, home) : [];
  const shownOptions = morePlaces ? nextOptions : nextOptions.slice(0, PLACE_CHIPS_MAX);

  function choosePlace(level: number, value: string) {
    setPath(autoAdvance(places, [...path.slice(0, level), value]));
    setMorePlaces(false);
    setPage(1);
    setCursor(0);
    setOpenNumber(null);
  }
  function cutPlace(level: number) {
    setPath(path.slice(0, level));
    setMorePlaces(false);
    setPage(1);
    setCursor(0);
    setOpenNumber(null);
  }
  function toggleKind(key: string) {
    setKinds(kinds.includes(key) ? kinds.filter((k) => k !== key) : [...kinds, key]);
    setPage(1);
    setCursor(0);
    setOpenNumber(null);
  }
  function clearKinds() {
    setKinds([]);
    setPage(1);
    setCursor(0);
    setOpenNumber(null);
  }
  function kindLabel(o: { type: string | null; position: LegalPosition | null }): string {
    if (!o.type || !o.position) return t('nta.v8.kind.none');
    return t(o.position === 'PRE' ? 'nta.v8.kind.pre' : 'nta.v8.kind.post', { type: kindChar(o.type, result?.legalForms ?? []) });
  }
  function toggleRegOnly(on: boolean) {
    setRegOnly(on);
    setPage(1);
    setCursor(0);
    setOpenNumber(null);
  }
  function handleStripKeys(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const chips = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const i = chips.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    chips[Math.min(chips.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)))]?.focus();
  }

  // 確認カードが開いている間の Escape はカードだけを閉じる（全画面ごと閉じない）。Modal の document 監視より先に取る
  useEffect(() => {
    if (!openNumber) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
      e.stopPropagation();
      e.preventDefault();
      setOpenNumber(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [openNumber]);

  // ↑↓ で行を選ぶ・Enter で確認カード（入力欄・ボタンの上では奪わない）
  function handleListKeys(e: React.KeyboardEvent<HTMLDivElement>) {
    const el = e.target as HTMLElement;
    if (el.closest('[data-nta-confirm]')) return;
    const typing = el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA';
    if (view.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (typing && (el as HTMLInputElement).dataset.ntaQuery === undefined) return;
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? Math.min(view.length - 1, cursor + 1) : Math.max(0, cursor - 1);
      setCursor(next);
      setPage(Math.floor(next / PAGE_SIZE) + 1);
      setOpenNumber(null);
      return;
    }
    if (e.key === 'Enter' && !typing && el.tagName !== 'BUTTON') {
      const it = view[cursor];
      if (it) { e.preventDefault(); openConfirm(it); }
    }
  }

  function describeError(face: ErrorFace): string {
    switch (face.kind) {
      case 'unconfigured': return face.hint || t('nta.error.unconfiguredHint');
      case 'tooMany': return t('nta.error.tooMany');
      case 'badQuery': return t('nta.error.badQuery');
      case 'rateLimited': return t('nta.error.rateLimited');
      case 'timeout': return t('nta.error.timeout');
      case 'upstream': return t('nta.error.upstream');
      default: return face.message || t('nta.error.unconfiguredHint');
    }
  }

  const sameCount = ranked.filter((it) => nameRank(it) === 0).length;
  const narrowed = path.length > 0 || regOnly || kinds.length > 0;
  const customerCore = compareKey(parseLegalName(result?.legalForms ?? [], initialName).core);

  function hint(): string {
    if (result && queryIsNumber) return t('nta.v3.parse.number');
    if (!result) return t('nta.v7.hintIdle');
    const lead = autoSearched ? t('nta.v7.hintAuto') : '';
    if (query.type && queryTypeName) return lead + t('nta.v7.hintStripped', { type: queryTypeName, core: query.core });
    return lead + (autoSearched ? t('nta.v7.hintFix') : t('nta.v7.hintIdle'));
  }

  function nameCell(it: CompanySearchItem) {
    const name = displayName(it);
    const rank = nameRank(it);
    const tag = it.closed
      ? <span className="rounded bg-red-100 px-1.5 py-0.5 text-2xs font-semibold text-red-800 dark:bg-red-900/40 dark:text-red-200">{t('nta.closed')}</span>
      : rank === 1 && !queryIsNumber
        ? <span className="rounded bg-blue-100 px-1.5 py-0.5 text-2xs font-semibold text-blue-800 dark:bg-blue-900/40 dark:text-blue-200" data-testid="nta-match">{t('nta.v7.tag.old')}</span>
        : rank === 2 && !queryIsNumber
          ? <span className="rounded border border-line px-1.5 py-0.5 text-2xs font-semibold text-content-tertiary" data-testid="nta-match">{t('nta.v7.tag.partial')}</span>
          : null;
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="text-base font-semibold text-content" data-testid="nta-row-name"><Highlight text={name} core={query.core} /></span>
        {tag}
        {it.oldName && it.name && <span className="w-full text-xs text-content-secondary">{t('nta.v3.oldName')}<Highlight text={it.oldName} core={query.core} /></span>}
      </div>
    );
  }

  function placeCell(it: CompanySearchItem) {
    const p = itemPlace(it);
    const head = [p.pref, p.city, p.ward].filter(Boolean).join(' ');
    if (!head) return <div className="min-w-0 truncate text-sm text-content-secondary">{itemAddress(it)}</div>;
    return (
      <div className="min-w-0 text-sm" data-testid="nta-row-place">
        <span className="font-bold text-content">{head}</span>{' '}
        <span className="text-content-secondary">{it.streetNumber ?? ''}</span>
        {nearness(p, home) >= 2 && <span className="ml-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">✓</span>}
      </div>
    );
  }

  function regChip(it: CompanySearchItem) {
    const n = itemNumber(it);
    const r = faceOf(it).registered;
    if (r === 'yes') return <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">● {t('nta.v2.chip.registered')}</span>;
    if (r === 'disposed') return <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">● {t('nta.v2.chip.disposed')}</span>;
    if (r === 'expired') return <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">● {t('nta.v2.chip.expired')}</span>;
    if (r === 'no') return <span className="text-xs font-semibold text-content-tertiary" data-testid="nta-unregistered-text">● {t('nta.v2.notRegisteredText')}</span>;
    return <span className="text-xs text-content-tertiary">{n && !lookupFailed[n] ? t('nta.v3.reg.checking') : t('nta.v3.reg.unknown')}</span>;
  }

  function confirmCard(it: CompanySearchItem) {
    const number = itemNumber(it);
    const face = faceOf(it);
    const rows = applyRowsOf(it).filter((r) => r.differs);
    const checked = checkedOf(applyRowsOf(it));
    const nameRow = rows.find((r) => r.field === 'name');
    const sameCore = !!nameRow && customerCore !== '' && compareKey(parseLegalName(result?.legalForms ?? [], nameRow.official).core) === customerCore;
    const address = itemAddress(it);
    const regLine = face.registered === 'yes'
      ? t('nta.v3.confirm.regYes', { date: face.date ?? '' })
      : face.registered === 'unknown' ? t('nta.v3.confirm.regUnknown') : t('nta.v3.confirm.regNo');
    return (
      <div data-nta-confirm className="mt-2 space-y-1.5 rounded-lg border border-blue-300 dark:border-blue-500/50 bg-blue-50/60 dark:bg-blue-500/10 p-3 text-sm" data-testid="nta-confirm">
        <div><span className="text-emerald-600">✓</span> {t('nta.v3.confirm.number')} <b className="font-mono">{number}</b></div>
        {address && <div data-testid="nta-confirm-place"><span className="text-emerald-600">✓</span> {t('nta.v7.confirm.place', { address })}</div>}
        <div>{face.registered === 'yes' ? <span className="text-emerald-600">✓</span> : <span className="text-amber-600">⚠</span>} {regLine}</div>
        {it.closed && <div><span className="text-amber-600">⚠</span> {t('nta.v3.confirm.closed')}</div>}
        {!nameRow
          ? <div><span className="text-emerald-600">✓</span> {t('nta.v3.confirm.nameSame')}</div>
          : sameCore
            ? <div data-testid="nta-confirm-same-core"><span className="text-emerald-600">✓</span> {t('nta.v7.confirm.sameCore', { customer: nameRow.current || t('nta.apply.empty'), nta: nameRow.official })}</div>
            : <div><span className="text-amber-600">⚠</span> {t('nta.v3.confirm.nameDiffers', { customer: nameRow.current || t('nta.apply.empty'), nta: nameRow.official })}</div>}
        {rows.map((r) => (
          <label key={r.field} className="max-md:min-h-touch flex cursor-pointer items-start gap-2">
            <input type="checkbox" checked={!!checked[r.field]} data-testid={`nta-apply-${r.field}`}
              onChange={(e) => setApplyChecked((prev) => ({ ...prev, [r.field]: e.target.checked }))}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-line" />
            <span className="text-content-secondary">
              {r.field === 'name' ? t('nta.v3.confirm.rename', { name: r.official }) : t('nta.v3.confirm.address', { address: r.official })}
              {r.field === 'name' && <span className="block text-xs text-content-tertiary">{t('nta.apply.nameNote')}</span>}
            </span>
          </label>
        ))}
        <div className="flex gap-2 pt-1">
          <Button type="button" size="sm" onClick={() => confirmPick(it)} data-testid="nta-confirm-ok" autoFocus>{t('nta.v3.confirm.ok')}</Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setOpenNumber(null)}>{t('ui.common.cancel')}</Button>
        </div>
      </div>
    );
  }

  function knownBanner(k: CompanySearchKnown) {
    return (
      <div key={k.registrationNumber} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 dark:border-emerald-700 dark:bg-emerald-950/40" data-testid="nta-known">
        <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-2xs font-bold text-white">{t('nta.v3.known.label')}</span>
        <span className="font-semibold text-content">{k.name}</span>
        {k.address && <span className="text-sm font-bold text-content">{k.address}</span>}
        <span className="text-xs text-content-secondary">
          {[k.registrationNumber, t('nta.v3.known.customers', { count: k.customers }),
            k.lastVerifiedAt ? t('nta.v3.known.verified', { date: k.lastVerifiedAt.slice(0, 10) }) : ''].filter(Boolean).join(' · ')}
        </span>
        <span className="flex-1" />
        <Button type="button" size="sm" disabled={numberBusy} onClick={() => void recordNumber(k.registrationNumber, 'nta')}>{t('nta.v2.use')}</Button>
      </div>
    );
  }

  // 手袋の手でも押せるよう、狭い画面では 48px（max-md:min-h-touch）
  const chipBase = 'inline-flex items-center justify-center whitespace-nowrap rounded-full border px-3 py-1 text-sm font-semibold tabular-nums max-md:min-h-touch max-md:min-w-touch';
  // 取り切れなかった結果に目当ての県が出ていないこともあるので、県は 47 から選べる（打たせない・お客さまの県を先頭）
  const retryPrefs = home?.pref
    ? [...PREFECTURES.filter(p => p.name === home.pref), ...PREFECTURES.filter(p => p.name !== home.pref)]
    : PREFECTURES;
  const truncatedPref = result?.truncated && !searchedPrefecture && path[0] ? path[0] : '';

  return (
    <Modal title={t('nta.title')} closeLabel={t('ui.common.close')} ariaLabel={t('nta.title')} onClose={onClose}
      maxWidth="max-w-[min(98vw,1500px)]" mobileFull>
      <div ref={rootRef} className="flex flex-col gap-2 p-3 md:h-[calc(90vh-3.5rem)]" onKeyDown={handleListKeys}>
        {/* 客と今の番号 */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-content-secondary">
          <span>{t('nta.v3.customer')}<b className="text-content">{initialName || '—'}</b></span>
          {(homeAddress ?? currentAddress) && <span>（{homeAddress ?? currentAddress}）</span>}
          {currentValue && <span>{t('nta.current', { value: currentValue })}</span>}
          {currentValue && onClear && (
            <Button type="button" size="sm" variant="secondary" onClick={onClear} data-testid="nta-clear">{t('nta.v2.clear')}</Button>
          )}
        </div>

        {/* 会社名（開いた直後に開単のお名前で自動でしらべる） */}
        <div className="space-y-1 rounded-lg border border-line bg-surface p-2">
          <span className="text-xs font-bold text-content-secondary">{t('nta.v7.nameLabel')}</span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-[16rem] flex-1 items-center gap-2 rounded-md border-2 border-line bg-surface-card px-2 focus-within:border-blue-600">
              <span aria-hidden="true" className="text-content-tertiary">🔍</span>
              <input data-nta-query="" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} onKeyDown={handleSearchKeyDown}
                aria-label={t('nta.search.label')} placeholder={t('nta.v3.placeholder')} autoComplete="off"
                className="h-10 min-w-0 flex-1 bg-transparent text-lg text-content outline-none" />
            </div>
            <Button type="button" onClick={() => runSearch(searchTerm)} disabled={searchLoading} data-testid="nta-search">
              {searchLoading && <Spinner className="h-4 w-4" />}
              {t('nta.search.button')}
            </Button>
          </div>
          <p className="text-xs text-content-secondary" data-testid="nta-hint">{hint()}</p>
          {searchError && <Alert variant="warning">{describeError(searchError)}</Alert>}
          {result?.truncated && (
            <Alert variant="info">
              {t('nta.v3.truncated', { count: result.totalCount })}
              {truncatedPref && (
                <Button type="button" size="sm" variant="secondary" className="ml-2" data-testid="nta-truncated-retry"
                  onClick={() => runSearch(searchTerm, prefectureCodeOf(truncatedPref) ?? '')}>
                  {t('nta.v7.truncatedRetry', { pref: truncatedPref })}
                </Button>
              )}
              {!searchedPrefecture && (
                <SelectField value="" action placeholder={t('nta.v7.truncatedOther')}
                  onChange={(e) => { if (e.target.value) runSearch(searchTerm, e.target.value); }}
                  aria-label={t('nta.v7.truncatedOther')} data-testid="nta-truncated-pref"
                  className="ml-2 h-9 rounded-md border border-line bg-surface-card px-2 text-sm text-content max-md:min-h-touch">
                  {retryPrefs.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
                </SelectField>
              )}
            </Alert>
          )}
        </div>

        {showLegacyStrip && (
          <label className="max-md:min-h-touch flex cursor-pointer items-start gap-2">
            <input type="checkbox" checked={stripLegacy} onChange={(e) => setStripLegacy(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-line" />
            <span className="text-sm text-content-secondary">{t('nta.legacy.strip', { name: cleaned })}</span>
          </label>
        )}

        {result && result.known.length > 0 && <div className="space-y-1">{result.known.map(knownBanner)}</div>}

        {result && result.items.length > 0 && (
          <div className="flex min-h-0 flex-1 flex-col gap-1.5" data-testid="nta-hits">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-content-secondary" data-testid="nta-summary">
              <span>
                {t('nta.v7.summary', { query: query.core || result.query.number || searchTerm.trim(), count: ranked.length, same: sameCount })}
                {narrowed && <> {t('nta.v7.narrowed', { count: view.length })}</>}
              </span>
              {home && !queryIsNumber && <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{t('nta.v7.nearOrder')}</span>}
              <label className="flex items-center gap-1 text-xs">
                <input type="checkbox" checked={regOnly} onChange={(e) => toggleRegOnly(e.target.checked)} data-testid="nta-reg-only" />
                {t('nta.v7.regOnly')}
              </label>
            </div>

            {/* 種類でしぼる（10-17 大王）。押すまで何も落とさない。複数押せる。客の言った種類は緑で先頭 */}
            {showKindStrip && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-1.5" data-testid="nta-kind-strip" onKeyDown={handleStripKeys}>
                <span className="mr-1 text-xs font-bold text-content-secondary">
                  {t('nta.v8.kind.label')}
                  {kindOpts.some((o) => o.said) && <span className="text-emerald-700 dark:text-emerald-300">（{t('nta.v8.kind.said')}）</span>}
                </span>
                {kindOpts.map((o) => {
                  const on = kinds.includes(o.key);
                  return (
                    <button key={o.key || 'none'} type="button" onClick={() => toggleKind(o.key)} aria-pressed={on}
                      data-testid="nta-kind-option" data-said={o.said ? '' : undefined}
                      className={`${chipBase} ${on
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : o.said
                          ? 'border-2 border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : 'border-line bg-surface text-content hover:border-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/15'}`}>
                      {kindLabel(o)}<span className="ml-1.5 text-xs font-medium opacity-70">{o.count}</span>
                      {on && <span className="ml-1.5 text-xs opacity-80" aria-hidden="true">✕</span>}
                    </button>
                  );
                })}
                {kinds.length === 0 && <span className="text-xs text-content-tertiary">{t('nta.v8.kind.optional')}</span>}
                {kinds.length > 0 && (
                  <button type="button" onClick={clearKinds} data-testid="nta-kind-clear"
                    className="inline-flex items-center whitespace-nowrap px-1 text-sm text-content-secondary underline max-md:min-h-touch max-md:min-w-touch">{t('nta.v7.strip.clear')}</button>
                )}
              </div>
            )}

            {/* 場所でしぼる（5 件をこえたときだけ）。県 → 市 → 区、どこで止めてもいい。住所は打たせない */}
            {showStrip && (
              <div className="flex flex-wrap items-center gap-1.5 border-y border-line py-1.5" data-testid="nta-place-strip" onKeyDown={handleStripKeys}>
                <span className="mr-1 text-xs font-bold text-content-secondary">
                  {t('nta.v7.strip.label')}
                  {nextOptions.some((o) => o.home) && <span className="text-emerald-700 dark:text-emerald-300">（{t('nta.v7.strip.home')}）</span>}
                </span>
                {path.map((v, i) => (
                  <span key={`set-${i}`} className="flex items-center gap-1.5">
                    {i > 0 && <span className="text-content-tertiary">›</span>}
                    <button type="button" onClick={() => cutPlace(i)} title={t('nta.v7.strip.cut')} aria-label={`${v} ${t('nta.v7.strip.cut')}`}
                      data-testid="nta-place-set" className={`${chipBase} border-blue-600 bg-blue-600 text-white`}>
                      {v}<span className="ml-1.5 text-xs opacity-80" aria-hidden="true">✕</span>
                    </button>
                  </span>
                ))}
                {shownOptions.length > 0 && path.length > 0 && <span className="text-content-tertiary">›</span>}
                {shownOptions.map((o) => (
                  <button key={o.value} type="button" onClick={() => choosePlace(path.length, o.value)} data-testid="nta-place-option"
                    data-home={o.home ? '' : undefined}
                    className={`${chipBase} ${o.home
                      ? 'border-2 border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                      : 'border-line bg-surface text-content hover:border-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/15'}`}>
                    {o.value}<span className="ml-1.5 text-xs font-medium opacity-70">{o.count}</span>
                  </button>
                ))}
                {nextOptions.length > shownOptions.length && (
                  <button type="button" onClick={() => setMorePlaces(true)} data-testid="nta-place-more"
                    className="inline-flex items-center whitespace-nowrap rounded-full border border-dashed border-line px-3 py-1 text-xs text-content-secondary max-md:min-h-touch">
                    {t('nta.v7.strip.more', { count: nextOptions.length - shownOptions.length })}
                  </button>
                )}
                {shownOptions.length > 0 && path.length === 1 && <span className="text-xs text-content-tertiary">{t('nta.v7.strip.optionalCity')}</span>}
                {shownOptions.length > 0 && path.length === 2 && <span className="text-xs text-content-tertiary">{t('nta.v7.strip.optionalWard')}</span>}
                {path.length > 0 && (
                  <button type="button" onClick={() => cutPlace(0)} data-testid="nta-place-clear"
                    className="inline-flex items-center whitespace-nowrap px-1 text-sm text-content-secondary underline max-md:min-h-touch max-md:min-w-touch">{t('nta.v7.strip.clear')}</button>
                )}
              </div>
            )}

            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1" data-testid="nta-rows">
              {paged.rows.length === 0 && (
                <li className="space-y-1 rounded-lg border border-dashed border-line p-4 text-sm text-content-secondary" data-testid="nta-empty-place">
                  <b className="block text-base text-content">{t('nta.v7.empty.title')}</b>
                  <span className="block">{t('nta.v7.empty.elsewhere', { core: query.core || searchTerm.trim(), count: ranked.length })}</span>
                  <Button type="button" size="sm" variant="secondary" onClick={() => { cutPlace(0); toggleRegOnly(false); setKinds([]); }}>{t('nta.v7.empty.unnarrow')}</Button>
                </li>
              )}
              {paged.rows.map((it, i) => {
                const gi = paged.from + i;
                const number = itemNumber(it);
                const use = rowUseOf(it);
                const pickable = ntaRowPickable(use);
                return (
                  <li key={`${number}-${gi}`} data-testid="nta-row" aria-current={cursor === gi ? true : undefined}
                    onClick={(e) => { if (!(e.target as HTMLElement).closest('button,input,label,[data-nta-confirm]')) setCursor(gi); }}
                    className={`rounded-lg border px-3 py-1.5 ${cursor === gi ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-500/10' : 'border-line'}`}>
                    {/* 閉鎖は灰色に沈める（元は li ごと） */}
                    <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 md:grid-cols-[minmax(0,1.6fr)_minmax(0,2.4fr)_9rem_auto] ${it.closed ? 'opacity-60' : ''}`}>
                      {nameCell(it)}
                      <div className="max-md:col-start-1">{placeCell(it)}</div>
                      <div className="font-mono text-xs text-content-tertiary max-md:col-start-1">{number || t('nta.v2.noNumber')}</div>
                      <div className="flex flex-col items-end gap-1 max-md:col-start-2 max-md:row-span-3 max-md:row-start-1">
                        {regChip(it)}
                        {/* 未登録・失効・閉鎖の行は使う釦を出さない（10-23 大王「不印假号」）。照会が返ると釦が同じ高さの
                            短い一言に置き換わる（最高指示 111: 行を足して下の行を押し下げない）。理由の全文は title */}
                        {pickable ? (
                          <Button type="button" size="sm" variant={use === 'use' ? 'primary' : 'secondary'} disabled={!number}
                            onClick={() => openConfirm(it)} data-testid="nta-use">
                            {t('nta.v2.use')}
                          </Button>
                        ) : (
                          <span data-testid="nta-row-note" data-no-jump="replace"
                            title={use === 'noInvoice' ? t('nta.v9.row.noInvoice') : use === 'lapsed' ? t('nta.v9.row.lapsed') : t('nta.v9.row.closed')}
                            className="whitespace-nowrap py-1.5 text-sm font-semibold text-orange-800 dark:text-orange-200">
                            {use === 'closed' ? t('nta.v9.row.shortClosed') : t('nta.v9.row.short')}
                          </span>
                        )}
                      </div>
                    </div>
                    {openNumber === number && pickable && confirmCard(it)}
                  </li>
                );
              })}
            </ul>

            {view.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-1.5 text-xs text-content-secondary" data-testid="nta-pager">
                <span>{t('nta.v3.range', { from: paged.from + 1, to: Math.min(paged.from + PAGE_SIZE, view.length), total: view.length })}</span>
                {paged.pages > 1 && (
                  <span className="flex items-center gap-0.5">
                    <PageBtn label="‹" disabled={paged.page <= 1} onClick={() => goPage(paged.page - 1)} />
                    {pageButtons(paged.page, paged.pages).map((b, idx) => b === 'gap'
                      ? <span key={`g${idx}`} className="px-1">…</span>
                      : <PageBtn key={b} label={String(b)} on={b === paged.page} onClick={() => goPage(b)} />)}
                    <PageBtn label="›" disabled={paged.page >= paged.pages} onClick={() => goPage(paged.page + 1)} />
                  </span>
                )}
                {failedOnPage.length > 0 && (
                  <Button type="button" size="sm" variant="secondary" onClick={() => {
                    setLookupFailed((prev) => { const next = { ...prev }; failedOnPage.forEach((n) => delete next[n]); return next; });
                  }}>{t('nta.v3.lookupRetry', { count: failedOnPage.length })}</Button>
                )}
                <span className="hidden text-content-tertiary md:inline">{t('nta.v3.keys')}</span>
              </div>
            )}
          </div>
        )}

        {nothingFound && (
          <div role="status" className="space-y-2 rounded-lg border-l-4 border-slate-400 bg-slate-100 p-3 text-sm text-slate-800 dark:bg-slate-800 dark:text-slate-100" data-testid="nta-not-found">
            <p className="font-semibold">{t('nta.v3.notFound', { query: searchTerm.trim() })}</p>
            {searchedNumber
              ? <Button type="button" size="sm" disabled={numberBusy} onClick={() => void recordNumber(searchedNumber, 'manual')}>{t('nta.v3.recordSearched', { number: searchedNumber })}</Button>
              : <p className="text-xs">{t('nta.v3.soleProp')}</p>}
          </div>
        )}

        {/* 番号を直接記録（個人事業主・国税庁に無い番号も 1 回で）。国税庁に無いときは黄色にして游標を置く */}
        <div className={`flex flex-col gap-1 rounded-lg border-t-2 p-2 md:flex-row md:items-center ${nothingFound
          ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30' : 'border-line'}`} data-testid="nta-manual" data-hot={nothingFound ? '' : undefined}>
          <label className="flex flex-1 items-center gap-2 text-sm text-content-secondary">
            <span className="shrink-0">{t('nta.manual.label')}</span>
            <input ref={manualRef} value={manualValue} onChange={(e) => setManualValue(e.target.value)} placeholder="T1234567890123" aria-label={t('nta.manual.label')}
              aria-invalid={manualError !== null && manualValue.trim() !== ''}
              className="h-9 min-w-0 flex-1 rounded-md border border-line bg-surface px-2 font-mono text-sm text-content" />
          </label>
          <Button type="button" onClick={() => void recordNumber(manualNormalized, 'manual')} disabled={!manualReady || numberBusy}
            variant={nothingFound ? 'primary' : 'secondary'}>
            {numberBusy && <Spinner className="h-4 w-4" />}
            {nothingFound ? t('nta.v2.recordAsIs') : t('nta.v2.record')}
          </Button>
          {manualError !== null && manualValue.trim() !== '' && <span className="text-xs text-red-600">{t('slip.invoice.invalid')}</span>}
          {manualCheckDigitBad && <span className="text-xs text-red-600" data-testid="nta-manual-check-digit">{t('slip.invoice.checkDigit')}</span>}
        </div>
        <p className="text-xs text-content-tertiary">{t('nta.v2.recordNote')}</p>

        {/* 免責文(国税庁の利用規約が定める文言。i18n化しない) */}
        <div className="space-y-0.5 border-t border-line pt-1">
          <p className="text-2xs text-content-tertiary">{DISCLAIMER_CORPORATE_NUMBER}</p>
          <p className="text-2xs text-content-tertiary">{DISCLAIMER_QUALIFIED_INVOICE}</p>
        </div>
      </div>
    </Modal>
  );
}

function PageBtn({ label, on, disabled, onClick }: { label: string; on?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-pressed={on}
      className={`min-w-[1.75rem] rounded-md border px-1.5 py-0.5 text-xs ${on ? 'border-blue-600 bg-blue-600 text-white' : 'border-line text-content-secondary hover:bg-surface-secondary'} disabled:opacity-40`}>
      {label}
    </button>
  );
}
