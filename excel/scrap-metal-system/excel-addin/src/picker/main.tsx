// 1 行目: 鍵をメモリへ（frontend の組件が localStorage を読む前に）
import './authShim';
import '@/styles/index.css';
import './picker.css';
import { reserveStrip } from './stripSpace';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ProductSelector from '@/components/ProductSelector';
import PrintResultDialog from '@/components/PrintResultDialog';
import TabCloseDialog from '@/components/TabCloseDialog';
import PlateQuickEntry, { type PlateQuickEntryHandle } from '@/components/PlateQuickEntry';
import AnchoredOverlay from '@/components/common/AnchoredOverlay';
import { customerApi } from '@/api/customers';
import { plateDetailsGoToMaster } from '@/utils/currentVisitVehicle';
import type { Customer } from '@/types';
import type { SlipTabState } from '@/types';
import { useI18n } from '@/i18n/useI18n';
import GlobalToaster from '@/components/GlobalToaster';
import { productApi } from '@/api/products';
import { useAuthStore } from '@/stores/useAuthStore';
import type { Product } from '@/types';
import { isPickerMsg, pickerMsg, type PickerMsg, type PlateReq, type PrintView, type TabCloseTab } from '../pickerBridge';
import { plateWrite } from '../plateDetail';
import { noAutocorrect } from '../pickerInputs';
import client from '@/api/client';
import { installPickerAuth, loginCodeKey, pickerLoginCode } from '../pickerSession';
import { cutOff, keepGet, loadProducts, offlineNote, recallGet, saveProducts, stampSync } from '../pickerCache';

/**
 * 大窓の上の iframe。中身は Web の ProductSelector そのもの（写しを作らない・大王 11-18「必须一样」）。
 * 大窓とは postMessage だけ（pickerBridge.ts）。品目は Web と同じ productApi で取る。
 */
// 言語: Excel は日本語だけ（大王 11-19・uiLocale.ts）。authShim が Web の store を読み込む前に固定する

const post = (m: PickerMsg) => window.parent.postMessage(m, location.origin);

/* 期限切れ・断網の帯（Web の組件は変えず、その上に 1 本だけ重ねる）。帯の状態は App の外から変わるので購読式 */
type Strip = { expired: boolean; offline: boolean };
let strip: Strip = { expired: false, offline: false };
const stripSubs = new Set<() => void>();
const setStrip = (p: Partial<Strip>) => { strip = { ...strip, ...p }; stripSubs.forEach((f) => f()); };

// 401 で /login へ飛ばさない。面板で入り直したら断られた要求を出し直す（pickerSession.ts）
// /auth/me が loginCode を返したら、この操作員の分を本機（ブックごと）に覚える。前の版の session（loginCode 無し）でも、
// 次に大窓を開き直したとき断網で同じ鍵を読めるように
useAuthStore.subscribe((st) => { if (st.loginCode && st.operatorId != null) localStorage.setItem(loginCodeKey(st.operatorId), st.loginCode); });
const auth = installPickerAuth(client as never, { onExpired: () => post(pickerMsg('expired')), onWaiting: (w) => setStrip({ expired: w }) });
// いつ取れたか（断網の一言の時刻）と、つながっているか
client.interceptors.response.use((r) => {
  if (String(r.config?.method).toLowerCase() === 'get' && String(r.config?.url ?? '').startsWith('/product-selector-templates')) stampSync(localStorage, 'templates', Date.now());
  keepGet(localStorage, r.config?.method, r.config?.url, r.data);
  setStrip({ offline: false });
  return r;
}, (e) => {
  if (!cutOff(e)) return Promise.reject(e);
  setStrip({ offline: true });
  // 分類・★は写しで答える（並びを最後に取れた時のままにする）。写しが無ければ従来どおり失敗
  const kept = recallGet(localStorage, e?.config?.method, e?.config?.url);
  return kept == null ? Promise.reject(e) : { data: kept, status: 200, statusText: 'OK (xl 写し)', headers: {}, config: e.config };
});

