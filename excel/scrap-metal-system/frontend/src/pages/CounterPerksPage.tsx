import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import PageHeader from '../components/PageHeader';
import { Alert, Button, Card, Modal } from '../components/ui';
import SelectMenu from '../components/ui/SelectMenu';
import Switch from '../components/ui/Switch';
import { useI18n } from '../i18n/useI18n';
import { useAuthStore } from '../stores/useAuthStore';
import { getApiErrorMessage } from '../api/client';
import {
  perkAdminApi, type CounterPerk, type PerkAdminState, type PerkCategory, type PerkDisplayMode, type PerkOpenVideo, type PhotoAssist,
} from '../api/counterPerks';
import {
  applyPerkOrder, fitWithin, nameAfterAssist, parseSpecialMinYen, perkFormProblem, perkOrderAfterDrop, perkPickTimeoutOptions, perksOnTray, perksOverflow,
  photoAssistView, sortPerks, splitDataUrl,
} from '../utils/counterPerkAdmin';
import { perkKanbanPosterSrc, perkOpenVideoSrc } from '../utils/counterPerkFlow';
import { PERK_SPECIAL_PICK_TIMEOUT_MS } from '../utils/counterPerk';
import { perkIntroVideoView } from '../utils/counterPerkIntroView';

/** K＝看板娘（V225・既定）。A/B/C は残して切り替えられる（大王 2026-11-21） */
const VIDEOS: PerkOpenVideo[] = ['K', 'A', 'B', 'C'];
const PERK_DISPLAY_MODES: PerkDisplayMode[] = ['NEW', 'CLASSIC', 'OFF'];

/**
 * 管理頁「特典」（大王 2026-10-25・D 草稿 MreiqSQC51Cz1jxUbPMuZZ）。5 万以上の客に OCR が出す盆の中身。
 *
 * <ul>
 *   <li>開閉は全操作員（品切れをその場で閉じる）。品の追加・編集・削除・並べ替え・分類・開場の動画は ADMIN だけ（後端も同じ）</li>
 *   <li>並べ替えは落とした瞬間に保存。盆に出るのは開いている品の上から 6 件（札「iPad に出る」）</li>
 *   <li>特典を出す金額の下限（V185・大王 2026-10-28「做成后台可调」）は ADMIN だけ変えられる。操作員には値だけ見せる</li>
 *   <li>写真は長い辺 1024px の JPEG に縮めて上げる。AI は修図の前後を並べ、「この写真を使う」を押したときだけ差し替える</li>
 * </ul>
 * 判断は `utils/counterPerkAdmin.ts`。
 */
