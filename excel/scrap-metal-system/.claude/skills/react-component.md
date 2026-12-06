---
name: react-component
description: >
  Reactコンポーネントの作成・修正パターン。Tailwind CSS、hooks、状態管理、
  モーダル、テーブル、フォームなど共通UIパターン。
  Use when: コンポーネント作成, React component, UI修正, モーダル, テーブル,
  フォーム, Tailwind, hooks, useState, useEffect, Zustand.
---

# React コンポーネントパターン

## ファイル配置

```
frontend/src/
├── components/ (28)  # 共通コンポーネント + product/サブコンポーネント(7)
├── pages/ (12)       # ページコンポーネント
├── hooks/ (1)        # カスタムフック（useCustomerSearch）
├── stores/ (8)       # Zustand ストア
├── api/ (16)         # APIクライアント
├── utils/ (9)        # ユーティリティ（calculation, plateValidation, toHalfWidth等）
└── types.ts          # 全TypeScript型定義
```

## 基本コンポーネント構造

```tsx
import React, { useState, useEffect, useCallback } from 'react';

interface Props {
  title: string;
  onSave: (data: DataType) => void;
  initialData?: DataType;
}

const MyComponent: React.FC<Props> = ({ title, onSave, initialData }) => {
  const [data, setData] = useState<DataType>(initialData || defaultValue);

  return (
    <div className="bg-white rounded-lg shadow p-4">
      <h2 className="text-lg font-semibold mb-4">{title}</h2>
      {/* コンテンツ */}
    </div>
  );
};

export default MyComponent;
```

## よく使うUIパターン

### モーダルダイアログ

```tsx
interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

const Modal: React.FC<ModalProps> = ({ isOpen, onClose, children }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl max-w-4xl w-full mx-4 max-h-[90vh] overflow-y-auto">
        <div className="p-6">
          {children}
          <button onClick={onClose}
            className="mt-4 px-4 py-2 bg-gray-500 text-white rounded hover:bg-gray-600">
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
};
```

### データテーブル

```tsx
<div className="overflow-x-auto">
  <table className="min-w-full divide-y divide-gray-200">
    <thead className="bg-gray-50">
      <tr>
        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">
          カラム名
        </th>
      </tr>
    </thead>
    <tbody className="bg-white divide-y divide-gray-200">
      {items.map((item) => (
        <tr key={item.id} className="hover:bg-gray-50">
          <td className="px-4 py-3 whitespace-nowrap text-sm">
            {item.value}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
</div>
```

### フォーム入力

```tsx
<div className="grid grid-cols-2 gap-4">
  <div>
    <label className="block text-sm font-medium text-gray-700 mb-1">
      ラベル
    </label>
    <input
      type="text"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      placeholder="プレースホルダー"
      className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm
                 focus:outline-none focus:ring-2 focus:ring-blue-500"
    />
  </div>
</div>
```

## 状態管理パターン

### ローカル状態（useState）
一つのコンポーネント内で完結する状態。

### Zustand ストア（グローバル状態）

```tsx
// stores/useXxxStore.ts
import { create } from 'zustand';

interface XxxState {
  value: string;
  setValue: (v: string) => void;
  reset: () => void;
}

export const useXxxStore = create<XxxState>((set) => ({
  value: '',
  setValue: (v) => set({ value: v }),
  reset: () => set({ value: '' }),
}));
```

```tsx
// コンポーネントで使用
const { value, setValue } = useXxxStore();
```

既存ストア(8つ):
- `useAuthStore` — JWT認証状態(token/operator/role)
- `useSlipTabStore` — 伝票マルチタブ管理
- `useSlipSearchStore` — 伝票検索フィルター
- `useCustomerSearchStore` — 顧客検索条件管理
- `useProductStore` — 商品データキャッシュ
- `useLayoutStore` — サイドバー折りたたみ
- `useCompanySettingsStore` — 会社Logo/名称/スローガン
- `useFavoriteStore` — お気に入り商品

### カスタムフック

```tsx
// hooks/useXxx.ts
export function useXxx(param: string) {
  const [data, setData] = useState<DataType | null>(null);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get(param);
      setData(res.data);
    } finally {
      setLoading(false);
    }
  }, [param]);

  return { data, loading, fetch };
}
```

## 通知パターン（Sonner）

```tsx
import { toast } from 'sonner';

// ⚠️ Toasterは Layout.tsx に統一配置済み。各ページで追加しない！
// 使用
toast.success('保存しました');
toast.error('エラーが発生しました');
toast.info('処理中...');
```

## 全角→半角変換（必須ルール）

数字のみの入力フィールドには必ず `toHalfWidthNum()` を適用:

```tsx
import { toHalfWidthNum } from '../utils/toHalfWidth';

<input
  value={value}
  onChange={e => setValue(toHalfWidthNum(e.target.value).replace(/[^0-9]/g, '').slice(0, maxLength))}
/>
```

分類番号には `filterPlateClass()` を使用（位置別フィルタ内蔵）:

```tsx
import { filterPlateClass } from '../utils/plateValidation';
onChange={e => setDraft(filterPlateClass(e.target.value).slice(0, 3))}
```

## ポップアップ相互排他パターン

ナンバープレート系ピッカーは `plate-popup-close` イベントで相互排他:

```tsx
// 開く時: 他のポップアップを閉じる
const openPopup = () => {
  window.dispatchEvent(new Event('plate-popup-close'));
  setOpen(true);
};

// 他から閉じられた時: 保存して閉じる
useEffect(() => {
  if (!open) return;
  const handler = () => saveAndClose();
  window.addEventListener('plate-popup-close', handler);
  return () => window.removeEventListener('plate-popup-close', handler);
}, [open, saveAndClose]);
```

## Tailwind CSS + テーマシステム

⚠️ **dark mode対応**: hardcoded色（`bg-white`, `border-slate-200`等）は避け、テーマクラスを使用:

| 用途 | テーマクラス |
|------|------------|
| カード背景 | `bg-surface-card rounded-lg shadow p-4` |
| 代替背景 | `bg-surface-alt` |
| テキスト | `text-content` / `text-content-secondary` / `text-content-tertiary` |
| ボーダー | `border-line` |
| ホバー | `hover:bg-surface-hover`（**JSX に `:hover` を書く**。昔の `t-bg-hover` は死んでいる） |

ボタンは通常通りTailwind:
| ボタン(プライマリ) | `px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700` |
| ボタン(危険) | `px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700` |

## 検証

```bash
cd excel/scrap-metal-system/frontend
export PATH="/c/Program Files/nodejs:$PATH"
npm run build    # TypeScript型チェック + 本番ビルド
npm run dev      # 開発サーバー起動
```
