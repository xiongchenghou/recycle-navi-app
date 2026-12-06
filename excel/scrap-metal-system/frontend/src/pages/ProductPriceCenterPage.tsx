import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  priceCenterApi,
  type PriceCenterDisplayMode,
  type ProductPriceCenterItem,
  type ProductPriceCenterImportPreview,
  type ProductPriceCenterImportRow,
  type ProductPriceCenterHistoryEntry,
  type ProductPriceCenterGlobalHistoryEntry,
  type ProductPriceCenterPatchRequest,
  type ProductPriceRelation,
  type ProductPriceCenterView,
  type ProductWebsiteImage,
} from '../api/priceCenter';
import { getApiErrorMessage } from '../api/client';
import { compressImage } from '../utils/imageCompress';
import {
  imagePushStateText,
  isImagePushTrouble,
  parseImageDataUrl,
  websiteImageDataUrl,
} from '../utils/priceCenterWebsiteImage';
import PageHeader from '../components/PageHeader';
import { Alert, Button, Card, Input } from '../components/ui';
import LoadFailedPanel from '../components/ui/LoadFailedPanel';
import Skeleton from '../components/ui/Skeleton';
import LoadNoticeSlot from '../components/ui/LoadNoticeSlot';
import PriceChangeReportButton from '../components/product/PriceChangeReportButton';
import { hasConfiguredWebsiteUrl, resolveWebsiteUrl } from '../utils/websiteUrl';
import { parsePriceCenterTemplateCsv, priceCenterTemplateCsv, priceCenterTemplateFileName } from '../utils/priceCenterTemplate';
import {
  DISPLAY_MODE_OPTIONS,
  centerSyncText,
  displayModeDraftError,
  displayModePatch,
  isSyncTrouble,
  itemSyncText,
  normalizeDisplayMode,
  pollDelayMs,
  websiteCurrentText,
  websitePreviewText,
} from '../utils/priceCenterDisplayMode';
import { useI18n } from '../i18n/useI18n';
import SelectField from '../components/ui/SelectField';

type Draft = {
  price: string;
  websitePublicActive: boolean;
  displayNameJa: string;
  websiteCategory: string;
  websiteSortOrder: string;
  displayMode: PriceCenterDisplayMode;
  priceLow: string;
  priceHigh: string;
};

type RelationSuggestion = {
  baseProductId: number;
  fixedDelta: number;
};

type ImportRelationSuggestion = RelationSuggestion & {
  productId: number;
  name: string;
  oldPrice: number;
  newPrice: number;
};

type HistorySource = '' | 'PRICE_CENTER' | 'PRICE_RELATION';
const RELATION_HISTORY_SOURCE: HistorySource = 'PRICE_RELATION';

function draftFor(item: ProductPriceCenterItem): Draft {
  return {
    price: String(item.price),
    websitePublicActive: item.websitePublicActive,
    displayNameJa: item.displayNameJa ?? '',
    websiteCategory: item.websiteCategory ?? '',
    websiteSortOrder: String(item.websiteSortOrder),
    displayMode: normalizeDisplayMode(item.displayMode),
    priceLow: item.priceLow != null ? String(item.priceLow) : '',
    priceHigh: item.priceHigh != null ? String(item.priceHigh) : '',
  };
}

function changed(item: ProductPriceCenterItem, draft: Draft | undefined): boolean {
  if (!draft) return false;
  return draft.price !== String(item.price)
    || draft.websitePublicActive !== item.websitePublicActive
    || draft.displayNameJa !== (item.displayNameJa ?? '')
    || draft.websiteCategory !== (item.websiteCategory ?? '')
    || draft.websiteSortOrder !== String(item.websiteSortOrder)
    || draft.displayMode !== normalizeDisplayMode(item.displayMode)
    || draft.priceLow !== (item.priceLow != null ? String(item.priceLow) : '')
    || draft.priceHigh !== (item.priceHigh != null ? String(item.priceHigh) : '');
}

function displayChangedAt(value: string): string {
  return value.replace('T', ' ').slice(0, 16);
}

function payload(draft: Draft): ProductPriceCenterPatchRequest | null {
  const price = Number(draft.price);
  const sortOrder = Number(draft.websiteSortOrder);
  if (!Number.isInteger(price) || price < 1 || price > 99_999_999
    || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 999_999) return null;
  const mode = displayModePatch(draft);
  if (!mode) return null;
  return {
    price,
    websitePublicActive: draft.websitePublicActive,
    displayNameJa: draft.displayNameJa.trim() || null,
    websiteCategory: draft.websiteCategory.trim() || null,
    websiteSortOrder: sortOrder,
    ...mode,
  };
}

function buildImportRelationSuggestions(rows: ProductPriceCenterImportRow[], items: ProductPriceCenterItem[],
                                        relations: ProductPriceRelation[]): ImportRelationSuggestion[] {
  const itemById = new Map(items.map(item => [item.productId, item]));
  const rowByCode = new Map(rows.map(row => [row.canonicalCode, row]));
  const suggestedPrices = new Map<number, number>();
  const suggestions: ImportRelationSuggestion[] = [];
  for (let pass = 0; pass < relations.length; pass += 1) {
    for (const relation of relations) {
      if (suggestedPrices.has(relation.dependentProductId)) continue;
      const base = itemById.get(relation.baseProductId);
      const dependent = itemById.get(relation.dependentProductId);
      if (!base || !dependent) continue;
      const baseRow = rowByCode.get(base.canonicalCode);
      const dependentRow = rowByCode.get(dependent.canonicalCode);
      const basePrice = suggestedPrices.get(base.productId) ?? baseRow?.price;
      if (basePrice == null || basePrice === base.price || dependentRow?.price !== dependent.price) continue;
      const newPrice = basePrice + relation.fixedDelta;
      suggestions.push({ productId: dependent.productId, name: dependent.name, oldPrice: dependent.price,
        newPrice, baseProductId: relation.baseProductId, fixedDelta: relation.fixedDelta });
      suggestedPrices.set(dependent.productId, newPrice);
    }
  }
  return suggestions;
}