export default function CounterPerksPage() {
  const { t } = useI18n();
  const isAdmin = useAuthStore((s) => s.role === 'ADMIN');
  const [state, setState] = useState<PerkAdminState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState<CounterPerk | 'new' | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await perkAdminApi.state());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (!state) {
    return (
      <div className="p-4 md:p-6">
        <PageHeader title={t('counterPerks.title')} />
        {loadFailed
          ? <Alert variant="error">{t('counterPerks.loadFailed')} <Button size="sm" variant="secondary" onClick={() => void load()}>{t('counterPerks.retry')}</Button></Alert>
          : <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-56 animate-pulse rounded-xl bg-surface-alt" />)}</div>}
      </div>
    );
  }

  const perks = sortPerks(state.perks);
  const onTray = perksOnTray(perks, state.trayMax);
  const overflow = perksOverflow(perks, state.trayMax);
  const categoryOf = (id: number) => state.categories.find((c) => c.id === id);

  const onDragEnd = async (e: DragEndEvent) => {
    const ids = perkOrderAfterDrop(perks, Number(e.active.id), e.over ? Number(e.over.id) : null);
    if (!ids) return;
    setState({ ...state, perks: applyPerkOrder(state.perks, ids) });
    try {
      await perkAdminApi.reorder(ids);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('counterPerks.saveFailed')));
      void load();
    }
  };

  const toggle = async (perk: CounterPerk) => {
    setState({ ...state, perks: state.perks.map((p) => (p.id === perk.id ? { ...p, enabled: !perk.enabled } : p)) });
    try {
      await perkAdminApi.setEnabled(perk.id, !perk.enabled);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('counterPerks.saveFailed')));
      void load();
    }
  };

  const setMode = async (m: PerkDisplayMode) => {
    if (!isAdmin || m === (state.displayMode ?? 'CLASSIC')) return;
    setState({ ...state, displayMode: m });
    try {
      await perkAdminApi.setDisplayMode(m);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('counterPerks.saveFailed')));
      void load();
    }
  };

  const introView = perkIntroVideoView(state.displayMode);
  const setVideo = async (v: PerkOpenVideo) => {
    if (!isAdmin || v === state.openVideo) return;
    setState({ ...state, openVideo: v });
    try {
      await perkAdminApi.setVideo(v);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('counterPerks.saveFailed')));
      void load();
    }
  };

  return (
    <div className="p-4 md:p-6" data-testid="counter-perks-page">
      <PageHeader
        title={t('counterPerks.title')}
        subtitle={t('counterPerks.subtitle', { n: state.trayMax })}
        actions={isAdmin ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setCategoriesOpen(true)}>{t('counterPerks.category.manage')}</Button>
            <Button onClick={() => setEditing('new')} disabled={state.categories.length === 0} data-testid="perk-admin-add"
              title={state.categories.length === 0 ? t('counterPerks.addNeedsCategory') : undefined}>{t('counterPerks.add')}</Button>
          </div>
        ) : undefined}
      />

      {/* C1（/evolve OCR 受付 v1）: 灰色の釦は理由を言う。役割で決まる 1 行なので、管理者にも同じ高さの席を置き
          「分類が 0 で品を追加できない」をここで言う（分類を作った瞬間に字が消えても下は動かない・裁定 111） */}
      {!isAdmin
        ? <p className="mb-3 text-sm text-content-secondary">{t('counterPerks.operatorHint')}</p>
        : <p data-no-jump="reserved" className="mb-3 min-h-[1.25rem] text-sm text-amber-800 dark:text-amber-300" data-testid="perk-admin-add-reason">
          {state.categories.length === 0 ? t('counterPerks.addNeedsCategory') : ''}
        </p>}

      {/* 特典の新版／旧版／関（大王 2026-12-09 ⑬・V238）。既定は旧版＝上線しても今まで通り */}
      <Card className="mb-4 p-3">
        <p className="mb-2 text-sm font-bold text-content">{t('counterPerks.mode.title')}</p>
        <div className="inline-flex overflow-hidden rounded-lg border border-line" role="group">
          {PERK_DISPLAY_MODES.map((m) => (
            <button key={m} type="button" disabled={!isAdmin} onClick={() => void setMode(m)}
              aria-pressed={(state.displayMode ?? 'CLASSIC') === m}
              className={`min-w-[88px] px-4 py-2 text-sm font-bold disabled:cursor-default ${(state.displayMode ?? 'CLASSIC') === m ? 'bg-[#0071e3] text-white' : 'bg-surface text-content'}`}
              data-testid="perk-admin-mode" data-mode={m}>
              {t(`counterPerks.mode.${m}`)}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-content-secondary">{t('counterPerks.mode.hint')}</p>
      </Card>

      <SpecialMinCard key={state.specialMinYen} value={state.specialMinYen} canEdit={isAdmin}
        onSaved={(yen) => setState((s) => (s ? { ...s, specialMinYen: yen } : s))} />

      <PickTimeoutCard value={state.pickTimeoutSec ?? PERK_SPECIAL_PICK_TIMEOUT_MS / 1000} choices={state.pickTimeoutChoices}
        canEdit={isAdmin} onSaved={(sec) => setState((s) => (s ? { ...s, pickTimeoutSec: sec } : s))} />

      <Card className="mb-4 p-3">
        <p className="mb-2 text-sm font-bold text-content">{t('counterPerks.video.title')}</p>
        {/* 新版は固定の 1 本しか流さない。4 択の格子は残して高さを保ち、その上に重ねる（裁定 111） */}
        <div className="relative md:max-w-3xl">
        <div className={`grid grid-cols-2 gap-2 md:grid-cols-4 ${introView.fixedNew ? 'invisible' : ''}`}
          aria-hidden={introView.fixedNew || undefined} data-testid="perk-admin-video-choices">
          {VIDEOS.map((v) => (
            <button key={v} type="button" disabled={!isAdmin || !introView.choicesEnabled} onClick={() => void setVideo(v)}
              title={isAdmin ? undefined : t('counterPerks.video.adminOnly')}
              aria-pressed={state.openVideo === v}
              className={`overflow-hidden rounded-lg border-2 text-left disabled:cursor-default ${state.openVideo === v ? 'border-blue-600' : 'border-line'}`}
              data-testid="perk-admin-video" data-video={v}>
              {v === 'K'
                ? <img src={perkKanbanPosterSrc(2)} alt="" draggable={false} className="aspect-video w-full bg-black object-cover" style={{ objectPosition: '62% 30%' }} />
                : <video src={perkOpenVideoSrc(v)} muted loop playsInline autoPlay className="aspect-video w-full bg-black object-cover" />}
              <span className="block px-2 py-1 text-xs font-bold text-content">
                {t(`counterPerks.video.${v}`)}{state.openVideo === v ? ` ✓ ${t('counterPerks.video.using')}` : ''}
              </span>
            </button>
          ))}
        </div>
        {introView.fixedNew && introView.posterSrc && (
          <div className="absolute inset-0 flex items-center gap-3 overflow-hidden rounded-lg border-2 border-blue-600 bg-surface p-2"
            data-testid="perk-admin-video-new-fixed">
            <img src={introView.posterSrc} alt="" draggable={false} className="aspect-video h-full max-w-[55%] shrink-0 rounded bg-black object-cover" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-content">{t('counterPerks.video.newFixedTitle')}</p>
              <p className="mt-1 text-xs text-content-secondary">{t('counterPerks.video.newFixedHint')}</p>
            </div>
          </div>
        )}
        </div>
        <p className={`mt-2 text-xs text-content-secondary ${introView.fixedNew ? 'invisible' : ''}`}>{t('counterPerks.video.kanbanHint')}</p>
      </Card>

      {/* 予約枠: 入りきらない件数の札は高さを先に取っておく（裁定 111） */}
      <div className="mb-2 h-5 text-sm">
        {overflow > 0 && <span className="font-bold text-amber-700 dark:text-amber-400" data-testid="perk-admin-overflow">{t('counterPerks.overflow', { n: overflow, max: state.trayMax })}</span>}
      </div>

      {perks.length === 0 ? (
        <Card className="p-6 text-center text-content-secondary">{t('counterPerks.empty')}</Card>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(e) => void onDragEnd(e)}>
          <SortableContext items={perks.map((p) => p.id)} strategy={rectSortingStrategy} disabled={!isAdmin}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {perks.map((p) => (
                <PerkCard key={p.id} perk={p} category={categoryOf(p.categoryId)} onTray={onTray.has(p.id)}
                  canEdit={isAdmin} onToggle={() => void toggle(p)} onEdit={() => setEditing(p)} />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}

      {editing && (
        <PerkEditor perk={editing === 'new' ? null : editing} categories={state.categories}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />
      )}
      {categoriesOpen && (
        <CategoryEditor categories={state.categories} onClose={() => setCategoriesOpen(false)} onChanged={() => void load()} />
      )}
    </div>
  );
}

/** 写真は認証つきで取って object URL にする（img の src に JWT を付けられない） */
function usePerkPhoto(perk: Pick<CounterPerk, 'id' | 'hasPhoto' | 'photoVersion'> | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const id = perk?.id;
  const has = perk?.hasPhoto;
  const version = perk?.photoVersion;
  useEffect(() => {
    if (id == null || !has) { setUrl(null); return; }
    let alive = true;
    let made: string | null = null;
    perkAdminApi.photo(id).then((blob) => {
      if (!alive) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    }).catch(() => { if (alive) setUrl(null); });
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [id, has, version]);
  return url;
}

function PerkCard({ perk, category, onTray, canEdit, onToggle, onEdit }: {
  perk: CounterPerk; category?: PerkCategory; onTray: boolean; canEdit: boolean; onToggle: () => void; onEdit: () => void;
}) {
  const { t } = useI18n();
  const photo = usePerkPhoto(perk);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: perk.id, disabled: !canEdit });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`relative flex flex-col overflow-hidden rounded-xl border bg-surface-card shadow-sm ${isDragging ? 'z-10 opacity-80 shadow-lg' : ''} ${perk.enabled ? 'border-line' : 'border-dashed border-line opacity-60'}`}
      data-testid="perk-admin-card" data-perk-id={perk.id}>
      <div {...(canEdit ? { ...attributes, ...listeners } : {})}
        className={`relative aspect-square bg-surface-alt ${canEdit ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`}
        aria-label={canEdit ? t('counterPerks.dragHint') : undefined}>
        {photo
          ? <img src={photo} alt="" className="h-full w-full object-cover" draggable={false} />
          : <div className="grid h-full place-items-center text-sm text-content-tertiary">{t('counterPerks.noPhoto')}</div>}
        {onTray && <span className="absolute left-2 top-2 rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-bold text-white" data-testid="perk-admin-on-tray">{t('counterPerks.onTray')}</span>}
        {canEdit && <span aria-hidden="true" className="absolute right-2 top-2 rounded bg-black/50 px-1.5 text-xs text-white">⠿</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2">
        <p className="break-words font-bold leading-tight text-content">{perk.nameJa}</p>
        <p className="min-h-[1.25rem] break-words text-xs text-content-secondary">{perk.nameEn}</p>
        <p className="text-xs text-content-tertiary">{category?.nameJa ?? '—'}</p>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <label className="flex max-md:min-h-touch cursor-pointer items-center gap-2 text-sm text-content">
            <Switch checked={perk.enabled} onChange={onToggle} testId="perk-admin-enabled" ariaLabel={perk.nameJa} />
            {perk.enabled ? t('counterPerks.enabled') : t('counterPerks.disabled')}
          </label>
          {canEdit && <Button size="sm" variant="ghost" onClick={onEdit} data-testid="perk-admin-edit">{t('counterPerks.edit')}</Button>}
        </div>
      </div>
    </div>
  );
}

/** ファイル → 長い辺 1024px の JPEG の data URL */
async function toJpegDataUrl(file: File): Promise<string> {
  const src = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('image'));
    i.src = src;
  });
  const size = fitWithin(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.drawImage(img, 0, 0, size.width, size.height);
  return canvas.toDataURL('image/jpeg', 0.88);
}

