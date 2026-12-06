import { useEffect, useMemo, useRef, useState } from 'react';
import type { TranslationKey } from '../../i18n';
import type { CityRow, PostalApi, RegionRow, TownRow } from '../../api/postal';
import {
  type AddressParts, EMPTY_ADDRESS, composeAddress, digitsOnly, formatPostalCode,
  isCompletePostalCode,
} from '../../utils/addressCompose';
import { useRepeatPress } from '../../hooks/useRepeatPress';
import { BackspaceIcon } from './BackspaceIcon';

/**
 * 住所を「打つ」から「選ぶ」へ（便4・裁定 G-2 / G-6 / G-7 / G-8）。
 *
 * <h2>大王の言葉</h2>
 *
 * 「並不是说给他一框让他整个地址就去用这个输入法去输入」
 * 「车的导航里选住所的那个感觉」
 *
 * <p>客が打つのは<b>番地と建物名だけ</b>。都道府県・市区町村・町名は全部「選ぶ」。
 * 郵便番号を知っていれば 7 桁打つだけで 3 つとも埋まる。</p>
 *
 * <h2>実測に基づく設計（2026-09-20・全国 124,496 行を自分で数えた）</h2>
 *
 * <ul>
 *   <li>市区町村が最多の県は<b>北海道 188 件</b> → 五十音の絞りが要る</li>
 *   <li>町名が最多の市区町村は<b>富山県富山市 1,122 件</b> → ここも要る</li>
 *   <li>絞りは<b>読み</b>で掛かる（麻溝台＝<b>あ</b>さみぞだい）。漢字では掛からない</li>
 *   <li>47 都道府県は<b>地方でまとめて 1 画面</b>。2 段にはしない（手数が増える）</li>
 * </ul>
 *
 * <h2>出口を必ず置く</h2>
 *
 * 絞った結果が空でも、客が行き止まりにならないこと（[[guard-must-offer-an-exit]]）:
 * 「すべて」がいつでも押せる／郵便番号を思い出したら戻れる（G-7）。
 */

type Step = 'code' | 'prefecture' | 'city' | 'town' | 'banchi';

export interface AddressPickerProps {
  /** 既に入っている住所（老客の修正時）。無ければ空から */
  initial?: Partial<AddressParts>;
  /** 組み上がった 1 本の文字列を親へ返す */
  onDone: (address: string, parts: AddressParts) => void;
  /** 「閉じる」—— 何も変えずに確認頁へ戻る */
  onCancel: () => void;
  /** 「わからない・とばす」（OCR 平板 v3.2 T2b）。渡したときだけ出す。押すと親が「次回は必ず」と頼む頁を挟む */
  onSkip?: () => void;
  /** 今の住所を一部だけ直す（09-30 部分訂正の口）。直す住所があるときだけ親が渡す */
  onPartialEdit?: () => void;
  /** PC 側と iPad 側で通路が違うので注入する（判断は後端 1 本） */
  api: PostalApi;
  t: (key: TranslationKey) => string;
}

/**
 * 2026-10-16 大王草稿 v2 採用: 開いた瞬間が郵便番号の数字盤（入口の 2 択は廃止）。
 * 7 桁で都道府県・市区町村・町名が埋まって番地の頁へ。番号が分からなければ
 * 47 都道府県 → 市区町村 → 町名を<b>同じカードの中で</b>選ぶ。「この住所にする」で閉じて確認頁へ戻る。
 */
