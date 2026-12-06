import client from './client';

/**
 * 商品選択の模板（全店共用・永久保存・裁定 201〔仮番〕第 1 期 後端 #1491 `/product-selector-templates`）。
 * 後端は Jackson non_null なので null の欄は消えて届く —— 型は全部任意にしてある（読む側は utils/productSelectorTemplates.ts）。
 */
export interface TemplateVersionWire {
  versionNo?: number;
  snapshot?: unknown;
  contentHash?: string;
  viewportW?: number;
  viewportH?: number;
  note?: string;
  savedBy?: string;
  signedName?: string;
  savedBrowser?: string;
  savedAt?: string;
}
export interface TemplateWire {
  id?: number;
  name?: string;
  locked?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  current?: TemplateVersionWire;
}
/** 模板の操作記録（後端 `/product-selector-templates/events`・新しい順・最大 200） */
export interface TemplateEventWire {
  id?: number;
  templateId?: number;
  templateName?: string;
  /** CREATE / IMPORT / SAVE / REVERT / RENAME / LOCK / UNLOCK / DELETE / RESTORE */
  kind?: string;
  versionNo?: number;
  detail?: string;
  actor?: string;
  signedName?: string;
  savedBrowser?: string;
  at?: string;
}
export interface TemplateResultWire { changed?: boolean; template?: TemplateWire }

/** 保存の付帯情報（どれも任意）。signedName＝保存した人が自分で選んだ名前・viewport＝保存した画面の大きさ */
export interface TemplateSaveMeta {
  signedName?: string;
  browser?: string;
  viewportW?: number;
  viewportH?: number;
  note?: string;
}

const base = '/product-selector-templates';

export const productSelectorTemplatesApi = {
  list: async (): Promise<TemplateWire[]> => {
    const res = await client.get<TemplateWire[]>(base);
    return Array.isArray(res.data) ? res.data : [];
  },
  /** import=true は各電脳の旧い模板の取り込み（同じ中身が在ればそれを返して作らない・changed=false） */
  create: async (name: string, snapshot: object, meta: TemplateSaveMeta, importing = false): Promise<TemplateResultWire> =>
    (await client.post<TemplateResultWire>(base, { ...meta, name, snapshot, import: importing })).data,
  save: async (id: number, snapshot: object, meta: TemplateSaveMeta): Promise<TemplateResultWire> =>
    (await client.post<TemplateResultWire>(`${base}/${id}/versions`, { ...meta, snapshot })).data,
  rename: async (id: number, name: string, meta: TemplateSaveMeta): Promise<TemplateResultWire> =>
    (await client.put<TemplateResultWire>(`${base}/${id}/name`, { ...meta, name })).data,
  lock: async (id: number, meta: TemplateSaveMeta): Promise<TemplateResultWire> =>
    (await client.post<TemplateResultWire>(`${base}/${id}/lock`, meta)).data,
  unlock: async (id: number, meta: TemplateSaveMeta): Promise<TemplateResultWire> =>
    (await client.post<TemplateResultWire>(`${base}/${id}/unlock`, meta)).data,
  trash: async (id: number, meta: TemplateSaveMeta): Promise<TemplateResultWire> =>
    (await client.post<TemplateResultWire>(`${base}/${id}/trash`, meta)).data,
  restore: async (id: number, meta: TemplateSaveMeta): Promise<TemplateResultWire> =>
    (await client.post<TemplateResultWire>(`${base}/${id}/restore`, meta)).data,
  /** 版の一覧（全部・どの版も消えない） */
  versions: async (id: number): Promise<TemplateVersionWire[]> => {
    const res = await client.get<TemplateVersionWire[]>(`${base}/${id}/versions`);
    return Array.isArray(res.data) ? res.data : [];
  },
  /** 全模板の操作記録（新しい順） */
  events: async (limit = 200): Promise<TemplateEventWire[]> => {
    const res = await client.get<TemplateEventWire[]>(`${base}/events`, { params: { limit } });
    return Array.isArray(res.data) ? res.data : [];
  },
  /** 旧い版へ戻す＝その版の中身で新しい版を作る（間の版も残る・錠なら 409） */
  revert: async (id: number, versionNo: number, meta: TemplateSaveMeta): Promise<TemplateResultWire> =>
    (await client.post<TemplateResultWire>(`${base}/${id}/revert`, { ...meta, versionNo })).data,
};