function PerkEditor({ perk, categories, onClose, onSaved }: {
  perk: CounterPerk | null; categories: PerkCategory[]; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useI18n();
  const current = usePerkPhoto(perk);
  const [nameJa, setNameJa] = useState(perk?.nameJa ?? '');
  const [nameEn, setNameEn] = useState(perk?.nameEn ?? '');
  const [categoryId, setCategoryId] = useState<number | null>(perk?.categoryId ?? categories[0]?.id ?? null);
  const [enabled, setEnabled] = useState(perk?.enabled ?? true);
  const [original, setOriginal] = useState<string | null>(null);
  const [assist, setAssist] = useState<PhotoAssist | null>(null);
  const [assisting, setAssisting] = useState(false);
  const [useEnhanced, setUseEnhanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tried, setTried] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef(nameJa);
  nameRef.current = nameJa;

  const view = photoAssistView(assist);
  const problem = perkFormProblem({ nameJa, categoryId });

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let jpeg: string;
    try {
      jpeg = await toJpegDataUrl(file);
    } catch {
      toast.error(t('counterPerks.form.photoFailed'));
      return;
    }
    setOriginal(jpeg);
    setAssist(null);
    setUseEnhanced(false);
    const parts = splitDataUrl(jpeg);
    if (!parts) return;
    setAssisting(true);
    try {
      const a = await perkAdminApi.photoAssist(parts.base64, parts.contentType);
      setAssist(a);
      setNameJa(nameAfterAssist(nameRef.current, a.suggestedName));
    } catch {
      setAssist({ status: 'FAILED' });
    } finally {
      setAssisting(false);
    }
  };

  const save = async () => {
    setTried(true);
    if (problem) return;
    const photo = original ? splitDataUrl(useEnhanced && view.enhanced ? view.enhanced : original) : null;
    const input = {
      categoryId, nameJa: nameJa.trim(), nameEn: nameEn.trim() || null, enabled,
      photoBase64: photo?.base64 ?? null, photoContentType: photo?.contentType ?? null,
    };
    setBusy(true);
    try {
      if (perk) await perkAdminApi.update(perk.id, input);
      else await perkAdminApi.create(input);
      toast.success(t('counterPerks.saved'));
      onSaved();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('counterPerks.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!perk) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setBusy(true);
    try {
      await perkAdminApi.remove(perk.id);
      onSaved();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('counterPerks.saveFailed')));
      setBusy(false);
    }
  };

  const shown = original ?? current;
  return (
    <Modal title={perk ? t('counterPerks.form.titleEdit') : t('counterPerks.form.titleNew')} onClose={onClose} maxWidth="max-w-2xl" mobileFull>
      <div className="flex flex-col gap-3 p-4" data-testid="perk-admin-editor">
        <div className="grid grid-cols-2 gap-3">
          <figure className="flex flex-col gap-1">
            <figcaption className="text-xs font-bold text-content-secondary">{original ? t('counterPerks.ai.before') : t('counterPerks.form.photo')}</figcaption>
            <button type="button" onClick={() => fileRef.current?.click()}
              className={`aspect-square overflow-hidden rounded-lg border-2 bg-surface-alt ${original && !useEnhanced ? 'border-blue-600' : 'border-line'}`}
              data-testid="perk-admin-photo-original">
              {shown ? <img src={shown} alt="" className="h-full w-full object-cover" />
                : <span className="text-sm text-content-tertiary">{t('counterPerks.form.pickPhoto')}</span>}
            </button>
          </figure>
          <figure className="flex flex-col gap-1">
            <figcaption className="text-xs font-bold text-content-secondary">{t('counterPerks.ai.after')}</figcaption>
            <div className={`relative grid aspect-square place-items-center overflow-hidden rounded-lg border-2 bg-surface-alt ${useEnhanced ? 'border-blue-600' : 'border-line'}`}
              data-testid="perk-admin-photo-enhanced">
              {view.enhanced ? <img src={view.enhanced} alt="" className="h-full w-full object-cover" />
                : <span className="px-2 text-center text-xs text-content-tertiary">
                  {assisting ? t('counterPerks.ai.working')
                    : view.note === 'noKey' ? t('counterPerks.ai.noKey')
                      : view.note === 'failed' ? t('counterPerks.ai.failed')
                        : original ? t('counterPerks.ai.none') : t('counterPerks.ai.idle')}
                </span>}
            </div>
          </figure>
        </div>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void onFile(e)} data-testid="perk-admin-photo-input" />
        {/* 予約枠: 写真を選ぶまでは灰色で置いておく（押下で釦が出入りしない） */}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>{t('counterPerks.form.pickPhoto')}</Button>
          <Button size="sm" variant={useEnhanced ? 'primary' : 'secondary'} disabled={!view.enhanced}
            onClick={() => setUseEnhanced(true)} data-testid="perk-admin-use-enhanced">{t('counterPerks.ai.use')}</Button>
          <Button size="sm" variant={original && !useEnhanced ? 'primary' : 'secondary'} disabled={!original}
            onClick={() => setUseEnhanced(false)}>{t('counterPerks.ai.keep')}</Button>
        </div>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-bold text-content">{t('counterPerks.form.nameJa')} <span className="text-red-600">*</span></span>
          <input value={nameJa} onChange={(e) => setNameJa(e.target.value)} maxLength={40}
            className="min-h-[46px] rounded-lg border border-line bg-surface-card px-3 text-content" data-testid="perk-admin-name-ja" />
          <span className="h-4 text-xs font-bold text-red-600">{tried && problem === 'nameJa' ? t('counterPerks.form.nameRequired') : ''}</span>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-bold text-content">{t('counterPerks.form.nameEn')}</span>
          <input value={nameEn} onChange={(e) => setNameEn(e.target.value)} maxLength={60}
            className="min-h-[46px] rounded-lg border border-line bg-surface-card px-3 text-content" />
        </label>
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-bold text-content">{t('counterPerks.form.category')}</span>
          <SelectMenu ariaLabel={t('counterPerks.form.category')} testId="perk-admin-category" className="min-h-[46px] w-full"
            value={categoryId ?? 0} placeholder="—" onChange={(v) => setCategoryId(v)}
            options={categories.map((c) => ({ value: c.id, label: c.nameJa }))} />
          <span className="h-4 text-xs font-bold text-red-600">{tried && problem === 'category' ? t('counterPerks.form.categoryRequired') : ''}</span>
        </div>
        <label className="flex items-center gap-2 text-sm text-content">
          <Switch checked={enabled} onChange={setEnabled} testId="perk-admin-form-enabled" ariaLabel={t('counterPerks.enabled')} />
          {t('counterPerks.enabled')}
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          {perk ? (
            <Button variant={confirmDelete ? 'danger' : 'ghost'} disabled={busy} onClick={() => void remove()} data-testid="perk-admin-delete">
              {confirmDelete ? t('counterPerks.form.deleteConfirm') : t('counterPerks.form.delete')}
            </Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>{t('counterPerks.form.cancel')}</Button>
            <Button disabled={busy || assisting} onClick={() => void save()} data-testid="perk-admin-save">{t('counterPerks.form.save')}</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function CategoryEditor({ categories, onClose, onChanged }: { categories: PerkCategory[]; onClose: () => void; onChanged: () => void }) {
  const { t } = useI18n();
  const [rows, setRows] = useState(() => categories.map((c) => ({ ...c, nameEn: c.nameEn ?? '' })));
  const [draft, setDraft] = useState({ nameJa: '', nameEn: '', drink: true });
  const [busy, setBusy] = useState(false);
  useEffect(() => { setRows(categories.map((c) => ({ ...c, nameEn: c.nameEn ?? '' }))); }, [categories]);

  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await job();
      onChanged();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('counterPerks.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const inputCls = 'min-h-[40px] min-w-0 rounded-lg border border-line bg-surface-card px-2 text-sm text-content';
  return (
    <Modal title={t('counterPerks.category.manage')} onClose={onClose} maxWidth="max-w-2xl" mobileFull>
      <div className="flex flex-col gap-2 p-4" data-testid="perk-admin-categories">
        {rows.map((c, i) => (
          <div key={c.id} className="grid grid-cols-[1fr_1fr_auto_auto_auto] items-center gap-2">
            <input value={c.nameJa} className={inputCls} aria-label={t('counterPerks.category.nameJa')}
              onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, nameJa: e.target.value } : r)))} />
            <input value={c.nameEn} className={inputCls} aria-label={t('counterPerks.category.nameEn')}
              onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, nameEn: e.target.value } : r)))} />
            <label className="flex items-center gap-1 text-xs text-content">
              <Switch checked={c.drink} ariaLabel={`${c.nameJa} ${t('counterPerks.category.drink')}`}
                onChange={(on) => setRows(rows.map((r, j) => (j === i ? { ...r, drink: on } : r)))} />
              {t('counterPerks.category.drink')}
            </label>
            <Button size="sm" variant="secondary" disabled={busy || !c.nameJa.trim()}
              onClick={() => void run(() => perkAdminApi.updateCategory(c.id, { nameJa: c.nameJa.trim(), nameEn: c.nameEn.trim() || null, drink: c.drink }))}>
              {t('counterPerks.form.save')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy || c.perkCount > 0}
              title={c.perkCount > 0 ? t('counterPerks.category.inUse', { n: c.perkCount }) : undefined}
              onClick={() => void run(() => perkAdminApi.removeCategory(c.id))}>
              {c.perkCount > 0 ? t('counterPerks.category.inUse', { n: c.perkCount }) : t('counterPerks.form.delete')}
            </Button>
          </div>
        ))}
        <div className="mt-2 grid grid-cols-[1fr_1fr_auto_auto] items-center gap-2 border-t border-line pt-3">
          <input value={draft.nameJa} placeholder={t('counterPerks.category.nameJa')} className={inputCls}
            onChange={(e) => setDraft({ ...draft, nameJa: e.target.value })} />
          <input value={draft.nameEn} placeholder={t('counterPerks.category.nameEn')} className={inputCls}
            onChange={(e) => setDraft({ ...draft, nameEn: e.target.value })} />
          <label className="flex items-center gap-1 text-xs text-content">
            <Switch checked={draft.drink} ariaLabel={t('counterPerks.category.drink')} onChange={(on) => setDraft({ ...draft, drink: on })} />
            {t('counterPerks.category.drink')}
          </label>
          <Button size="sm" disabled={busy || !draft.nameJa.trim()}
            onClick={() => void run(async () => {
              await perkAdminApi.createCategory({ nameJa: draft.nameJa.trim(), nameEn: draft.nameEn.trim() || null, drink: draft.drink });
              setDraft({ nameJa: '', nameEn: '', drink: true });
            })}>
            {t('counterPerks.category.add')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * 盆（飲み物を選ぶ画面）を出しておく秒数（V226・大王 2026-11-23 問答卡「下拉选秒数（推荐）」）。選んだらすぐ保存して toast（裁定 111）。
 * 失敗したら元の値へ戻す。操作員は秒数を見るだけ。
 */
function PickTimeoutCard({ value, choices, canEdit, onSaved }: {
  value: number; choices: number[] | undefined; canEdit: boolean; onSaved: (sec: number) => void;
}) {
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const options = perkPickTimeoutOptions(choices, value).map((n) => ({ value: n, label: t('counterPerks.pickTimeout.sec', { n }) }));
  const choose = async (sec: number) => {
    if (sec === value || saving) return;
    setSaving(true);
    try {
      const res = await perkAdminApi.setPickTimeout(sec);
      onSaved(res.sec);
      toast.success(t('counterPerks.saved'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('counterPerks.saveFailed')));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card className="mb-4 p-3" data-testid="perk-admin-pick-timeout">
      <p className="mb-2 text-sm font-bold text-content">{t('counterPerks.pickTimeout.title')}</p>
      <div className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <SelectMenu ariaLabel={t('counterPerks.pickTimeout.title')} testId="perk-admin-pick-timeout-select" reserveWidth
            value={value} options={options} disabled={saving} onChange={(v) => void choose(v)} />
        ) : (
          <span className="text-base font-bold tabular-nums text-content" data-testid="perk-admin-pick-timeout-value">
            {t('counterPerks.pickTimeout.sec', { n: value })}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-content-secondary">{t('counterPerks.pickTimeout.hint')}</p>
    </Card>
  );
}

/**
 * 「○○円以上で特典を出す」（V185・大王 2026-10-28）。行の高さは変わらない —— 誤りは釦の横の同じ場所に出し、
 * 保存の結果は toast（裁定 111）。操作員は数字を見るだけ。
 */
function SpecialMinCard({ value, canEdit, onSaved }: { value: number; canEdit: boolean; onSaved: (yen: number) => void }) {
  const { t, locale } = useI18n();
  const [draft, setDraft] = useState(value.toLocaleString('ja-JP'));
  const [saving, setSaving] = useState(false);
  const parsed = parseSpecialMinYen(draft);
  const dirty = parsed !== value;
  const save = async () => {
    if (parsed == null || !dirty || saving) return;
    setSaving(true);
    try {
      const res = await perkAdminApi.setSpecialMin(parsed);
      onSaved(res.yen);
      toast.success(t('counterPerks.saved'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('counterPerks.saveFailed')));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card className="mb-4 p-3" data-testid="perk-admin-special-min">
      <p className="mb-2 text-sm font-bold text-content">{t('counterPerks.specialMin.title')}</p>
      <div className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <input type="text" inputMode="numeric" value={draft} aria-label={t('counterPerks.specialMin.title')}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void save(); }}
            className="h-10 w-40 rounded-lg border border-line bg-surface px-3 text-right text-base tabular-nums text-content"
            data-testid="perk-admin-special-min-input" />
        ) : (
          <span className="text-base font-bold tabular-nums text-content" data-testid="perk-admin-special-min-value">
            {value.toLocaleString(locale)}
          </span>
        )}
        <span className="text-sm text-content">{t('counterPerks.specialMin.suffix')}</span>
        {canEdit && (
          <Button size="sm" onClick={() => void save()} disabled={parsed == null || !dirty || saving}
            data-testid="perk-admin-special-min-save">{t('counterPerks.specialMin.save')}</Button>
        )}
        {/* 予約枠: 誤りの一言は幅を先に取り、出入りで横の物を動かさない（裁定 111） */}
        <span className="min-w-[16em] text-sm text-red-700 dark:text-red-400" data-testid="perk-admin-special-min-error">
          {canEdit && parsed == null ? t('counterPerks.specialMin.invalid') : ''}
        </span>
      </div>
      <p className="mt-1 text-xs text-content-secondary">{t('counterPerks.specialMin.hint')}</p>
    </Card>
  );
}