export function AddressPicker({ initial, onDone, onCancel, onSkip, onPartialEdit, api, t }: AddressPickerProps) {
  const [step, setStep] = useState<Step>('code');
  const [parts, setParts] = useState<AddressParts>({ ...EMPTY_ADDRESS, ...initial });

  const [regions, setRegions] = useState<RegionRow[]>([]);
  const [kanaRows, setKanaRows] = useState<string[]>([]);
  const [cities, setCities] = useState<CityRow[]>([]);
  const [towns, setTowns] = useState<TownRow[]>([]);
  /** 空文字 = すべて。null にしない —— 「すべて」も押せる選択肢の 1 つ */
  const [cityKana, setCityKana] = useState('');
  const [townKana, setTownKana] = useState('');
  const [busy, setBusy] = useState(false);
  const [codeMiss, setCodeMiss] = useState(false);
  /** 番地の頁へ郵便番号から直行したか（1 件だけ当たった）。「前へもどる」は客が通ってきた頁へ戻す —— 見ていない町の一覧を出さない（T 実測 10-18） */
  const [banchiFromCode, setBanchiFromCode] = useState(false);

  useEffect(() => {
    api.regions().then((r) => { setRegions(r.regions); setKanaRows(r.kanaRows); })
      .catch(() => { /* 取れなくても「選ぶ」経路だけが使えないだけ。画面は開いたままにする */ });
  }, [api]);

  /* ───────── 郵便番号から ───────── */

  const lookupByCode = async (code: string) => {
    setBusy(true); setCodeMiss(false);
    try {
      const rows = await api.byCode(code);
      if (rows.length === 0) {
        setCodeMiss(true);
        return;
      }
      const first = rows[0];
      // 1 つの番号が複数の町域を持つことがある（全国に 1,546 個・最大 66 件）。
      // その場合は町名だけ選ばせる —— 都道府県と市区町村は全部同じなので先に埋める。
      setParts((p) => ({
        ...p, postalCode: code, prefecture: first.prefecture, city: first.city,
        town: rows.length === 1 ? first.town : '',
      }));
      if (rows.length === 1) {
        setBanchiFromCode(true);
        setStep('banchi');
      } else {
        setTowns(rows.map((r) => ({ town: r.town, townKana: r.townKana ?? '', townRow: r.townRow ?? '他' })));
        setTownKana('');
        setStep('town');
      }
    } catch {
      setCodeMiss(true);
    } finally {
      setBusy(false);
    }
  };

  /* ───────── 選んで進む ───────── */

  const pickPrefecture = async (prefecture: string) => {
    setParts((p) => ({ ...p, prefecture, city: '', town: '' }));
    setCityKana(''); setBusy(true);
    try {
      setCities(await api.cities(prefecture));
    } finally { setBusy(false); setStep('city'); }
  };

  const filterCities = async (row: string) => {
    setCityKana(row); setBusy(true);
    try {
      setCities(await api.cities(parts.prefecture, row || undefined));
    } finally { setBusy(false); }
  };

  const pickCity = async (city: string) => {
    setParts((p) => ({ ...p, city, town: '' }));
    setTownKana(''); setBusy(true);
    try {
      setTowns(await api.towns(parts.prefecture, city));
    } finally { setBusy(false); setStep('town'); }
  };

  const filterTowns = async (row: string) => {
    setTownKana(row); setBusy(true);
    try {
      setTowns(await api.towns(parts.prefecture, parts.city, row || undefined));
    } finally { setBusy(false); }
  };

  const pickTown = (town: string) => {
    setParts((p) => ({ ...p, town }));
    setBanchiFromCode(false);
    setStep('banchi');
  };

  const finish = (p: AddressParts) => onDone(composeAddress(p), p);

  /* ───────── 画面 ───────── */

  const header = useMemo(() => [parts.prefecture, parts.city, parts.town].filter(Boolean).join(''), [parts]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3" data-testid="address-picker">
      <div className="flex shrink-0 items-center gap-3">
        <h2 className="shrink-0 text-3xl font-bold text-slate-900">{t('counterTablet.address.label')}</h2>
        {/* いま決まっているところ。客が「どこまで進んだか」を常に見える形にする */}
        <div className="min-w-0 flex-1">
          {header && step !== 'banchi' && (
            <div className="truncate rounded-2xl bg-green-50 px-4 py-2 text-xl font-bold text-green-900"
                 data-testid="address-picker-chosen">
              {parts.postalCode && <span className="mr-3 text-lg font-normal">〒{formatPostalCode(parts.postalCode)}</span>}
              {header}
            </div>
          )}
        </div>
        <button type="button" onClick={onCancel}
          className="counter-press min-h-[56px] w-32 shrink-0 rounded-2xl border-2 border-slate-300 bg-white text-xl font-semibold text-slate-700"
          data-testid="address-picker-cancel">
          {t('counterTablet.address.close')}
        </button>
      </div>

      {step === 'code' && (
        <CodeStep t={t} busy={busy} miss={codeMiss}
          value={parts.postalCode}
          onChange={(v) => { setParts((p) => ({ ...p, postalCode: v })); setCodeMiss(false); }}
          onSubmit={lookupByCode}
          onGiveUp={() => setStep('prefecture')}
          onPartialEdit={onPartialEdit} />
      )}

      {step === 'prefecture' && (
        <PrefectureStep t={t} regions={regions} onPick={pickPrefecture}
          onBackToCode={() => setStep('code')} />
      )}

      {step === 'city' && (
        <ListStep
          testId="address-city"
          t={t}
          busy={busy}
          kanaRows={kanaRows}
          active={cityKana}
          onFilter={filterCities}
          items={cities.map((c) => ({ key: c.city, label: c.city }))}
          onPick={pickCity}
          onBack={() => setStep('prefecture')}
          emptyHint={t('counterTablet.address.emptyHint')}
        />
      )}

      {step === 'town' && (
        <ListStep
          testId="address-town"
          t={t}
          busy={busy}
          kanaRows={kanaRows}
          active={townKana}
          onFilter={filterTowns}
          items={towns.map((x) => ({ key: x.town, label: x.town }))}
          onPick={pickTown}
          onBack={() => setStep(parts.postalCode ? 'code' : 'city')}
          emptyHint={t('counterTablet.address.emptyHint')}
        />
      )}

      {step === 'banchi' && (
        <BanchiStep t={t} parts={parts}
          onChange={setParts}
          onDone={finish}
          onChangeCode={() => { setParts((p) => ({ ...p, postalCode: '' })); setCodeMiss(false); setStep('code'); }}
          onBack={() => setStep(banchiFromCode ? 'code' : parts.town ? 'town' : 'city')} />
      )}

      {/* 橙の点線＝とばす口（草稿 v3.2 の統一規則）。押してもすぐには飛ばさず、親が一度頼む */}
      {onSkip && (
        <button type="button" onClick={onSkip}
          className="counter-press min-h-[56px] w-full shrink-0 rounded-2xl border-2 border-dashed border-amber-500 bg-amber-50 text-xl font-bold text-amber-800"
          data-testid="address-picker-skip">
          {t('counterTablet.address.skip')}
        </button>
      )}
    </div>
  );
}

