import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { slipApi } from '../../api/slips';
import { getApiErrorMessage } from '../../api/client';
import { canEditSlipPhotos } from '../../utils/slipActionOptions';
import {
  buildSlipPhotoUpload,
  canAddMoreSlipPhotos,
  slipPhotoDataUrl,
  slipThumbDataUrl,
} from '../../utils/slipPhotos';
import type { SlipPhoto, SlipPhotoMeta } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n';

const CLIENT_PHOTO_ERROR_KEYS: Readonly<Record<string, TranslationKey>> = {
  '写真が大きすぎます（20MB 以下を選んでください）': 'slipPhoto.error.sourceTooLarge',
  '写真を 1MB 以下に圧縮できませんでした。別の写真を選んでください': 'slipPhoto.error.compress',
  'サムネイルを作れませんでした。別の写真を選んでください': 'slipPhoto.error.thumbnail',
  '写真を読み取れませんでした': 'slipPhoto.error.read',
};

/**
 * その伝票に付いている写真（磅秤の読み・荷台・先方の秤量票 ＝ 取引の物証）。
 *
 * <p><b>顧客写真とは別物。</b> 取引履歴の詳細モーダルには「この客の今」の中に
 * 顧客写真の欄が既にあるが、あれは顧客マスタに付くので同じ客の伝票はどれも同じ
 * 3 枚を見る。こちらは<b>この 1 枚の伝票</b>にだけ付く。</p>
 *
 * <h2>この画面が守っている約束</h2>
 * <ul>
 *   <li><b>追加は誰でも / 削除は ADMIN だけ。</b> 撮るのは現場の仕事で、
 *       消すのは不可逆なので事務所の判断にする</li>
 *   <li><b>作廃済みは閲覧だけ。</b> 判定は `canEditSlipPhotos` ただ 1 つ
 *       （生の `=== 'VOID'` をここに書かない — CLAUDE.md の作廃防護の規律）</li>
 *   <li><b>削除の後は必ず引き直す。</b> 楽観更新で済ませると後端の部分失敗を
 *       画面が隠す（`CustomerPhotoClearTest` が記録した「消したのに消えてない」）</li>
 *   <li><b>`capture=` を書かない。</b> 大王の裁定 2026-08-16 —— 相机直起動にすると
 *       「先に院子で撮っておいて事務所で選んで付ける」運用が死ぬ。
 *       `customerPlateCamera.guard.test.ts` が機械で禁じている</li>
 * </ul>
 */
interface Props {
  slipId: number;
  slipStatus?: string | null;
  /**
   * 現在の操作員のロール。削除ボタンを出すかどうかだけに使う。
   * ⚠️ 名前を `role` にしない —— JSX の `role=` は ARIA 属性で、
   *    eslint-plugin-jsx-a11y が「不正な ARIA ロール」として実際に落とす。
   */
  operatorRole?: string | null;
  /** 枚数が変わったときに親（一覧のサムネ表・SlipForm のバッジ）へ返す */
  onCountChange?: (count: number) => void;
  /** 見出しを出さずに中身だけ描く（SlipForm の小さな面板用） */
  compact?: boolean;
}