export default function ProductPriceCenterPage() {
  const { t } = useI18n();
  const yen = (value: string | number | null | undefined) => t('priceCenter.value.yen', { value: value ?? '—' });
  const displayModeLabels: Record<PriceCenterDisplayMode, string> = {
    reference: t('priceCenter.display.reference'),
    highest: t('priceCenter.display.highest'),
    range: t('priceCenter.display.range'),
    quote: t('priceCenter.display.quote'),
  };
  const publicReason = (item: ProductPriceCenterItem): string | null => {
    if (!item.internalActive) return t('priceCenter.reason.internalInactive');
    const price = Number(item.price);
    if (!Number.isInteger(price) || price <= 0) return t('priceCenter.reason.invalidPrice');
    return null;
  };
  const cutoverResultText = (result: string, reason: string | null): string => {
    if (result === 'MATCHED') return t('priceCenter.cutover.matched');
    if (result === 'ADDED') return t('priceCenter.cutover.resultAdded');
    if (result === 'REMOVED') return t('priceCenter.cutover.resultRemoved');
    return t('priceCenter.cutover.resultInvalid', { reason: reason ?? 'UNKNOWN' });
  };
  const [center, setCenter] = useState<ProductPriceCenterView | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [history, setHistory] = useState<ProductPriceCenterHistoryEntry[]>([]);
  const [globalHistory, setGlobalHistory] = useState<ProductPriceCenterGlobalHistoryEntry[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [cutoverOpen, setCutoverOpen] = useState(false);
  const [historySource, setHistorySource] = useState<HistorySource>('');
  const [historyActor, setHistoryActor] = useState('');
  const [relations, setRelations] = useState<ProductPriceRelation[]>([]);
  const [relationSuggestions, setRelationSuggestions] = useState<Record<number, RelationSuggestion>>({});
  const [selectedRelationSuggestions, setSelectedRelationSuggestions] = useState<Set<number>>(new Set());
  const [relationEditorOpen, setRelationEditorOpen] = useState(false);
  const [relationDependentId, setRelationDependentId] = useState('');
  const [relationBaseId, setRelationBaseId] = useState('');
  const [relationDelta, setRelationDelta] = useState('');
  const [relationSaving, setRelationSaving] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'public' | 'private' | 'error' | 'inactive'>('all');
  const [batchDelta, setBatchDelta] = useState('');
  const [loading, setLoading] = useState(true);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [historyRetry, setHistoryRetry] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [importPreview, setImportPreview] = useState<{
    rows?: ProductPriceCenterImportRow[];
    preview: ProductPriceCenterImportPreview;
  } | null>(null);
  const [importRelationSuggestions, setImportRelationSuggestions] = useState<ImportRelationSuggestion[]>([]);
  const [selectedImportRelationSuggestions, setSelectedImportRelationSuggestions] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [websiteImage, setWebsiteImage] = useState<ProductWebsiteImage | null>(null);
  const [imageBusy, setImageBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [response, relationResponse] = await Promise.all([
        priceCenterApi.getProductItems(),
        priceCenterApi.getProductPriceRelations(),
      ]);
      setCenter(response.data);
      setRelations(relationResponse.data);
      setSelectedId(current => response.data.items.some(item => item.productId === current)
        ? current : response.data.items[0]?.productId ?? null);
      setError(null);
    } catch (cause) {
      setError(getApiErrorMessage(cause, t('priceCenter.toast.loadFailed')));
    } finally {
      setLoading(false);
    }
  }, [t]);

  // 指数退避の試行カウンタ。CONFIRMED 到達か保存完了でリセットし、
  // RETRYING が続く限り 1.5s→3s→…→30s と間隔を広げる（旧: 1.5s 固定で永久連打）。
  const pollAttempt = useRef(0);
  // 保存した時だけ true。画面を開いた直後の CONFIRMED で「同期完了」を誤って鳴らさないための門。
  const awaitingSyncNotice = useRef(false);
  const retryNoticeShown = useRef(false);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (selectedId == null) return;
    setHistoryFailed(false);
    void priceCenterApi.getProductHistory(selectedId).then(response => setHistory(response.data)).catch(() => { setHistory([]); setHistoryFailed(true); });
  }, [selectedId, historyRetry]);
  useEffect(() => {
    if (!center || saving) {
      pollAttempt.current = 0;
      return;
    }
    if (center.syncStatus === 'CONFIRMED') {
      // 保存の結末はここで初めて確定する。DB に入った時点の success だけでは
      // 「官网に出たのか」が分からない、という大王の指摘への対応。
      if (awaitingSyncNotice.current) {
        awaitingSyncNotice.current = false;
        retryNoticeShown.current = false;
        toast.success(t('priceCenter.toast.syncComplete'));
      }
      pollAttempt.current = 0;
      return;
    }
    if (center.syncStatus === 'RETRYING' && awaitingSyncNotice.current && !retryNoticeShown.current) {
      // 退避間隔は最大 30s まで伸びるので、黙って待たせず一度だけ状況を伝える。
      retryNoticeShown.current = true;
      toast.error(t('priceCenter.toast.syncRetrying'));
    }
    const timer = window.setTimeout(() => {
      pollAttempt.current += 1;
      void load();
    }, pollDelayMs(pollAttempt.current));
    return () => window.clearTimeout(timer);
  }, [center, load, saving, t]);

  // 値段が実際に動いたときだけ変わる指紋（印刷ボタンの件数取り直しの合図）
  const priceFingerprint = useMemo(
    () => (center?.items ?? []).map(item => `${item.productId}=${item.price}`).join(','), [center]);

  const items = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase('ja-JP');
    return [...(center?.items ?? [])]
      .sort((a, b) => a.websiteSortOrder - b.websiteSortOrder || a.productId - b.productId)
      .filter(item => {
        if (filter === 'public' && !(drafts[item.productId] ?? draftFor(item)).websitePublicActive) return false;
        if (filter === 'private' && (drafts[item.productId] ?? draftFor(item)).websitePublicActive) return false;
        // V67 隔離: 全局 RETRYING 中でも商品自身の検証結果で絞れる（CONFIRMED の門は撤廃）
        if (filter === 'error' && !isSyncTrouble(item)) return false;
        if (filter === 'inactive' && item.internalActive) return false;
        return !keyword || [item.name, item.canonicalCode, item.category, item.displayNameJa]
          .some(value => value?.toLocaleLowerCase('ja-JP').includes(keyword));
      });
  }, [center?.items, drafts, filter, query]);
  const selected = center?.items.find(item => item.productId === selectedId) ?? items[0] ?? null;
  const selectedDraft = selected ? drafts[selected.productId] ?? draftFor(selected) : null;
  const changedItems = (center?.items ?? []).filter(item => changed(item, drafts[item.productId]));
  const mismatchCount = (center?.items ?? []).filter(item => item.projectionState === 'MISMATCH').length;
  const selectionHasRange = center != null && [...selectedIds].some(id => {
    const item = center.items.find(entry => entry.productId === id);
    return item != null && (drafts[id] ?? draftFor(item)).displayMode === 'range';
  });
  const websiteConfigured = hasConfiguredWebsiteUrl();

  // 批4: 選択中商品の実物写真。404 = 未登録（正常）なので null に落とす
  const selectedProductId = selected?.productId ?? null;
  useEffect(() => {
    setWebsiteImage(null);
    if (selectedProductId == null) return;
    let stale = false;
    priceCenterApi.getProductImage(selectedProductId)
      .then(response => { if (!stale) { setWebsiteImage(response.data); setImageFailed(false); } })
      // 読めないのを「写真なし」と見せない
      .catch(() => { if (!stale) { setWebsiteImage(null); setImageFailed(true); } });
    return () => { stale = true; };
  }, [selectedProductId]);

  const uploadWebsiteImage = async (file: File | undefined) => {
    if (!file || selectedProductId == null || imageBusy) return;
    setImageBusy(true);
    try {
      const dataUrl = await compressImage(file, 800, 0.85);
      const payload = parseImageDataUrl(dataUrl);
      if (!payload) {
        toast.error(t('priceCenter.toast.imageInvalid'));
        return;
      }
      await priceCenterApi.saveProductImage(selectedProductId, payload);
      toast.success(t('priceCenter.toast.imageSaved'));
      // 送達状態の読み直しは非致命 — 失敗しても保存自体は成立している
      const refreshed = await priceCenterApi.getProductImage(selectedProductId).catch(() => null);
      if (refreshed) setWebsiteImage(refreshed.data);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('priceCenter.toast.imageSaveFailed')));
    } finally {
      setImageBusy(false);
    }
  };

  const deleteWebsiteImage = async () => {
    if (selectedProductId == null || imageBusy) return;
    setImageBusy(true);
    try {
      await priceCenterApi.deleteProductImage(selectedProductId);
      setWebsiteImage(null);
      toast.success(t('priceCenter.toast.imageDeleted'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('priceCenter.toast.imageDeleteFailed')));
    } finally {
      setImageBusy(false);
    }
  };

  const updateDraft = (productId: number, update: Partial<Draft>) => {
    const item = center?.items.find(entry => entry.productId === productId);
    if (!item) return;
    setDrafts(current => ({ ...current, [productId]: { ...(current[productId] ?? draftFor(item)), ...update } }));
  };

  const toggleSelected = (productId: number, selected: boolean) => {
    setSelectedIds(current => {
      const next = new Set(current);
      if (selected) next.add(productId);
      else next.delete(productId);
      return next;
    });
  };
  const applyToSelected = (change: Partial<Draft>, priceDelta = 0) => {
    if (!center || selectedIds.size === 0) return;
    setDrafts(current => {
      const next = { ...current };
      for (const item of center.items) {
        if (!selectedIds.has(item.productId)) continue;
        const draft = next[item.productId] ?? draftFor(item);
        next[item.productId] = { ...draft, ...change,
          price: priceDelta === 0 ? draft.price : String(Number(draft.price) + priceDelta) };
      }
      return next;
    });
  };
  const applyBatchDelta = (direction: 1 | -1) => {
    const delta = Number(batchDelta);
    if (!Number.isInteger(delta) || delta < 1) {
      toast.error(t('priceCenter.toast.batchInvalid'));
      return;
    }
    applyToSelected({}, direction * delta);
  };

  const discard = () => {
    setDrafts({});
    setRelationSuggestions({});
    setSelectedRelationSuggestions(new Set());
  };
  const openSaveReview = () => {
    if (!center) return;
    const nextDrafts = { ...drafts };
    const nextSuggestions = { ...relationSuggestions };
    const itemById = new Map(center.items.map(item => [item.productId, item]));
    // A rule only suggests a dependent price when its base price is being changed.
    // Suggestions cascade, but never overwrite an independently edited product.
    for (let pass = 0; pass < relations.length; pass += 1) {
      for (const relation of relations) {
        const base = itemById.get(relation.baseProductId);
        const dependent = itemById.get(relation.dependentProductId);
        if (!base || !dependent || nextSuggestions[dependent.productId]) continue;
        const baseDraft = nextDrafts[base.productId] ?? draftFor(base);
        const dependentDraft = nextDrafts[dependent.productId] ?? draftFor(dependent);
        const basePrice = Number(baseDraft.price);
        if (baseDraft.price === String(base.price) || !Number.isInteger(basePrice)
          || changed(dependent, dependentDraft)) continue;
        nextDrafts[dependent.productId] = {
          ...dependentDraft,
          price: String(basePrice + relation.fixedDelta),
        };
        nextSuggestions[dependent.productId] = {
          baseProductId: relation.baseProductId,
          fixedDelta: relation.fixedDelta,
        };
      }
    }
    setDrafts(nextDrafts);
    setRelationSuggestions(nextSuggestions);
    setSelectedRelationSuggestions(new Set(Object.keys(nextSuggestions).map(Number)));
    setReviewing(true);
  };
  const downloadTemplate = () => {
    if (!center) return;
    if (changedItems.length > 0) {
      toast.error(t('priceCenter.toast.pendingBeforeDownload'));
      return;
    }
    const url = URL.createObjectURL(new Blob([priceCenterTemplateCsv(center.items)], {
      type: 'text/csv;charset=utf-8',
    }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = priceCenterTemplateFileName();
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };
  const downloadXlsxTemplate = async () => {
    if (changedItems.length > 0) {
      toast.error(t('priceCenter.toast.pendingBeforeDownload'));
      return;
    }
    setSaving(true);
    try {
      const response = await priceCenterApi.downloadProductImportTemplateXlsx();
      const url = URL.createObjectURL(response.data as Blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = t('priceCenter.export.xlsxFilename');
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (cause) {
      toast.error(getApiErrorMessage(cause, t('priceCenter.toast.templateDownloadFailed')));
    } finally {
      setSaving(false);
    }
  };
  const uploadTemplate = async (file: File | undefined) => {
    if (!file || !center) return;
    if (changedItems.length > 0) {
      toast.error(t('priceCenter.toast.pendingBeforeUpload'));
      return;
    }
    const fileName = file.name.toLowerCase();
    const isCsv = fileName.endsWith('.csv');
    const isXlsx = fileName.endsWith('.xlsx');
    if ((!isCsv && !isXlsx) || file.size > 1024 * 1024) {
      toast.error(t('priceCenter.toast.fileInvalid'));
      return;
    }
    setSaving(true);
    try {
      if (isCsv) {
        const rows = parsePriceCenterTemplateCsv(await file.text());
        const response = await priceCenterApi.previewProductImport({ items: rows });
        setImportPreview({ rows, preview: response.data });
        const suggestions = buildImportRelationSuggestions(response.data.rows ?? rows, center.items, relations);
        setImportRelationSuggestions(suggestions);
        setSelectedImportRelationSuggestions(new Set(suggestions.map(suggestion => suggestion.productId)));
      } else {
        const response = await priceCenterApi.previewProductImportXlsx(file);
        setImportPreview({ rows: response.data.rows, preview: response.data });
        const suggestions = buildImportRelationSuggestions(response.data.rows ?? [], center.items, relations);
        setImportRelationSuggestions(suggestions);
        setSelectedImportRelationSuggestions(new Set(suggestions.map(suggestion => suggestion.productId)));
      }
    } catch (cause) {
      toast.error(getApiErrorMessage(cause, cause instanceof Error ? cause.message : t('priceCenter.toast.previewFailed')));
    } finally {
      setSaving(false);
    }
  };
  const saveImport = async () => {
    if (!importPreview) return;
    const sourceRows = importPreview.rows ?? importPreview.preview.rows;
    if (!sourceRows) {
      toast.error(t('priceCenter.toast.verifiedRowsMissing'));
      return;
    }
    const priceByProduct = new Map(importRelationSuggestions
      .filter(suggestion => selectedImportRelationSuggestions.has(suggestion.productId))
      .map(suggestion => [suggestion.productId, suggestion.newPrice]));
    const itemsByCode = new Map((center?.items ?? []).map(item => [item.canonicalCode, item]));
    const rowsToSave = sourceRows.map(row => {
      const item = itemsByCode.get(row.canonicalCode);
      const suggestedPrice = item ? priceByProduct.get(item.productId) : undefined;
      return suggestedPrice == null ? row : { ...row, price: suggestedPrice };
    });
    setSaving(true);
    try {
      const response = await priceCenterApi.saveProductImport({ items: rowsToSave });
      setImportPreview(null);
      setImportRelationSuggestions([]);
      setSelectedImportRelationSuggestions(new Set());
      if (response.data.save.saved.length > 0) {
        toast.success(t('priceCenter.toast.importSaved'));
      } else {
        toast.success(t('priceCenter.toast.importNoChanges'));
      }
      await load();
    } catch (cause) {
      toast.error(getApiErrorMessage(cause, t('priceCenter.toast.importSaveFailed')));
    } finally {
      setSaving(false);
    }
  };
  const moveSort = async (direction: -1 | 1) => {
    if (!center || !selected || changedItems.length > 0 || saving) return;
    const ordered = [...center.items]
      .filter(item => item.websitePublicActive)
      .sort((a, b) => a.websiteSortOrder - b.websiteSortOrder || a.productId - b.productId);
    const index = ordered.findIndex(item => item.productId === selected.productId);
    const neighbor = ordered[index + direction];
    if (!neighbor) return;
    const selectedPatch = payload({ ...draftFor(selected), websiteSortOrder: String(neighbor.websiteSortOrder) });
    const neighborPatch = payload({ ...draftFor(neighbor), websiteSortOrder: String(selected.websiteSortOrder) });
    if (!selectedPatch || !neighborPatch) {
      toast.error(t('priceCenter.toast.sortPriceInvalid'));
      return;
    }
    setSaving(true);
    try {
      const response = await priceCenterApi.patchProductItems({
        items: [
          { productId: selected.productId, expectedRowVersion: selected.rowVersion, patch: selectedPatch },
          { productId: neighbor.productId, expectedRowVersion: neighbor.rowVersion, patch: neighborPatch },
        ],
      });
      if (response.data.conflicts.length > 0) {
        toast.error(t('priceCenter.toast.sortConflict'));
      } else {
        toast.success(t('priceCenter.toast.sortSaved'));
      }
      await load();
    } catch (cause) {
      toast.error(getApiErrorMessage(cause, t('priceCenter.toast.sortSaveFailed')));
    } finally {
      setSaving(false);
    }
  };
  const saveAll = async () => {
    const itemsToSave = changedItems.filter(item => {
      return !relationSuggestions[item.productId] || selectedRelationSuggestions.has(item.productId);
    });
    const invalid = itemsToSave.find(item => !payload(drafts[item.productId]));
    if (invalid) {
      const invalidDraft = drafts[invalid.productId];
      const invalidPrice = Number(invalidDraft.price);
      const rangeError = displayModeDraftError(invalidDraft, t);
      if (!Number.isInteger(invalidPrice) || invalidPrice < 1 || invalidPrice > 99_999_999) {
        toast.error(t('priceCenter.toast.productPriceInvalid', { name: invalid.name }));
      } else if (rangeError) {
        toast.error(`「${invalid.name}」：${rangeError}`);
      } else {
        toast.error(t('priceCenter.toast.productOrderInvalid', { name: invalid.name }));
      }
      return;
    }
    if (itemsToSave.some(item => {
      const draft = drafts[item.productId]!;
      return draft.websitePublicActive && !!publicReason({ ...item, price: Number(draft.price) });
    })) {
      toast.error(t('priceCenter.toast.publicInvalid'));
      return;
    }
    setReviewing(false);
    if (itemsToSave.length === 0) {
      toast.error(t('priceCenter.toast.nothingToSave'));
      return;
    }
    setSaving(true);
    try {
      const response = await priceCenterApi.patchProductItems({
        items: itemsToSave.map(item => ({
          productId: item.productId,
          expectedRowVersion: item.rowVersion,
          patch: payload(drafts[item.productId]!)!,
        })),
      });
      const conflicted = new Set(response.data.conflicts.map(conflict => conflict.productId));
      setDrafts(current => Object.fromEntries(
        [...conflicted].map(productId => [productId, current[productId]]).filter(([, draft]) => draft),
      ));
      setRelationSuggestions({});
      setSelectedRelationSuggestions(new Set());
      if (conflicted.size > 0) {
        toast.error(t('priceCenter.toast.conflict', { count: conflicted.size }));
      }
      const savedItems = itemsToSave.filter(item => !conflicted.has(item.productId));
      if (savedItems.length > 0) {
        awaitingSyncNotice.current = true;
        retryNoticeShown.current = false;
        toast.success(t('priceCenter.toast.saved', { count: savedItems.length }));
      }
      await load();
    } catch (cause) {
      toast.error(getApiErrorMessage(cause, t('priceCenter.toast.saveFailed')));
    } finally {
      setSaving(false);
    }
  };
  const saveRelation = async () => {
    const dependentProductId = Number(relationDependentId);
    const baseProductId = Number(relationBaseId);
    const fixedDelta = Number(relationDelta);
    if (!Number.isInteger(dependentProductId) || !Number.isInteger(baseProductId)
      || dependentProductId === baseProductId || !Number.isInteger(fixedDelta)) {
      toast.error(t('priceCenter.toast.relationInvalid'));
      return;
    }
    setRelationSaving(true);
    try {
      await priceCenterApi.saveProductPriceRelation({ dependentProductId, baseProductId, fixedDelta });
      toast.success(t('priceCenter.toast.relationSaved'));
      setRelationDependentId('');
      setRelationBaseId('');
      setRelationDelta('');
      await load();
    } catch (cause) {
      toast.error(getApiErrorMessage(cause, t('priceCenter.toast.relationSaveFailed')));
    } finally {
      setRelationSaving(false);
    }
  };
  const deleteRelation = async (dependentProductId: number) => {
    setRelationSaving(true);
    try {
      await priceCenterApi.deleteProductPriceRelation(dependentProductId);
      toast.success(t('priceCenter.toast.relationDeleted'));
      await load();
    } catch (cause) {
      toast.error(getApiErrorMessage(cause, t('priceCenter.toast.relationDeleteFailed')));
    } finally {
      setRelationSaving(false);
    }
  };
  const loadGlobalHistory = async () => {
    try {
      const response = await priceCenterApi.getProductHistoryGlobal({
        ...(historySource ? { source: historySource } : {}),
        ...(historyActor.trim() ? { actorName: historyActor.trim() } : {}),
      });
      setGlobalHistory(response.data);
    } catch (cause) {
      toast.error(getApiErrorMessage(cause, t('priceCenter.toast.historyLoadFailed')));
    }
  };
  const openGlobalHistory = () => {
    setHistoryOpen(true);
    void loadGlobalHistory();
  };

  // 最高指示 111 ④: 初回の一覧と関連価格が両方返るまで、真の頁と同じ形の骨架だけを出す（警告・表を半分だけ先に画かない）。
  // loading が真になるのは初回だけ（保存・同期・RETRYING の再読込は loading を立てない）ので、骨架へ戻ることはない。
  if (loading) return <div className="system-page" data-system-page="ProductPriceCenterPage" aria-busy="true">
    <PageHeader title={t('priceCenter.title')} subtitle={t('priceCenter.subtitle')}
      actions={<div className="system-toolbar"><Skeleton className="h-8 w-28 rounded-full" /><Skeleton className="h-8 w-24 rounded-lg" /><Skeleton className="h-8 w-24 rounded-lg" /><Skeleton className="h-8 w-24 rounded-lg" /></div>} />
    <main className="min-w-0 px-3 pb-24 sm:px-4 md:px-6" data-load-gate="skeleton" data-testid="product-price-center-skeleton">
      <span className="sr-only" role="status">{t('priceCenter.loading')}</span>
      <Skeleton className="mb-4 h-10 rounded-lg" />
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(440px,1.15fr)_minmax(360px,0.85fr)]">
        <Card className="min-w-0 space-y-3 overflow-hidden p-3">
          <Skeleton className="h-10 rounded-lg" />
          <div className="flex flex-wrap gap-2">{[1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-8 w-20 rounded-lg" />)}</div>
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-10 rounded" />)}
        </Card>
        <Card className="min-w-0 space-y-4 p-4">
          <div className="flex gap-3"><Skeleton className="h-20 w-20 shrink-0 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-5 w-40" /><Skeleton className="h-4 w-24" /></div></div>
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-12 rounded-lg" />)}
          <Skeleton className="h-28 rounded-xl" />
        </Card>
      </div>
    </main>
  </div>;

  return <div className="system-page" data-system-page="ProductPriceCenterPage">
    <PageHeader
      title={t('priceCenter.title')}
      subtitle={t('priceCenter.subtitle')}
      actions={center ? <div className="system-toolbar"><span className="system-caption rounded-full border border-line bg-surface-card px-3 py-1.5 text-xs font-semibold text-content-secondary">{centerSyncText(center.syncStatus, center.lastErrorCode, mismatchCount, t)}</span><PriceChangeReportButton refreshKey={priceFingerprint} /><Button size="sm" variant="secondary" disabled={saving || relationSaving} onClick={() => setRelationEditorOpen(true)}>{t('priceCenter.action.relation')}</Button><Button size="sm" variant="secondary" disabled={saving} onClick={openGlobalHistory}>{t('priceCenter.action.history')}</Button><Button size="sm" variant="secondary" className="hidden md:inline-flex" disabled={saving} onClick={downloadTemplate}>{t('priceCenter.action.csvTemplate')}</Button><Button size="sm" variant="secondary" className="hidden md:inline-flex" disabled={saving} onClick={() => void downloadXlsxTemplate()}>{t('priceCenter.action.excelTemplate')}</Button><label className="system-label hidden cursor-pointer rounded-lg border border-line bg-surface-card px-3 py-1.5 text-sm font-medium text-content md:inline-flex"><span>{t('priceCenter.action.uploadTemplate')}</span><input aria-label={t('priceCenter.action.uploadTemplateLabel')} className="sr-only" type="file" accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={saving} onChange={event => void uploadTemplate(event.target.files?.[0])} /></label><Button size="sm" variant="secondary" disabled={saving} onClick={() => void priceCenterApi.sync().then(load)}>{t('priceCenter.action.fullSync')}</Button></div> : undefined}
    />
    <main className="min-w-0 px-3 pb-24 sm:px-4 md:px-6" data-testid="product-price-center-layout">
      {/* 最高指示 111 ⑦: 表示後の再読込（保存・全件同期・RETRYING の自動再取得）で警告が出入りしても下の表を動かさない。
          場所を常に取り、警告が無ければ「問題なし」。再取得の間も直前の結果を出し続ける（数秒ごとの瞬きを避ける） */}
      <LoadNoticeSlot loading={false} className="mb-4" testId="price-center-notice-slot">
        {error && <Alert variant="error" data-no-jump="reserved"><p className="font-semibold">{error}</p><Button size="sm" className="mt-2" onClick={() => void load()}>{t('priceCenter.reload')}</Button></Alert>}
        {center?.lastErrorSummary && center.syncStatus === 'RETRYING' && <Alert variant="warning" data-no-jump="reserved">{center.lastErrorSummary}</Alert>}
        {center?.syncStatus === 'CONFIRMED' && center.lastErrorCode === 'PRODUCT_PROJECTION_MISMATCH' && mismatchCount > 0
          && <Alert variant="warning" data-no-jump="reserved">{t('priceCenter.sync.mismatchAlert', { count: mismatchCount })}</Alert>}
        {center?.cutover && <Alert variant={center.cutover.readyForApproval ? 'info' : 'warning'} data-no-jump="reserved">
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div><p className="font-semibold">{t(center.cutover.readyForApproval ? 'priceCenter.cutover.ready' : 'priceCenter.cutover.blocked')}</p>
              <p className="system-note mt-1 text-xs">{t('priceCenter.cutover.summary', { legacy: center.cutover.legacyCount, current: center.cutover.newPublicCount, matched: center.cutover.matchedCount, added: center.cutover.addedCount, removed: center.cutover.removedCount, invalid: center.cutover.invalidCount })}</p></div>
            <Button size="sm" variant="secondary" onClick={() => setCutoverOpen(true)}>{t('priceCenter.cutover.action')}</Button>
          </div>
        </Alert>}
      </LoadNoticeSlot>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(440px,1.15fr)_minmax(360px,0.85fr)]">
        <Card className="min-w-0 overflow-hidden">
          <div className="space-y-3 border-b border-line p-3"><Input type="search" aria-label={t('priceCenter.search.label')} value={query} onChange={event => setQuery(event.target.value)} placeholder={t('priceCenter.search.placeholder')} />
            <div className="flex flex-wrap gap-2">{([['all', 'priceCenter.filter.all'], ['public', 'priceCenter.filter.public'], ['private', 'priceCenter.filter.private'], ['error', 'priceCenter.filter.error'], ['inactive', 'priceCenter.filter.inactive']] as const).map(([key, labelKey]) => <Button key={key} size="sm" variant={filter === key ? 'primary' : 'secondary'} onClick={() => setFilter(key)}>{t(labelKey)}</Button>)}</div>
            {selectedIds.size > 0 && <div className="system-caption flex flex-wrap items-center gap-2 rounded-lg bg-surface-alt p-2 text-xs"><span className="font-semibold">{t('priceCenter.batch.selected', { count: selectedIds.size })}</span><input aria-label={t('priceCenter.batch.deltaLabel')} className="system-field w-24 rounded border border-line bg-surface px-2 py-1" value={batchDelta} inputMode="numeric" placeholder={t('priceCenter.batch.deltaPlaceholder')} onChange={event => setBatchDelta(event.target.value)} /><Button size="sm" variant="secondary" onClick={() => applyBatchDelta(1)}>{t('priceCenter.batch.add')}</Button><Button size="sm" variant="secondary" onClick={() => applyBatchDelta(-1)}>{t('priceCenter.batch.subtract')}</Button><Button size="sm" variant="secondary" onClick={() => applyToSelected({ websitePublicActive: true })}>{t('priceCenter.batch.publish')}</Button><Button size="sm" variant="secondary" onClick={() => applyToSelected({ websitePublicActive: false })}>{t('priceCenter.batch.unpublish')}</Button>{selectionHasRange && <span className="text-content-secondary">{t('priceCenter.batch.rangeExcluded')}</span>}</div>}</div>
          <div className="system-data-region max-h-[62svh] overflow-auto"><table className="system-table w-full min-w-[720px] text-left text-xs"><thead className="sticky top-0 bg-surface-card text-content-secondary"><tr><th className="p-3">{t('priceCenter.column.select')}</th><th>{t('priceCenter.column.product')}</th><th>{t('priceCenter.column.internal')}</th><th>{t('priceCenter.column.price')}</th><th>{t('priceCenter.column.public')}</th><th>{t('priceCenter.column.order')}</th><th className="pr-3">{t('priceCenter.column.sync')}</th></tr></thead><tbody className="divide-y divide-line">{items.map(item => { const draft = drafts[item.productId] ?? draftFor(item); const active = selected?.productId === item.productId; return <tr key={item.productId} className={active ? 'bg-indigo-50 dark:bg-indigo-500/10' : 'hover:bg-surface-hover'} onClick={() => setSelectedId(item.productId)}><td className="p-3"><input aria-label={t('priceCenter.aria.selectProduct', { name: item.name })} type="checkbox" checked={selectedIds.has(item.productId)} onClick={event => event.stopPropagation()} onChange={event => toggleSelected(item.productId, event.target.checked)} /></td><td className="cursor-pointer"><div className="font-semibold text-content">{draft.displayNameJa || item.name}</div><div className="system-caption text-2xs text-content-tertiary">{item.canonicalCode}</div></td><td>{t(item.internalActive ? 'priceCenter.state.active' : 'priceCenter.state.inactive')}</td><td><input aria-label={t('priceCenter.aria.productPrice', { name: item.name })} className="system-field system-number w-20 rounded border border-line bg-surface px-2 py-1 tabular-nums" value={draft.price} inputMode="numeric" onClick={event => event.stopPropagation()} onChange={event => updateDraft(item.productId, { price: event.target.value })} /></td><td><input aria-label={t('priceCenter.aria.productPublic', { name: item.name })} type="checkbox" checked={draft.websitePublicActive} onClick={event => event.stopPropagation()} onChange={event => updateDraft(item.productId, { websitePublicActive: event.target.checked })} /></td><td><input aria-label={t('priceCenter.aria.productOrder', { name: item.name })} className="system-field w-14 rounded border border-line bg-surface px-2 py-1" value={draft.websiteSortOrder} onClick={event => event.stopPropagation()} onChange={event => updateDraft(item.productId, { websiteSortOrder: event.target.value })} /></td><td className="pr-3">{itemSyncText(item, center?.syncStatus ?? 'SYNCING', t)}</td></tr>; })}</tbody></table></div>
        </Card>
        <Card className="min-w-0 p-4">{selected && selectedDraft ? <div className="space-y-4"><div className="flex gap-3"><div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-alt">{resolveWebsiteUrl(selected.image) ? <img src={resolveWebsiteUrl(selected.image)!} alt="" className="h-full w-full object-cover" /> : <span className="system-caption text-2xs text-content-tertiary">{t('priceCenter.detail.imageMissing')}</span>}</div><div><h2 className="text-xl font-bold text-content">{selectedDraft.displayNameJa || selected.name}</h2><p className="system-note text-xs text-content-secondary">{selected.canonicalCode} · {selected.unit} · {t('priceCenter.detail.noExpiry')}</p>{selected.adminUrl && (websiteConfigured ? <a className="mt-2 inline-block text-sm font-semibold text-blue-600 hover:underline" href={resolveWebsiteUrl(selected.adminUrl) ?? '#'} target="_blank" rel="noreferrer">{t('priceCenter.detail.editOnWebsite')}</a> : <p className="system-note mt-2 text-xs text-amber-700">{t('priceCenter.detail.websiteUnavailable')}</p>)}</div></div>
          <Input label={t('priceCenter.detail.displayName')} value={selectedDraft.displayNameJa} onChange={event => updateDraft(selected.productId, { displayNameJa: event.target.value })} />
          <Input label={t('priceCenter.detail.category')} value={selectedDraft.websiteCategory} onChange={event => updateDraft(selected.productId, { websiteCategory: event.target.value })} />
          <label className="system-label block text-sm font-medium">{t('priceCenter.detail.priceDisplay')}
            <SelectField aria-label={t('priceCenter.aria.displayMode', { name: selected.name })} className="system-field mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2" value={selectedDraft.displayMode} onChange={event => updateDraft(selected.productId, { displayMode: event.target.value as PriceCenterDisplayMode })}>
              {DISPLAY_MODE_OPTIONS.map(option => <option key={option.value} value={option.value}>{displayModeLabels[option.value]}</option>)}
            </SelectField>
          </label>
          {selectedDraft.displayMode === 'range' && <div className="grid grid-cols-2 gap-3">
            <Input label={t('priceCenter.detail.rangeLow')} inputMode="numeric" value={selectedDraft.priceLow} onChange={event => updateDraft(selected.productId, { priceLow: event.target.value })} />
            <Input label={t('priceCenter.detail.rangeHigh')} inputMode="numeric" value={selectedDraft.priceHigh} onChange={event => updateDraft(selected.productId, { priceHigh: event.target.value })} />
          </div>}
          {displayModeDraftError(selectedDraft, t) && <p className="text-sm text-amber-700">{displayModeDraftError(selectedDraft, t)}</p>}
          <div className="rounded-xl border border-line bg-surface-alt p-3 text-sm">
            <p>{t('priceCenter.detail.preview')} <b>{websitePreviewText(selectedDraft, Number(selectedDraft.price), selected.unit, t)}</b></p>
            {selectedDraft.displayMode === 'quote' && <p className="system-note mt-1 text-xs text-content-secondary">{t('priceCenter.detail.quoteHelp')}</p>}
            <p className="mt-1">{t('priceCenter.detail.currentValue')} {websiteCurrentText(selected, t)}</p>
            <p className="mt-1">{t('priceCenter.detail.websiteState')} {t(selected.websiteActive ? 'priceCenter.state.published' : 'priceCenter.state.unpublished')}</p>
            {publicReason({ ...selected, price: Number(selectedDraft.price) }) && <p className="mt-2 text-amber-700">{publicReason({ ...selected, price: Number(selectedDraft.price) })}</p>}
          </div>
          <div className="rounded-xl border border-line bg-surface-alt p-3 text-sm">
            <p className="font-semibold text-content">{t('priceCenter.photo.title')}</p>
            <div className="mt-2 flex items-start gap-3">
              <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-surface">
                {websiteImage
                  ? <img src={websiteImageDataUrl(websiteImage)} alt={t('priceCenter.photo.alt', { name: selected.name })} className="h-full w-full object-cover" />
                  : <span className="system-caption px-1 text-center text-2xs text-content-tertiary">{imageFailed ? t('ui.unknown.title') : t('priceCenter.photo.none')}</span>}
              </div>
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap gap-2">
                  <label className={`system-label inline-flex cursor-pointer rounded-lg border border-line bg-surface-card px-3 py-1.5 text-sm font-medium text-content ${imageBusy ? 'opacity-50' : ''}`}>
                    <span>{t(websiteImage ? 'priceCenter.photo.replace' : 'priceCenter.photo.upload')}</span>
                    <input aria-label={t('priceCenter.photo.uploadAria', { name: selected.name })} className="sr-only" type="file" accept="image/*" disabled={imageBusy} onChange={event => { void uploadWebsiteImage(event.target.files?.[0]); event.target.value = ''; }} />
                  </label>
                  {websiteImage && <Button size="sm" variant="secondary" disabled={imageBusy} onClick={() => void deleteWebsiteImage()}>{t('priceCenter.photo.delete')}</Button>}
                </div>
                {websiteImage && <p className={`system-note text-xs ${isImagePushTrouble(websiteImage) ? 'text-amber-700' : 'text-content-secondary'}`}>{imagePushStateText(websiteImage, t)}</p>}
                <p className="system-note text-2xs text-content-tertiary">{t('priceCenter.photo.help')}</p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" aria-label={t('priceCenter.aria.moveUp', { name: selected.name })} disabled={saving || changedItems.length > 0 || !selected.websitePublicActive || !center?.items.some(item => item.websitePublicActive && item.websiteSortOrder < selected.websiteSortOrder)} onClick={() => void moveSort(-1)}>{t('priceCenter.sort.up')}</Button><Button size="sm" variant="secondary" aria-label={t('priceCenter.aria.moveDown', { name: selected.name })} disabled={saving || changedItems.length > 0 || !selected.websitePublicActive || !center?.items.some(item => item.websitePublicActive && item.websiteSortOrder > selected.websiteSortOrder)} onClick={() => void moveSort(1)}>{t('priceCenter.sort.down')}</Button>{changedItems.length > 0 && <span className="system-caption self-center text-xs text-content-secondary">{t('priceCenter.sort.unsavedHelp')}</span>}</div>
          <div className="border-t border-line pt-3"><h3 className="font-semibold text-content">{t('priceCenter.history.recent')}</h3>{historyFailed ? <LoadFailedPanel className="!py-4" message={t('priceCenter.history.loadFailed')} onRetry={() => setHistoryRetry(n => n + 1)} /> : history.length === 0 ? <p className="system-note mt-2 text-xs text-content-secondary">{t('priceCenter.history.empty')}</p> : <ul className="mt-2 space-y-2 text-xs">{history.map((entry, index) => <li key={`${entry.changedAt}-${index}`} className="rounded-lg bg-surface-alt p-2"><div className="font-medium">{entry.actorName} · {entry.changedAt.replace('T', ' ').slice(0, 16)}</div><div>{yen(entry.oldPrice)} → {yen(entry.newPrice)} ／ {t(entry.oldWebsitePublicActive ? 'priceCenter.state.published' : 'priceCenter.state.unpublished')} → {t(entry.newWebsitePublicActive ? 'priceCenter.state.published' : 'priceCenter.state.unpublished')}</div></li>)}</ul>}</div>
        </div> : <p className="py-12 text-center text-content-secondary">{t('priceCenter.selectPrompt')}</p>}</Card>
      </div>
    </main>
    {/* 手机では下部ナビ（Layout.tsx TOUCH_NAV_ONLY: fixed bottom-0 z-50・64px）に
        この保存バーが完全に隠れ、保存操作そのものが不可能だった。ナビの上へ持ち上げ、
        ナビが消える条件（幅≥768px かつ pointer:fine）と同じ式で PC だけ bottom-0 に戻す。 */}
    {changedItems.length > 0 && <div data-testid="price-center-save-bar" className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-30 border-t border-line bg-surface-card/95 p-3 backdrop-blur [@media(min-width:768px)_and_(pointer:fine)]:bottom-0"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3"><span className="font-semibold text-content">{t('priceCenter.save.pending', { count: changedItems.length })}</span><div className="flex gap-2"><Button variant="secondary" disabled={saving} onClick={discard}>{t('priceCenter.save.discard')}</Button><Button disabled={saving} onClick={openSaveReview}>{t(saving ? 'priceCenter.save.saving' : 'priceCenter.save.review')}</Button></div></div></div>}
    {cutoverOpen && center?.cutover && <div role="dialog" aria-modal="true" aria-label={t('priceCenter.cutover.title')} className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-4">
      <Card className="max-h-[84svh] w-full max-w-4xl overflow-auto p-5">
        <h2 className="text-xl font-bold">{t('priceCenter.cutover.title')}</h2>
        <p className="mt-1 text-sm text-content-secondary">{t('priceCenter.cutover.description')}</p>
        <div className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
          <div className="rounded-lg bg-surface-alt p-2">{t('priceCenter.cutover.matched')} <b>{center.cutover.matchedCount}</b></div>
          <div className="rounded-lg bg-surface-alt p-2">{t('priceCenter.cutover.added')} <b>{center.cutover.addedCount}</b></div>
          <div className="rounded-lg bg-surface-alt p-2">{t('priceCenter.cutover.removed')} <b>{center.cutover.removedCount}</b></div>
          <div className="rounded-lg bg-surface-alt p-2">{t('priceCenter.cutover.invalid')} <b>{center.cutover.invalidCount}</b></div>
          <div className="rounded-lg bg-surface-alt p-2">{t('priceCenter.cutover.version')} <b>{center.cutover.mappingVersion ?? t('priceCenter.cutover.unconfirmed')}</b></div>
        </div>
        <div className="system-data-region mt-4 overflow-auto"><table className="system-table w-full min-w-[680px] text-left text-sm"><thead className="border-b border-line text-content-secondary"><tr><th className="py-2 pr-3">{t('priceCenter.cutover.legacyProduct')}</th><th className="py-2 pr-3">{t('priceCenter.cutover.newProduct')}</th><th className="py-2">{t('priceCenter.cutover.result')}</th></tr></thead><tbody className="divide-y divide-line">{center.cutover.rows.map((row, index) => <tr key={`${row.publicItemId ?? 'added'}-${row.productId ?? index}`}><td className="py-3 pr-3">{row.legacyNameJa ? <>{t('priceCenter.cutover.legacyPrefix', { name: row.legacyNameJa })}<div className="system-caption text-xs text-content-tertiary">{row.publicItemId}</div></> : t('priceCenter.cutover.noLegacy')}</td><td className="py-3 pr-3"><b>{row.productName ?? t('priceCenter.cutover.unlinked')}</b><div className="system-caption text-xs text-content-tertiary">{row.canonicalCode ?? '—'}</div></td><td className="py-3 font-semibold">{cutoverResultText(row.result, row.mappingReason)}</td></tr>)}</tbody></table></div>
        <div className="mt-5 flex justify-end"><Button variant="secondary" onClick={() => setCutoverOpen(false)}>{t('priceCenter.common.close')}</Button></div>
      </Card>
    </div>}
    {reviewing && <div role="dialog" aria-modal="true" aria-label={t('priceCenter.review.title')} className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-4"><Card className="max-h-[80svh] w-full max-w-2xl overflow-auto p-5"><h2 className="text-xl font-bold">{t('priceCenter.review.title')}</h2><p className="mt-1 text-sm text-content-secondary">{t('priceCenter.review.description')}</p><ul className="mt-4 divide-y divide-line">{changedItems.map(item => { const draft = drafts[item.productId]!; const suggestion = relationSuggestions[item.productId]; return <li key={item.productId} className="py-3 text-sm">{suggestion && <label className="system-label system-choice mb-2 flex items-center gap-2 text-xs font-semibold text-blue-700"><input type="checkbox" checked disabled readOnly />{t('priceCenter.review.relationProposal')}</label>}<b>{item.name}</b><div>{yen(item.price)} → {yen(draft.price)} ／ {t(item.websitePublicActive ? 'priceCenter.state.published' : 'priceCenter.state.unpublished')} → {t(draft.websitePublicActive ? 'priceCenter.state.published' : 'priceCenter.state.unpublished')} ／ {t('priceCenter.review.order')} {item.websiteSortOrder} → {draft.websiteSortOrder}</div>{suggestion && <p className="system-note mt-1 text-xs text-content-secondary">{t('priceCenter.review.relationHelp', { baseId: suggestion.baseProductId, delta: suggestion.fixedDelta })}</p>}</li>; })}</ul><div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={() => setReviewing(false)}>{t('priceCenter.common.back')}</Button><Button disabled={saving} onClick={() => void saveAll()}>{t('priceCenter.review.confirm')}</Button></div></Card></div>}
    {historyOpen && <div role="dialog" aria-modal="true" aria-label={t('priceCenter.history.title')} className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-4">
      <Card className="max-h-[80svh] w-full max-w-3xl overflow-auto p-5">
        <h2 className="text-xl font-bold">{t('priceCenter.history.title')}</h2>
        <p className="mt-1 text-sm text-content-secondary">{t('priceCenter.history.description')}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <SelectField aria-label={t('priceCenter.history.type')} className="system-field rounded-lg border border-line bg-surface px-2 py-2 text-sm" value={historySource} onChange={event => setHistorySource(event.target.value as HistorySource)}>
            <option value="">{t('priceCenter.history.all')}</option><option value="PRICE_CENTER">{t('priceCenter.history.priceAndSync')}</option><option value="PRICE_RELATION">{t('priceCenter.history.relation')}</option>
          </SelectField>
          <input aria-label={t('priceCenter.history.actor')} className="system-field rounded-lg border border-line bg-surface px-2 py-2 text-sm" value={historyActor} onChange={event => setHistoryActor(event.target.value)} placeholder={t('priceCenter.history.actorPlaceholder')} />
          <Button size="sm" variant="secondary" onClick={() => void loadGlobalHistory()}>{t('priceCenter.history.filter')}</Button>
        </div>
        <ul className="mt-4 divide-y divide-line">
          {globalHistory.length === 0 ? <li className="py-3 text-sm text-content-secondary">{t('priceCenter.history.noResults')}</li> : globalHistory.map((entry, index) => <li key={`${entry.changedAt}-${entry.source}-${index}`} className="py-3 text-sm">
            <div className="font-semibold">{entry.name ?? entry.canonicalCode ?? t('priceCenter.history.productFallback', { id: entry.productId })} <span className="system-caption ml-2 text-xs font-normal text-content-secondary">{entry.source === RELATION_HISTORY_SOURCE ? t('priceCenter.history.relation') : entry.action}</span></div>
            <div>{yen(entry.oldPrice)} → {yen(entry.newPrice)} ／ {entry.actorName} ／ {displayChangedAt(entry.changedAt)}</div>
          </li>)}
        </ul>
        <div className="mt-5 flex justify-end"><Button variant="secondary" onClick={() => setHistoryOpen(false)}>{t('priceCenter.common.close')}</Button></div>
      </Card>
    </div>}
    {relationEditorOpen && <div role="dialog" aria-modal="true" aria-label={t('priceCenter.relation.title')} className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-4"><Card className="max-h-[80svh] w-full max-w-2xl overflow-auto p-5"><h2 className="text-xl font-bold">{t('priceCenter.relation.title')}</h2><p className="mt-1 text-sm text-content-secondary">{t('priceCenter.relation.description')}</p><div className="mt-4 grid gap-3 sm:grid-cols-3"><label className="system-label text-sm font-medium">{t('priceCenter.relation.dependent')}<SelectField aria-label={t('priceCenter.relation.dependent')} className="system-field mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2" value={relationDependentId} onChange={event => setRelationDependentId(event.target.value)}><option value="">{t('priceCenter.relation.select')}</option>{(center?.items ?? []).map(item => <option key={item.productId} value={item.productId}>{item.name}（{item.canonicalCode}）</option>)}</SelectField></label><label className="system-label text-sm font-medium">{t('priceCenter.relation.base')}<SelectField aria-label={t('priceCenter.relation.base')} className="system-field mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2" value={relationBaseId} onChange={event => setRelationBaseId(event.target.value)}><option value="">{t('priceCenter.relation.select')}</option>{(center?.items ?? []).map(item => <option key={item.productId} value={item.productId}>{item.name}（{item.canonicalCode}）</option>)}</SelectField></label><label className="system-label text-sm font-medium">{t('priceCenter.relation.delta')}<input aria-label={t('priceCenter.relation.delta')} className="system-field mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2" inputMode="numeric" value={relationDelta} onChange={event => setRelationDelta(event.target.value)} placeholder={t('priceCenter.relation.deltaPlaceholder')} /></label></div><div className="mt-3 flex justify-end"><Button disabled={relationSaving} onClick={() => void saveRelation()}>{t(relationSaving ? 'priceCenter.save.saving' : 'priceCenter.relation.save')}</Button></div><ul className="mt-5 divide-y divide-line">{relations.length === 0 ? <li className="py-3 text-sm text-content-secondary">{t('priceCenter.relation.empty')}</li> : relations.map(relation => { const dependent = center?.items.find(item => item.productId === relation.dependentProductId); const base = center?.items.find(item => item.productId === relation.baseProductId); return <li key={relation.dependentProductId} className="flex items-center justify-between gap-3 py-3 text-sm"><div><b>{dependent?.name ?? t('priceCenter.history.productFallback', { id: relation.dependentProductId })}</b> = {base?.name ?? t('priceCenter.history.productFallback', { id: relation.baseProductId })} {relation.fixedDelta >= 0 ? '+' : ''}{yen(relation.fixedDelta)}<div className="system-caption mt-1 text-xs text-content-secondary">{t('priceCenter.relation.updatedBy', { name: relation.updatedByName })}</div></div><Button size="sm" variant="secondary" disabled={relationSaving} onClick={() => void deleteRelation(relation.dependentProductId)}>{t('priceCenter.photo.delete')}</Button></li>; })}</ul><div className="mt-5 flex justify-end"><Button variant="secondary" disabled={relationSaving} onClick={() => setRelationEditorOpen(false)}>{t('priceCenter.common.close')}</Button></div></Card></div>}
    {importPreview && <div role="dialog" aria-modal="true" aria-label={t('priceCenter.import.title')} className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-4">
      <Card className="max-h-[80svh] w-full max-w-2xl overflow-auto p-5">
        <h2 className="text-xl font-bold">{t('priceCenter.import.title')}</h2>
        <p className="mt-1 text-sm text-content-secondary">{t('priceCenter.import.description', { count: importPreview.preview.expectedItemCount })}</p>
        <ul className="mt-4 divide-y divide-line">
          {importPreview.preview.changes.map(change => <li key={change.productId} className="py-3 text-sm"><b>{change.name}</b><div>{yen(change.oldPrice)} → {yen(change.newPrice)} ／ {t(change.oldWebsitePublicActive ? 'priceCenter.state.published' : 'priceCenter.state.unpublished')} → {t(change.newWebsitePublicActive ? 'priceCenter.state.published' : 'priceCenter.state.unpublished')}</div></li>)}
        </ul>
        {importRelationSuggestions.length > 0 && <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm">
          <p className="font-semibold text-blue-900">{t('priceCenter.import.relationTitle')}</p>
          <p className="system-note mt-1 text-xs text-blue-800">{t('priceCenter.import.relationHelp')}</p>
          <ul className="mt-2 space-y-2">
            {importRelationSuggestions.map(suggestion => <li key={suggestion.productId}>
              <label className="system-choice flex items-start gap-2"><input type="checkbox" checked disabled readOnly /><span><b>{suggestion.name}</b>：{yen(suggestion.oldPrice)} → {yen(suggestion.newPrice)}（{t('priceCenter.import.baseRelation', { id: suggestion.baseProductId, delta: yen(suggestion.fixedDelta) })}）</span></label>
            </li>)}
          </ul>
        </div>}
        <div className="mt-5 flex justify-end gap-2"><Button variant="secondary" disabled={saving} onClick={() => { setImportPreview(null); setImportRelationSuggestions([]); setSelectedImportRelationSuggestions(new Set()); }}>{t('priceCenter.common.back')}</Button><Button disabled={saving} onClick={() => void saveImport()}>{t(saving ? 'priceCenter.save.saving' : 'priceCenter.import.save')}</Button></div>
      </Card>
    </div>}
  </div>;
}