/* ══════════════════ 郵便番号の数字盤 ══════════════════ */

function CodeStep({ t, value, onChange, onSubmit, onGiveUp, onPartialEdit, busy, miss }: {
  t: (k: TranslationKey) => string; value: string; onChange: (v: string) => void;
  onSubmit: (code: string) => void; onGiveUp: () => void; onPartialEdit?: () => void; busy: boolean; miss: boolean;
}) {
  const digits = digitsOnly(value);
  const push = (d: string) => {
    const next = (digits + d).slice(0, 7);
    onChange(next);
    // 判断は純関数に寄せる —— ここで length === 7 と書くと、
    // 桁数の口径が画面と後端の 2 か所に分かれる
    if (isCompletePostalCode(next)) onSubmit(next);
  };
  return (
    <div className="flex min-h-0 flex-1 gap-5" data-testid="address-code">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <p className="text-xl text-slate-600">{t('counterTablet.address.codeHint')}</p>
        {/* 入力欄の見た目（枠つき）。中身は数字盤でしか変わらない —— 系統鍵盤は出さない */}
        <div className="flex min-h-[96px] items-center gap-3 rounded-2xl border-[3px] border-blue-600 bg-white px-5 ring-4 ring-blue-100">
          <span className="text-4xl font-bold text-slate-400">〒</span>
          <span className="font-mono text-5xl font-bold tracking-[0.12em] text-slate-900" data-testid="address-code-value">
            {formatPostalCode(digits) || <span className="text-slate-300">123-4567</span>}
          </span>
        </div>
        {miss && (
          <p className="text-xl text-amber-700" data-testid="address-code-miss">
            {t('counterTablet.address.codeMiss')}
          </p>
        )}
        <div className="flex-1" />
        {/* G-7 の逆向き: 番号が分からなかったときの出口 */}
        <button type="button" onClick={onGiveUp}
          className="counter-press min-h-[64px] w-full rounded-2xl border-2 border-slate-300 bg-white text-2xl font-semibold text-slate-700"
          data-testid="address-code-giveup">
          {t('counterTablet.address.dontKnowCode')}
        </button>
        {onPartialEdit && (
          <button type="button" onClick={onPartialEdit}
            className="counter-press min-h-[56px] w-full rounded-2xl text-xl font-semibold text-blue-700"
            data-testid="address-partial-edit">
            {t('counterTablet.address.partialEdit')}
          </button>
        )}
      </div>
      <div className="grid w-[46%] shrink-0 grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <NumKey key={d} d={d} onPress={push} disabled={busy} />
        ))}
        <button type="button" onClick={() => onChange('')} disabled={busy}
          className="counter-press min-h-[72px] rounded-2xl bg-white text-xl font-semibold text-slate-600 ring-1 ring-slate-300"
          data-testid="address-code-clear">{t('counterTablet.address.clear')}</button>
        <NumKey d="0" onPress={push} disabled={busy} />
        <DeleteKey t={t} disabled={busy} onPress={() => onChange(digitsOnly(value).slice(0, -1))} testId="address-code-back" />
      </div>
    </div>
  );
}