function App() {
  const [products, setProducts] = useState<Product[]>([]);
  const [open, setOpen] = useState<Extract<PickerMsg, { t: 'open' }> | null>(null);
  const [operatorId, setOperatorId] = useState<number>();
  // B1: 印刷の確認（Web の PrintResultDialog）。中身は大窓が送ってくる。処理中・失敗も同じ便りで差し替わる
  const [print, setPrint] = useState<PrintView | null>(null);
  // B2: 標签の × で聞く箱（Web の TabCloseDialog）。閉じる／戻るの中身は大窓
  const [closing, setClosing] = useState<TabCloseTab | null>(null);
  // 車牌詳細（Web の PlateQuickEntry）。中身は大窓が送ってくる
  const [plate, setPlate] = useState<PlateReq | null>(null);
  // 品目（価格）: 取れたらブックごとの写しへ。断網なら最後に取れた写しで出す（帯に「○時○分の内容」）
  const load = () => productApi.getAll()
    .then((r) => { setProducts(r.data); saveProducts(localStorage, r.data, Date.now()); })
    .catch((e) => {
      if (!cutOff(e)) return;
      const c = loadProducts<Product>(localStorage);
      if (c) setProducts((cur) => (cur.length ? cur : c.list));
    });
  useEffect(() => { setProducts((cur) => (cur.length ? cur : loadProducts<Product>(localStorage)?.list ?? cur)); }, []);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== location.origin || !isPickerMsg(e.data)) return;
      const m = e.data;
      if (m.t === 'session') {
        useAuthStore.getState().login(m.token, m.operatorId, m.operatorName, m.role, false, pickerLoginCode(m.loginCode, localStorage.getItem(loginCodeKey(m.operatorId))));
        setOperatorId(m.operatorId);
        if (auth.waiting()) auth.renewed(); // 面板で入り直した: 待っていた要求を出し直す（品目もその中）
        else void load();
      } else if (m.t === 'print') {
        setPrint(m.view);
      } else if (m.t === 'printClose') {
        setPrint(null);
      } else if (m.t === 'tabClose') {
        setClosing(m.tab);
      } else if (m.t === 'tabCloseHide') {
        setClosing(null);
      } else if (m.t === 'plate') {
        setPlate(m.req);
      } else if (m.t === 'plateHide') {
        setPlate(null);
      } else if (m.t === 'open') {
        (window as any).__openAt = performance.now();
        setOpen(m);
      }
    };
    window.addEventListener('message', on);
    post(pickerMsg('ready'));
    return () => window.removeEventListener('message', on);
  }, []);
  useEffect(() => {
    if (!open) return;
    const since = () => performance.now() - ((window as any).__openAt ?? 0);
    // 描画確定（commit）で知らせる。iframe 内の rAF は Mac Excel では来なかったので、次フレームは大窓側で取る
    post(pickerMsg('shown', { ms: since() }));
  }, [open]);
  if (print) return <><GlobalToaster /><PrintHost view={print} /></>;
  if (plate) return <><GlobalToaster /><PlateHost req={plate} onDone={() => setPlate(null)} /></>;
  if (closing) {
    // 1 枚だけ（加载项の × は今の標签だけ閉じる）。保存・下書きの釦は渡さない: 加载项の保存は印刷へ進む流れで、サーバー下書きも無い
    const act = (a: 'close' | 'cancel') => { setClosing(null); post(pickerMsg('tabCloseAct', { act: a })); };
    return (
      <>
        <GlobalToaster />
        <TabCloseDialog
          open
          action={{ type: 'single', tabId: closing.id }}
          unsavedTabs={[closing as unknown as SlipTabState]}
          onConfirmClose={() => act('close')}
          onCancel={() => act('cancel')}
        />
      </>
    );
  }
  if (!open) return <GlobalToaster />;
  const close = () => { auth.abandoned(); setOpen(null); post(pickerMsg('close')); };
  return (
    <>
      <GlobalToaster />
      <StatusStrip onClose={close} />
      <ProductSelector
        products={products}
        onSelect={(p) => { setOpen(null); post(pickerMsg('select', { product: { id: p.id, name: p.name } })); }}
        onClose={close}
        operatorId={open.operatorId ?? operatorId}
        onPriceUpdate={(id, price) => setProducts((ps) => ps.map((x) => (x.id === id ? { ...x, unitPrice: price } : x)))}
        onProductsChanged={() => void load()}
        salePriceRefs={open.sale ? new Map(open.saleRefs ?? []) : null}
      />
    </>
  );
}