export default function SlipPhotoPanel({
  slipId,
  slipStatus,
  operatorRole,
  onCountChange,
  compact = false,
}: Props) {
  const { t } = useI18n();
  const [photos, setPhotos] = useState<SlipPhotoMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [zoom, setZoom] = useState<SlipPhoto | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // 親が毎レンダで新しい関数を渡してきても再取得が走らないように ref で受ける
  // （依存配列に入れると読み込みが無限に回る）
  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;

  const editable = canEditSlipPhotos(slipStatus);
  const isAdmin = operatorRole === 'ADMIN';

  /** 服务端を唯一の真実にする。追加・削除の後は必ずここを通る */
  const reload = useCallback(async () => {
    try {
      const res = await slipApi.listPhotos(slipId);
      setPhotos(res.data);
      setLoadFailed(false);
      onCountChangeRef.current?.(res.data.length);
    } catch {
      // 付随情報なので、読めなくても伝票そのものの表示は続ける
      setLoadFailed(true);
    }
  }, [slipId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // 同じファイルをもう一度選べるように
    if (!file) return;

    setBusy(true);
    try {
      const body = await buildSlipPhotoUpload(file);
      await slipApi.addPhoto(slipId, body);
      await reload();
      toast.success(t('slipPhoto.toast.added'));
    } catch (err) {
      if (err instanceof Error && !(err as { response?: unknown }).response) {
        toast.error(t(CLIENT_PHOTO_ERROR_KEYS[err.message] ?? 'slipPhoto.error.prepare'));
      } else {
        toast.error(getApiErrorMessage(err, t('slipPhoto.error.add')));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (photo: SlipPhotoMeta) => {
    setBusy(true);
    try {
      await slipApi.deletePhoto(slipId, photo.id);
      // ⚠️ ここで setPhotos(p => p.filter(...)) にしない。
      //    後端が 0 行しか消していなくても画面だけ消えて「消したのに残る」になる
      await reload();
      toast.success(t('slipPhoto.toast.deleted'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('slipPhoto.error.delete')));
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const openZoom = async (photo: SlipPhotoMeta) => {
    try {
      const res = await slipApi.getPhoto(slipId, photo.id);
      setZoom(res.data);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('slipPhoto.error.open')));
    }
  };

  if (loadFailed) {
    return (
      <div className="rounded-lg border border-line p-3 text-xs text-content-tertiary text-center">
        {t('slipPhoto.error.load')}
        <button
          type="button"
          onClick={() => void reload()}
          className="ml-2 underline text-blue-600 max-md:min-h-touch"
        >
          {t('slipPhoto.retry')}
        </button>
      </div>
    );
  }

  // 作廃済みで 1 枚も無いときは、押せない空欄を出しても意味がない
  if (!editable && photos.length === 0) return null;

  return (
    <div className={compact ? '' : 'rounded-lg border border-line p-3'}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[10px] text-content-tertiary">
          {t('slipPhoto.count', { count: photos.length })}
          <span className="ml-1 text-content-tertiary/70">{t('slipPhoto.title')}</span>
        </span>
        {!editable && (
          <span className="text-[10px] text-content-tertiary">{t('slipPhoto.voidReadonly')}</span>
        )}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {photos.map((photo) => (
          <div key={photo.id} className="relative group">
            <button
              type="button"
              onClick={() => void openZoom(photo)}
              /* 112px。62px では中身が判らず、必ずもう 1 回押させていた（実測 2026-09-03）。
                 弾窓 420px で 3 枚 / 詳細モーダル 560px で 4 枚が 1 行に収まる寸法。 */
              className="block w-28 h-28 rounded-lg overflow-hidden border border-line"
              title={
                photo.createdByName
                  ? t('slipPhoto.addedBy', { name: photo.createdByName })
                  : t('slipPhoto.photoAlt', { number: photo.position })
              }
            >
              {/* サムネは list が一緒に返す（1 枚 24KB 上限）。
                  原図はクリックで開いたときに 1 枚だけ引く */}
              <img
                src={slipThumbDataUrl(photo)}
                alt={t('slipPhoto.photoAlt', { number: photo.position })}
                className="w-full h-full object-cover"
                loading="lazy"
              />
            </button>
            {editable && isAdmin && (
              <button
                type="button"
                onClick={() => void handleDelete(photo)}
                disabled={busy}
                aria-label={t('slipPhoto.deleteAria', { number: photo.position })}
                title={t('slipPhoto.delete')}
                /* ⚠️ この形以外にしない。素の opacity-0 group-hover だとタッチ端末に
                   ホバーが無いので永久に押せず、撮り間違えた1枚が残り続ける。
                   photoDeleteReachable.guard.test.ts が機械で固定している */
                className="absolute -top-2 -right-2 w-6 h-6 bg-red-500 text-white rounded-full
 text-xs font-bold flex items-center justify-center shadow transition-opacity
 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
              >
                &times;
              </button>
            )}
          </div>
        ))}

        {editable && canAddMoreSlipPhotos(photos.length) && (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            className="w-28 h-28 rounded-lg border-2 border-dashed border-line flex flex-col items-center
 justify-center text-content-tertiary hover:border-blue-400 hover:text-blue-500 transition-colors"
          >
            {busy ? (
              <span className="w-4 h-4 border-2 border-line border-t-transparent rounded-full animate-spin" />
            ) : (
              <>
                <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z"
                  />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z" />
                </svg>
                <span className="text-[11px] mt-1">{t('slipPhoto.add')}</span>
              </>
            )}
          </button>
        )}

        {editable && !canAddMoreSlipPhotos(photos.length) && (
          <span className="text-[10px] text-content-tertiary">
            {t('slipPhoto.limit')}
          </span>
        )}

        {/* ⚠️ capture= を付けない。付けると相机が直起動し、
            「先に撮っておいて後で選ぶ」運用ができなくなる（大王の裁定 2026-08-16）。
            ⚠️ editable の中に置く —— 作廃済みで押せる物が無いのに入口だけ DOM に
            残すと、後から誰かが ref を叩いて作廃伝票へ写真を足せてしまう */}
        {editable && (
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleUpload(e)}
          />
        )}
      </div>

      {zoom && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setZoom(null)}
          role="presentation"
        >
          <img
            src={slipPhotoDataUrl(zoom)}
            alt={t('slipPhoto.photoAlt', { number: zoom.position })}
            className="max-w-full max-h-full object-contain rounded-lg"
          />
          <button
            type="button"
            onClick={() => setZoom(null)}
            aria-label={t('slipPhoto.close')}
            className="absolute top-4 right-4 w-11 h-11 rounded-full bg-white/90 text-gray-900
 text-xl flex items-center justify-center shadow"
          >
            &times;
          </button>
        </div>
      )}
    </div>
  );
}