/** 削除キー（D1・長押しで消し続ける）。中身は最新の値から 1 字ずつ —— 繰り返し中に古い値へ戻らないよう親の最新値を読む */
function DeleteKey({ t, onPress, disabled, testId }: {
  t: (k: TranslationKey) => string; onPress: () => void; disabled?: boolean; testId: string;
}) {
  const press = useRepeatPress(onPress, disabled);
  return (
    <button type="button" {...press} disabled={disabled} aria-label={t('counterTablet.address.backspace')}
      className="counter-press grid min-h-[72px] place-items-center rounded-2xl bg-slate-200 text-slate-700 disabled:opacity-50"
      style={{ touchAction: 'manipulation', WebkitTouchCallout: 'none', userSelect: 'none' }}
      data-testid={testId}>
      <BackspaceIcon />
    </button>
  );
}

function NumKey({ d, onPress, disabled, label, testId }: {
  d: string; onPress: (d: string) => void; disabled?: boolean; label?: string; testId?: string;
}) {
  return (
    <button type="button" onClick={() => onPress(d)} disabled={disabled}
      className="counter-press min-h-[64px] rounded-2xl bg-white text-4xl font-bold text-slate-900 shadow-sm ring-1 ring-slate-300 disabled:opacity-50"
      data-testid={testId ?? `address-num-${d}`}>
      {label ?? d}
    </button>
  );
}

/* ══════════════════ A2 都道府県（地方でまとめる） ══════════════════ */