/**
 * 「印刷は成功しましたか？」= Web の PrintResultDialog（開単画面と同じ文言・同じ色・同じ Enter）。
 * 3 つの釦の中身は大窓（印刷済・台帳への書き込み・二重押しの番）。ここは押したことを知らせるだけ
 */
function PrintHost({ view }: { view: PrintView }) {
  const { t } = useI18n();
  const act = (a: 'success' | 'retry' | 'skip' | 'close') => post(pickerMsg('printAct', { act: a }));
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      // Esc＝何も送らずに戻る（前の箱と同じ）。⌘P/Ctrl+P＝再印刷（iframe 自身を印刷させない）
      if (e.key === 'Escape') { e.preventDefault(); act('close'); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); act('retry'); }
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);
  return (
    <PrintResultDialog
      ariaLabel={t('slip.printConfirm.aria')}
      title={t('slip.printConfirm.title')}
      slipType={view.slipType}
      slipStatus={view.slipStatus}
      slipNo={view.slipNo}
      customerName={view.customerName}
      paymentMethod={view.paymentMethod}
      totalAmount={view.totalAmount}
      saleBreakdown={view.saleBreakdown}
      statusLine={view.status || undefined}
      labels={{ retry: t('slip.printConfirm.retry'), success: t('slip.printConfirm.success'), skip: t('slip.printConfirm.skip') }}
      onRetry={() => act('retry')}
      onSuccess={() => { if (!view.busy) act('success'); }}
      onSkip={() => act('skip')}
      footnote={t('slip.printConfirm.note')}
    />
  );
}

/**
 * 車牌詳細 = Web の PlateQuickEntry（開単画面と同じ 1080×730・外を押すと保存して閉じる・askOverwrite なし）。
 * 「完了」の書き込みは Web SlipForm の handleConfirmPlate と同じ: 選んだ客の主档へ変えた欄だけ（空は書かない）・
 * 開いた時の値を expected* に付け、409 なら返ってきた最新を基準に 1 回だけやり直す・档案の車ではない車はこの伝票だけ（裁定 204）。
 * 客なし（新客）は書かずにこの伝票へ。結果の 3 項は大窓へ返す（伝票に載せる）
 */
