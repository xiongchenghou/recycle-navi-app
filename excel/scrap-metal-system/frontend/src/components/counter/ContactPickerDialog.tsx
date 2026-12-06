import { useCallback, useEffect, useState } from 'react';
import { customerApi } from '../../api/customers';
import { getApiErrorMessage } from '../../api/client';
import type { CustomerContact } from '../../types';
import { contactDocumentStatusKey } from '../../utils/contactDocumentStatus';
import { onRoster } from '../../utils/corporateDriverPick';
import { useI18n } from '../../i18n/useI18n';
import { Modal, Skeleton } from '../ui';
import { toast } from 'sonner';

/**
 * 法人の受付で「今日いらしたのはどなたか」を操作員が選ぶ（便5・裁定 59-2）。
 *
 * <h2>🔴 なぜ PC 側で選ぶのか</h2>
 *
 * <p>一社に運転手は何人も居て、<b>来る人は毎回変わる</b>。誰が来たかを決められるのは
 * 目の前で顔を見ている操作員だけで、iPad に選ばせると客が他の担当者の名前を見ることになる
 * （裁定 B-5: 主档の既存 PII を客の端末へ送らない）。</p>
 *
 * <p>🔴 <b>選んでも証件は読む</b>（大王裁定 2026-09-18:「法人司机来的话，不知道他是谁、
 * 以后有情况出现了就是麻烦」）。選ぶのは「誰の欄に書くか」を決めるためであって、
 * 本人確認を省くためではない。持っていない人は iPad 側の「証明書をお持ちでない方」から
 * 第④種（申告＋署名）へ抜ける ——「要有出口，很多人没带的话」。</p>
 *
 * <p>⚠️ ここで担当者を<b>作らない</b>。「はじめての方」は id 無しで返すだけで、
 * 実際に行が生えるのは客が iPad で名前を確かめた後 —— 選んだだけで帰った人の
 * 空っぽの担当者が名簿に溜まらないようにする。</p>
 */
export default function ContactPickerDialog({
  customerId, customerName, open, onPick, onClose,
}: {
  customerId: number;
  customerName?: string | null;
  open: boolean;
  /** 既登録を選んだらその人、「はじめての方」なら null */
  onPick: (contact: CustomerContact | null) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [contacts, setContacts] = useState<CustomerContact[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await customerApi.listContacts(customerId);
      // 「不再来了，收起」でしまった司機は選ばせない（裁定 168）。また来たら証件の照合が見つけて戻す
      setContacts((res.data ?? []).filter(onRoster));
    } catch (error) {
      // ⚠️ 名簿が引けなくても受付は止めない —— 「はじめての方」で進める
      toast.error(getApiErrorMessage(error, t('counterContactPicker.loadFailed')));
      setContacts([]);
    } finally {
      setLoading(false);
    }
  }, [customerId, t]);

  useEffect(() => { if (open) void load(); }, [open, load]);

  if (!open) return null;

  return (
    <Modal
      onClose={onClose}
      title={customerName
        ? t('counterContactPicker.titleNamed', { name: customerName })
        : t('counterContactPicker.title')}
    >
      <div className="p-4">
        <p className="mb-3 text-sm text-content-secondary">{t('counterContactPicker.hint')}</p>
        {loading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <div className="flex flex-col gap-2" data-testid="counter-contact-picker">
            {contacts.map((c) => {
              const documentStatusKey = contactDocumentStatusKey(c);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onPick(c)}
                  className="flex items-center gap-3 rounded-lg border border-line px-3 py-2 text-left hover:bg-surface-hover"
                  data-testid={`counter-contact-pick-${c.id}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{c.name}</span>
                    <span className="block truncate text-xs text-content-secondary">
                      {/* ⚠️ 証件の有無だけ言う。番号も画像もここには出さない */}
                      {t(documentStatusKey)}
                      {c.furigana ? ` / ${c.furigana}` : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm text-blue-600">{t('counterContactPicker.choose')}</span>
                </button>
              );
            })}
            {/* 🔴 名簿が空でも必ず出る道。これが無いと法人の初回受付が始められない */}
            <button
              type="button"
              onClick={() => onPick(null)}
              className="flex items-center gap-3 rounded-lg border border-dashed border-line px-3 py-2 text-left hover:bg-surface-hover"
              data-testid="counter-contact-pick-new"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{t('counterContactPicker.newPerson')}</span>
                <span className="block text-xs text-content-secondary">{t('counterContactPicker.newPersonHint')}</span>
              </span>
              <span className="shrink-0 text-sm text-blue-600">{t('counterContactPicker.choose')}</span>
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