function PrefectureStep({ t, regions, onPick, onBackToCode }: {
  t: (k: TranslationKey) => string; regions: RegionRow[];
  onPick: (p: string) => void; onBackToCode: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col gap-3 overflow-y-auto" data-testid="address-prefecture">
      {regions.map((r) => (
        <div key={r.name} className="flex items-start gap-3">
          {/* 地方名は<b>押す物ではなく道標</b>（裁定 G-6） */}
          <div className="w-24 shrink-0 pt-3 text-right text-lg font-bold text-neutral-500">{r.name}</div>
          <div className="flex flex-1 flex-wrap gap-2">
            {r.prefectures.map((p) => (
              <button key={p} type="button" onClick={() => onPick(p)}
                className="counter-press min-h-[56px] min-w-[104px] rounded-xl border-2 border-neutral-300 px-3 text-xl"
                data-testid={`address-pref-${p}`}>
                {p}
              </button>
            ))}
          </div>
        </div>
      ))}
      {/* G-7: 入ってから思い出した客の戻り道 */}
      <button type="button" onClick={onBackToCode}
        className="counter-press mt-2 min-h-[56px] w-full shrink-0 rounded-2xl text-xl text-blue-700"
        data-testid="address-back-to-code">
        {t('counterTablet.address.backToCode')}
      </button>
    </div>
  );
}

/* ══════════════════ A3/A4 市区町村・町名（五十音の絞りつき） ══════════════════ */