function PlateHost({ req, onDone }: { req: PlateReq; onDone: () => void }) {
  const { t } = useI18n();
  const [region, setRegion] = useState(req.region);
  const [cls, setCls] = useState(req.plateClass);
  const [kana, setKana] = useState(req.kana);
  const [saving, setSaving] = useState(false);
  const entry = useRef<PlateQuickEntryHandle>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const base = { region: req.region, plateClass: req.plateClass, kana: req.kana };
  const done = (wrote: 'master' | 'slip' | 'none', note: string) => post(pickerMsg('plateDone', { region, plateClass: cls, kana, wrote, note }));
  const confirm = async (): Promise<boolean> => {
    const parts = (w: { plateRegion?: string; plateClass?: string; plateKana?: string }) => [w.plateRegion, w.plateClass, w.plateKana].filter(Boolean).join(' ');
    const next = { region, plateClass: cls, kana };
    if (req.customerId == null) { done('none', ''); return true; }
    const edited = plateWrite(base, next);
    if (!Object.keys(edited).length) { done('none', ''); return true; }
    setSaving(true);
    try {
      const master = (await customerApi.getById(req.customerId)).data.plateNo;
      if (!plateDetailsGoToMaster(req.plateNo, master, req.customerId, req.historyCar as never)) {
        done('slip', t('slip.plate.savedThisSlipOnly', { parts: parts(edited) }));
        return true;
      }
      let used = base;
      for (let attempt = 0; ; attempt++) {
        const wrote = plateWrite(used, next);
        if (!Object.keys(wrote).length) { done('none', ''); return true; }
        try {
          await customerApi.updatePlateDetails(req.customerId, {
            expectedPlateRegion: used.region, expectedPlateClass: used.plateClass, expectedPlateKana: used.kana, ...wrote,
          } as never);
          done('master', t('slip.plate.saved', { parts: parts(wrote) }));
          return true;
        } catch (err) {
          const res = (err as { response?: { status?: number; data?: { current?: Customer } } } | null)?.response;
          const latest = res?.data?.current;
          if (attempt === 0 && res?.status === 409 && latest) {
            used = { region: latest.plateRegion || latest.region || '', plateClass: latest.plateClass || '', kana: latest.plateKana || '' };
            continue;
          }
          throw err;
        }
      }
    } catch {
      // 主档へ書けない（断網・競合のやり直しも駄目）: 窓に閉じ込めない。この伝票にだけ載せて、そう言う（宁可记错也不挡营业）
      done('slip', `顧客台帳へ保存できませんでした。この伝票にだけ記録：${parts(edited)}`);
      return true;
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <div ref={anchor} aria-hidden="true" style={{ position: 'fixed', left: '50%', top: 0, width: 1, height: 1 }} />
      <AnchoredOverlay getAnchor={() => anchor.current} width={1080} maxHeight={730}
        className="customer-search-panel entry-plate-overlay" label={t('slip.plate.detail')} backdrop
        viewportModal onDismiss={() => { if (!saving) entry.current?.finish(); }}>
        <PlateQuickEntry
          ref={entry}
          customerId={req.customerId}
          customerLabel={req.customerLabel || undefined}
          plateNo={req.plateNo}
          region={region}
          plateClass={cls}
          kana={kana}
          initialRegion={req.customerId ? req.region : ''}
          initialPlateClass={req.customerId ? req.plateClass : ''}
          initialKana={req.customerId ? req.kana : ''}
          onRegionChange={setRegion}
          onClassChange={setCls}
          onKanaChange={setKana}
          onConfirm={confirm}
          askOverwrite={false}
          onClearAll={() => { setRegion(''); setCls(''); setKana(''); }}
          onClose={() => { onDone(); post(pickerMsg('plateClose')); }}
        />
      </AnchoredOverlay>
    </>
  );
}

/** 期限切れ・断網の帯。出口は「閉じる」（面板で入り直せば帯は消えて続く） */
function StatusStrip({ onClose }: { onClose: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); stripSubs.add(f); return () => { stripSubs.delete(f); }; }, []);
  const text = strip.expired
    ? 'ログインの期限が切れました。ログインし直すと、このまま続きます'
    : strip.offline ? offlineNote(localStorage, Date.now()) : '';
  const ref = useRef<HTMLDivElement>(null);
  // 帯の高さぶん選品窓の下を空ける（帯が操作説明と件数の行を隠さない）。消えたら戻す
  useLayoutEffect(() => {
    reserveStrip(document, text && ref.current ? ref.current.getBoundingClientRect().height : 0);
  }, [text]);
  useEffect(() => () => reserveStrip(document, 0), []);
  if (!text) return null;
  return (
    <div ref={ref} role="status" data-xl-strip={strip.expired ? 'expired' : 'offline'}
      className={`fixed inset-x-0 bottom-0 z-[2000] flex items-center justify-center gap-3 px-4 py-2 text-sm font-medium ${strip.expired ? 'bg-amber-100 text-amber-900' : 'bg-slate-800 text-white'}`}>
      <span>{text}</span>
      {strip.expired && (
        <button type="button" onClick={() => post(pickerMsg('expired'))} className="rounded-md bg-amber-700 px-3 py-1 font-semibold text-white hover:bg-amber-800">ログイン</button>
      )}
      {strip.expired && (
        <button type="button" onClick={onClose} className="rounded-md border border-amber-700/40 bg-white px-3 py-1 text-amber-900 hover:bg-amber-50">閉じる</button>
      )}
    </div>
  );
}

// Mac の Excel の自動更正の小泡（「Dou ×」）を出さない。組件は変えず、描画前から見張る
noAutocorrect(document.body);
createRoot(document.getElementById('root')!).render(<App />);