function ListStep({ testId, t, items, kanaRows, active, onFilter, onPick, onBack, busy, emptyHint }: {
  testId: string; t: (k: TranslationKey) => string;
  items: { key: string; label: string }[];
  kanaRows: string[]; active: string;
  onFilter: (row: string) => void; onPick: (key: string) => void; onBack: () => void;
  busy: boolean; emptyHint: string;
}) {
  return (
    <div className="flex flex-1 flex-col gap-3 overflow-hidden" data-testid={testId}>
      {/* 五十音の絞り。「すべて」は<b>常に押せる</b>（出口） */}
      <div className="flex shrink-0 flex-wrap gap-2">
        <FilterKey label={t('counterTablet.address.all')} value="" active={active} onPick={onFilter}
          testId={`${testId}-kana-all`} />
        {kanaRows.map((row) => (
          <FilterKey key={row} label={row} value={row} active={active} onPick={onFilter}
            testId={`${testId}-kana-${row}`} />
        ))}
      </div>
      <div className="flex-1 overflow-y-auto" data-testid={`${testId}-list`}>
        {items.length === 0 && !busy ? (
          <p className="p-6 text-center text-xl text-neutral-500" data-testid={`${testId}-empty`}>{emptyHint}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {items.map((it) => (
              <button key={it.key} type="button" onClick={() => onPick(it.key)}
                className="counter-press min-h-[64px] rounded-xl border-2 border-neutral-300 px-4 text-2xl"
                data-testid={`${testId}-item`}>
                {it.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <button type="button" onClick={onBack}
        className="counter-press min-h-[56px] w-full shrink-0 rounded-2xl text-xl text-neutral-500"
        data-testid={`${testId}-back`}>
        {t('counterTablet.back')}
      </button>
    </div>
  );
}

function FilterKey({ label, value, active, onPick, testId }: {
  label: string; value: string; active: string; onPick: (v: string) => void; testId: string;
}) {
  const on = active === value;
  return (
    <button type="button" onClick={() => onPick(value)} data-testid={testId}
      className={`counter-press min-h-[56px] min-w-[56px] rounded-xl border-2 px-3 text-xl ${
        on ? 'border-blue-600 bg-blue-50 font-bold text-blue-700' : 'border-neutral-300'}`}>
      {label}
    </button>
  );
}

/* ══════════════════ A5 番地（数字盤）＋ 建物（任意） ══════════════════ */

function BanchiStep({ t, parts, onChange, onDone, onChangeCode, onBack }: {
  t: (k: TranslationKey) => string; parts: AddressParts;
  onChange: (p: AddressParts) => void; onDone: (p: AddressParts) => void;
  onChangeCode: () => void; onBack: () => void;
}) {
  // 長押しの繰り返しで古い parts を掴まないよう、最新値を ref で読む
  const latest = useRef(parts);
  latest.current = parts;
  const push = (ch: string) => onChange({ ...latest.current, banchi: latest.current.banchi + ch });
  const removeLast = () => {
    const b = latest.current.banchi;
    // 「丁目」は 1 つのキーで入るので 1 回で消す
    onChange({ ...latest.current, banchi: b.endsWith('丁目') ? b.slice(0, -2) : b.slice(0, -1) });
  };
  const preview = composeAddress(parts);
  return (
    <div className="flex min-h-0 flex-1 gap-5" data-testid="address-banchi">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="rounded-2xl bg-green-50 px-4 py-2 text-green-900" data-testid="address-picker-chosen">
          {parts.postalCode && <span className="mr-3 text-lg">〒{formatPostalCode(parts.postalCode)}</span>}
          <span className="text-2xl font-bold">{[parts.prefecture, parts.city, parts.town].filter(Boolean).join('')}</span>
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-lg font-semibold text-slate-600">{t('counterTablet.address.banchiLabel')}</span>
          <div className="flex min-h-[72px] items-center rounded-2xl border-[3px] border-blue-600 bg-white px-5 font-mono text-4xl font-bold text-slate-900 ring-4 ring-blue-100"
            data-testid="address-banchi-value">
            {parts.banchi || <span className="text-slate-300">1-2-3</span>}
          </div>
        </label>
        {/* 建物名だけは日本語 IME が要る。任意なので空のまま進める */}
        <input
          value={parts.building}
          onChange={(e) => onChange({ ...latest.current, building: e.target.value })}
          placeholder={t('counterTablet.address.buildingPlaceholder')}
          lang="ja"
          className="w-full shrink-0 rounded-2xl border-2 border-slate-300 bg-white p-4 text-2xl text-slate-900"
          style={{ colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a', WebkitTextFillColor: '#0f172a' }}
          data-testid="address-building"
        />
        <div className="rounded-2xl bg-slate-50 px-4 py-2" data-testid="address-preview">
          <span className="text-base text-slate-500">{t('counterTablet.address.previewLabel')}</span>
          <p className="break-words text-2xl font-bold text-slate-900">{preview}</p>
        </div>
        <div className="flex-1" />
        <button type="button" onClick={() => onDone(parts)} disabled={!parts.banchi}
          style={{ minHeight: 'var(--counter-primary-h, 72px)' }}
          className="counter-press w-full shrink-0 rounded-2xl bg-blue-600 text-3xl font-bold text-white disabled:bg-neutral-200 disabled:text-neutral-500"
          data-testid="address-banchi-done">
          {t('counterTablet.address.useThis')}
        </button>
        <div className="flex shrink-0 gap-3">
          <button type="button" onClick={onBack}
            className="counter-press min-h-[52px] flex-1 rounded-2xl text-xl text-slate-500"
            data-testid="address-banchi-back-step">
            {t('counterTablet.back')}
          </button>
          <button type="button" onClick={onChangeCode}
            className="counter-press min-h-[52px] flex-1 rounded-2xl text-xl font-semibold text-blue-700"
            data-testid="address-change-code">
            {t('counterTablet.address.changeCode')}
          </button>
        </div>
      </div>
      <div className="grid w-[42%] shrink-0 grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <NumKey key={d} d={d} onPress={push} />
        ))}
        <NumKey d="丁目" label={t('counterTablet.address.chome')} onPress={push} testId="address-banchi-chome" />
        <NumKey d="0" onPress={push} />
        <NumKey d="-" label="−" onPress={push} testId="address-banchi-hyphen" />
        <div className="col-span-3 grid">
          <DeleteKey t={t} onPress={removeLast} testId="address-banchi-back" />
        </div>
      </div>
    </div>
  );
}
