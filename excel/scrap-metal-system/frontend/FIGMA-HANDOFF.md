# Figma Design Handoff — 伝票入力 (Slip Entry) Page

> **Goal**: Redesign the UI/UX of the slip entry page for a scrap metal recycling management system.
> **Target**: Desktop-first (1440px+), responsive down to 1024px. Touch-friendly but keyboard-optimized.
> **Users**: Japanese recycling yard operators (age 30–60), performing 50–100 entries per day.
> **Language**: All UI labels in Japanese. Data includes Japanese names, Chinese characters.

---

## 1. Product Context

### 1.1 What is this?
A **purchase slip (仕入伝票)** entry system for a metal scrap recycling business in Japan. Operators weigh incoming scrap trucks, select metal products, and generate purchase receipts.

### 1.2 Core Workflow (per slip)
```
1. Truck arrives → Operator enters plate number (車号: 4-digit, e.g., "1818")
2. System auto-fills customer name from DB (or new customer registration)
3. Operator selects metal products (品名) from categorized list
4. Enters weights: gross weight (総重量), empty/tare weight (皮重)
5. System auto-calculates: dust deduction, net weight, line amount
6. Review totals → Save → Print (A4 three-part slip) → Done
```

### 1.3 Key Business Rules
- **7 item rows** per slip (fixed, not dynamically adding rows)
- Amounts in JPY (¥), tax-inclusive display
- Weights in kg (1 decimal place)
- Slip numbers are sequential (currently ~38950)
- **Multi-tab**: operators handle multiple trucks simultaneously (Chrome-style tabs)
- **Keyboard-driven**: operators rarely use mouse for data entry

---

## 2. Page Architecture

### 2.1 Overall Layout
```
┌─────────────────────────────────────────────────────────┐
│  Sidebar (180px collapsed / expanded)                   │
│  ┌─────────────────────────────────────────────────────┐│
│  │  Chrome-style Tab Bar (draggable, resizable height) ││
│  ├─────────────────────────────────────────────────────┤│
│  │                                                     ││
│  │  Slip Form Area (scrollable)                        ││
│  │  ┌───────────────────────────────────────────────┐  ││
│  │  │ Header: Slip# + Status + Actions (print/save) │  ││
│  │  ├───────────────────────────────────────────────┤  ││
│  │  │ Customer Info Row:                            │  ││
│  │  │ [車号] [顧客名] [入力者▼] [備考▼]            │  ││
│  │  ├───────────────────────────────────────────────┤  ││
│  │  │ Items Table (7 rows):                         │  ││
│  │  │ # | 品名▼ | 総重量 | 皮重 | ダスト% |        │  ││
│  │  │   | ダスト引 | 重量引 | 正味 | 単価 | 金額    │  ││
│  │  ├───────────────────────────────────────────────┤  ││
│  │  │ Footer: Total ¥XX,XXX | Tax ¥X,XXX | Pretax  │  ││
│  │  └───────────────────────────────────────────────┘  ││
│  └─────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────┘
```

### 2.2 Component Hierarchy
```
NewSlip (page)
├── TabBar (Chrome-style, dnd-kit draggable)
│   ├── Tab × N (plate# + customer name + status badge)
│   └── [+] Add Tab button
└── SlipForm (one per tab, only active tab visible)
    ├── Header Row
    │   ├── Slip number display (auto-assigned on save)
    │   ├── Status badge (入力中 / 保存可 / 保存済 / 印刷済 / 記帳済)
    │   └── Action buttons: [背景色] [印刷] [クリア] [保存]
    ├── Customer Info Section
    │   ├── PlateNo input (4-digit number, with clear ✕)
    │   ├── CustomerName input (search dropdown with pinyin/kana)
    │   ├── Operator dropdown (入力者)
    │   └── Remarks dropdown (備考, with presets)
    ├── Items Table (7 fixed rows)
    │   ├── Column headers: #, 品名, 総重量, 皮重, ダスト%, ダスト引, 重量引, 正味, 単価, 金額
    │   └── Row × 7 (progressive activation — row N+1 activates when row N has data)
    │       ├── Product selector (click → modal overlay)
    │       ├── Weight inputs (numeric, auto-calculate on change)
    │       ├── Calculated fields (read-only, colored backgrounds)
    │       └── Delete row button (✕, appears on hover)
    ├── Totals Footer
    │   ├── 合計金額(税込) — large, prominent
    │   ├── うち消費税
    │   └── 税抜金額
    └── Overlays
        ├── ProductSelector modal (categorized product list)
        ├── CustomerSearchDropdown (search results)
        ├── SlipPrintPreview (A4 print, triggered by print button)
        └── LedgerConfirmDialog (cash ledger confirmation)
```

---

## 3. Design Tokens

### 3.1 Color System (CSS Custom Properties, space-separated RGB)

| Token | Light Mode | Dark Mode | Usage |
|-------|-----------|-----------|-------|
| `--layout-bg` | `243 244 246` (gray-100) | `17 24 39` (gray-900) | Page background |
| `--content-bg` | `255 255 255` (white) | `31 41 55` (gray-800) | Form content area |
| `--card-bg` | `255 255 255` (white) | `31 41 55` (gray-800) | Cards, dropdowns |
| `--card-alt` | `249 250 251` (gray-50) | `55 65 81` (gray-700) | Alternating rows |
| `--text-primary` | `17 24 39` (gray-900) | `249 250 251` (gray-50) | Main text |
| `--text-secondary` | `107 114 128` (gray-500) | `156 163 175` (gray-400) | Labels, hints |
| `--text-tertiary` | `156 163 175` (gray-400) | `107 114 128` (gray-500) | Placeholder |
| `--border-color` | `229 231 235` (gray-200) | `55 65 81` (gray-700) | Default borders |
| `--border-strong` | `209 213 219` (gray-300) | `75 85 99` (gray-600) | Emphasis borders |
| `--hover-bg` | `243 244 246` (gray-100) | `63 73 90` | Hover states |
| `--input-bg` | `255 255 255` (white) | `55 65 81` (gray-700) | Input fields |
| `--input-border` | `229 231 235` (gray-200) | `75 85 99` (gray-600) | Input borders |

#### Slip-specific semantic colors:
| Token | Light | Dark | Usage |
|-------|-------|------|-------|
| `--section-label` | indigo-600 | indigo-300 | Section headings |
| `--calc-field-bg` | emerald-50 | emerald/0.1 | Calculated fields (dust, net weight) |
| `--calc-field-text` | emerald-600 | emerald-300 | Calculated field text |
| `--amount-field-bg` | blue-50 | blue/0.1 | Amount fields |
| `--amount-field-text` | blue-600 | blue-300 | Amount field text |
| `--active-row-bar` | indigo-500 | indigo-400 | Active row left indicator |

#### Accent palette (8 colors, each with -bg / solid / -border):
indigo, emerald, blue, amber, red, green, purple, cyan

### 3.2 Typography

| Element | Font | Size | Weight | Tracking |
|---------|------|------|--------|----------|
| Body | Segoe UI, Microsoft YaHei, Meiryo, PingFang SC, Hiragino Sans | 14px (base) | 400 | Normal |
| Section label | Same | 11.2px (0.7rem) | 700 | 0.05em |
| Field label | Same | 11px | 700 | 0.05em |
| Table header | Same | 11px | 600 | Normal |
| Input text | Same | 16px (1rem) | 700 | Normal |
| Total amount | Same | 24-28px | 800 | Normal |
| Tab label | Same | 11px | 500–600 | Normal |
| Status badge | Same | 10-11px | 600-700 | Normal |

### 3.3 Spacing Scale (Tailwind-based)
```
0.5 = 2px    1 = 4px    1.5 = 6px    2 = 8px    2.5 = 10px
3 = 12px     4 = 16px   5 = 20px     6 = 24px   8 = 32px
```

### 3.4 Border Radius
- Inputs: `rounded-lg` (8px)
- Cards/Sections: `rounded-xl` (12px) or `rounded-lg` (8px)
- Badges: `rounded-full` (9999px) or `rounded` (4px)
- Buttons: `rounded-lg` (8px)

### 3.5 Shadows
- Default: `0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)`
- Elevated (dropdowns): `shadow-lg`
- Input focus: `0 0 0 3px rgba(59,130,246,0.12), 0 0 16px 2px rgba(59,130,246,0.08)`

---

## 4. Component Specifications

### 4.1 Tab Bar

**Structure**: Horizontal bar at top of form area, Chrome-style tabs
- Height: Adjustable by user (drag handle), stored in localStorage, default ~36px
- Supports `flex-wrap` for multi-row when many tabs open
- Tabs are draggable (reorder via dnd-kit)

**Single Tab anatomy**:
```
┌─[color bar]─────────────────────────────────────────┐
│ [duplicate indicator?] 🚗 1818  小林  [status] [✕]  │
└─────────────────────────────────────────────────────┘
```

| Element | Detail |
|---------|--------|
| Left color bar | 4px, colored when duplicate customer detected (red/orange/yellow cycle) |
| Plate icon | 🚗 emoji, text-xs |
| Plate number | Bold, monospace-like, 4 digits |
| Customer name | Regular weight, truncated |
| Status badge | Colored pill: 入力中(gray), 保存可(blue), 保存済(green), 未保存(orange), 印刷済(indigo), 記帳済(blinking green glow) |
| Close button | ✕, appears on hover, 14×14px |

**Tab states**:
| State | Visual |
|-------|--------|
| Active | White/dark bg, bottom border overlaps bar border, slight shadow |
| Inactive | Transparent bg, hover → subtle bg change |
| Empty (no data) | No status badge shown |
| Has unsaved changes | Orange status badge "未保存変更あり" |

**Tab bar extras**:
- [+] button at end to add new tab
- Right-click context menu: Copy tab / Refresh / Close others / Close all
- Keyboard: Ctrl+N (new), Ctrl+D (duplicate), Ctrl+Tab (next), Ctrl+Shift+Tab (prev)

### 4.2 Slip Form Header

```
┌──────────────────────────────────────────────────────────────────┐
│ 伝票番号 [38950]  新規伝票  [入力中]     [🎨] [🖨印刷] [↻クリア] [✓保存] │
└──────────────────────────────────────────────────────────────────┘
```

| Element | Detail |
|---------|--------|
| Slip number | "伝票番号" label + number (shown after first save, "新規伝票" before) |
| Status badge | Same coloring as tab status |
| Background color picker | 🎨 icon → dropdown with 9 color presets (水色/緑/黄色/ピンク/紫/オレンジ/グレー/クリーム/デフォルト) |
| Print button | 🖨 + "印刷", enabled only after save |
| Clear button | ↻ + "クリア", resets form |
| Save button | ✓ + "保存", enabled when form valid (customer + operator + ≥1 item) |

**Background color presets** (applied to entire form area):
```
Default: transparent
水色: #f0f9ff    緑: #f0fdf4    黄色: #fefce8
ピンク: #fef2f2  紫: #faf5ff    オレンジ: #fff7ed
グレー: #f8fafc  クリーム: #fffbeb
```

### 4.3 Customer Info Section

**Current layout** (single horizontal row):
```
┌──────────┐ ┌──────────────────┐ ┌──────────────┐ ┌───────────────────┐
│  車号     │ │  顧客名           │ │  入力者  ▼   │ │  備考(任意)    ▼  │
│  [1818 ✕]│ │  [小林        ✕] │ │  [四本松 誠] │ │  [備考テキスト]   │
└──────────┘ └──────────────────┘ └──────────────┘ └───────────────────┘
```

| Field | Width | Input Type | Behavior |
|-------|-------|-----------|----------|
| 車号 (Plate No.) | ~120px | Number input, 4 digits max | On blur/Enter → search customer by plate. Clear ✕ button. |
| 顧客名 (Customer) | flex-1 | Text input with dropdown | Type → search by name/pinyin. Dropdown shows matching customers with photo, plate, features. Clear ✕. |
| 入力者 (Operator) | ~160px | Custom dropdown | Select from list of active operators. Default = logged-in operator. |
| 備考 (Remarks) | ~250px | Text input + dropdown arrow | Free text + preset dropdown (top 5 most-used remarks from DB). |

**CustomerSearchDropdown** details:
- Triggers on: type ≥1 char in customer name field
- Shows: matching customers with photo thumbnail, name, plate#, features
- Inline edit: can edit plate/features/photo directly in dropdown
- Auto-complete: selecting a customer fills both plateNo and customerName

### 4.4 Items Table

**Column definitions** (10 columns + row number + delete):

| # | Column | Japanese | Width | Type | Editable |
|---|--------|----------|-------|------|----------|
| 0 | Row# | # | 32px | Display | No |
| 1 | Product | 品名 | ~240px | Dropdown → Modal | Yes (click opens ProductSelector) |
| 2 | Gross Weight | 総重量 | ~90px | Number input (kg) | Yes |
| 3 | Empty Weight | 皮重 | ~90px | Number input (kg) | Yes |
| 4 | Dust Rate | ダスト% | ~70px | Number input (%) | Yes (pre-filled from product default) |
| 5 | Dust Deduction | ダスト引 | ~80px | Calculated | No — green bg |
| 6 | Weight Deduction | 重量引 | ~80px | Number input (kg) | Yes |
| 7 | Net Weight | 正味 | ~80px | Calculated | No — green bg |
| 8 | Unit Price | 単価 | ~90px | Number input (¥) | Yes (pre-filled from product) |
| 9 | Amount | 金額 | ~100px | Calculated | No — blue bg |
| 10 | Delete | - | 28px | Icon button ✕ | Yes (hover visible) |

**Row states**:
| State | Visual |
|-------|--------|
| Inactive (locked) | All inputs disabled, opacity-50 |
| Active (no data) | Inputs enabled, no left bar |
| Active (has data) | Left indigo bar (3px inset box-shadow), full opacity |
| Focused input | Blue glow ring |

**Row activation rule**: Row N+1 becomes active when Row N has any data in any field.

**Calculated fields formulas**:
```
Dust Deduction = Round((Gross − Empty) × DustRate% / 100, 2)
Net Weight = Gross − Empty − DustDeduction − WeightDeduction
Amount = Math.floor(NetWeight × UnitPrice)  // truncate, NOT round
```

**Auto-behaviors**:
- Selecting a product → auto-fills DustRate and UnitPrice from DB
- Changing any weight/rate → instant recalculation
- Full-width number input → auto-converted to half-width (全角→半角)
- Tab key → move to next editable field in same row, then next row

### 4.5 ProductSelector Modal

**Trigger**: Click on any product cell in the items table
**Layout**: Full-screen overlay with categories

```
┌────────────────────────────────────────────────────┐
│  品目を選択           [🔍 検索...]      [✕ 閉じる]  │
├────────────────────────────────────────────────────┤
│  ★常用  ┃  鉄類  ┃  非鉄  ┃  銅類  ┃  真鍮  ┃... │
│ ─────────┼─────────┼────────┼────────┼─────── │
│  ガス切粉 │ 新断    │ 銅線A  │ 真鍮棒 │ ...    │
│  Ｈ２     │ 鉄プレス │ 銅管   │ バルブ │ ...    │
│  ギロチン │ ダライ粉 │ 込銅   │ ...    │ ...    │
│  ...      │ ...     │ ...    │ ...    │ ...    │
└────────────────────────────────────────────────────┘
```

- **11 categories**: 鉄類, 非鉄, 銅類, 真鍮, 高銅, アルミ, ステンレス, 亜鉛類, モーター, バッテリー, パイプ管類
- Desktop: CSS multi-column masonry layout (2-7 columns based on viewport)
- Each product item shows: name + current price + ★ favorite toggle
- Search bar: instant client-side filter across all categories
- Keyboard: ↑↓←→ to navigate, Enter to select, Esc to close, type to search

### 4.6 Totals Footer

```
┌─────────────────────────────────────────────────────────────────┐
│                              合計金額(税込)  うち消費税   税抜金額 │
│                                 ¥22,990      ¥2,090     ¥20,900 │
└─────────────────────────────────────────────────────────────────┘
```

| Element | Style |
|---------|-------|
| Container | Fixed to bottom-right, gradient background (blue→indigo) |
| Total amount | Largest text (text-2xl+), bold, blue color, ¥ prefix with toLocaleString |
| Tax / Pretax | Smaller text, secondary color |
| Expand toggle | ▼ arrow to show/hide breakdown |

**Tax calculation**: `Tax = Math.round(Total × 10 / 110)` (inclusive tax method)

### 4.7 Print Preview (SlipPrintPreview)

- Triggered by "印刷" button after save
- Full overlay with A4 preview
- Three sections: 仕入伝票(控), 仕入伝票, 計量票
- Company logo, stamp (印鑑) overlay, registration number
- Yu Mincho (明朝体) font
- `@media print` styles for clean output

---

## 5. Interaction Patterns & User Flows

### 5.1 New Slip Entry (Happy Path)
```
1. Page loads → 1 empty tab active, operator pre-filled from login
2. Type plate number "1818" → Enter
3. System searches → finds "小林" → auto-fills customer name
4. Click Row 1 product cell → ProductSelector opens
5. Select "ガス切粉" → modal closes, product filled, dustRate=5%, unitPrice=30
6. Type gross weight "1520" → Tab → type empty weight "500"
7. System calculates: dust=51.00, net=969.00, amount=¥29,070
8. (Optionally add more rows)
9. Click [保存] → Slip #38951 assigned → Status changes to "保存済"
10. Click [印刷] → Print preview appears → browser print dialog
11. Tab status → "印刷済"
```

### 5.2 Multi-tab Workflow
```
1. Truck A arrives → Enter data in Tab 1
2. Truck B arrives before A is done → Ctrl+N → new Tab 2
3. Enter Truck B data → Save → Print
4. Switch back to Tab 1 (click or Ctrl+Tab) → Continue entering
5. Close completed tabs (✕ with unsaved confirmation)
```

### 5.3 Edit Existing Slip
```
1. From Transaction History page → click "Edit" on a slip
2. Opens new tab with all data pre-filled
3. Modify fields → Status shows "未保存変更あり"
4. Save → updates existing slip (PUT request)
```

### 5.4 Keyboard Shortcuts
| Key | Action |
|-----|--------|
| Ctrl+N | New tab |
| Ctrl+D | Duplicate current tab (copies customer info) |
| Ctrl+Tab | Next tab |
| Ctrl+Shift+Tab | Previous tab |
| Tab | Next field |
| Shift+Tab | Previous field |
| Enter | In plate field → search customer; In product cell → open selector |
| Esc | Close any open modal/dropdown |

---

## 6. Status System

### 6.1 Slip Lifecycle
```
[empty] → 入力中 → 保存可 → 保存済 → (edit) → 未保存変更あり → 保存済
                                    ↓
                              印刷済 → 記帳済 → (VOID/作廃)
```

### 6.2 Status Badge Colors
| Status | Label | Color | Background |
|--------|-------|-------|------------|
| INPUTTING | 入力中 | gray-600 | gray-100 |
| SAVEABLE | 保存可 | blue-600 | blue-50 |
| SAVED | 保存済 | green-700 | green-100 |
| MODIFIED | 未保存変更あり | orange-700 | orange-100 |
| PRINTED | 印刷済 | indigo-700 | indigo-100 |
| LEDGER_CONFIRMED | 記帳済 | emerald-700 | emerald-100, blinking glow animation |
| VOID | 取消済 | red-600 | red-100, strikethrough |

---

## 7. Current UI Pain Points (Designer Brief)

### 7.1 Layout Issues
1. **Table is too wide** — 10+ columns squeeze on 1440px screens, small touch targets
2. **Customer info row feels cramped** — all 4 fields on one line, labels above
3. **Header area is busy** — slip number + status + 4 action buttons on same row
4. **Totals footer is disconnected** — small fixed area in corner, easy to miss
5. **No visual hierarchy** — all sections look similar, no clear "flow" from top to bottom
6. **Rows 5-7 are almost never used** — 7 fixed rows wastes vertical space for typical 1-3 item slips

### 7.2 UX Issues
1. **Product selection requires too many clicks** — modal is heavy for quick repeat entries
2. **No recent/frequent products shortcut** — must navigate categories every time
3. **Weight input lacks validation feedback** — no visual cue until calculation happens
4. **Tab labels too small** — hard to distinguish when 5+ tabs open
5. **Status changes not obvious** — small badge, no transition animation
6. **No confirmation on save success** — only a toast notification

### 7.3 What Works Well (Keep)
1. Multi-tab concept — essential for multi-truck workflow
2. Auto-calculation on input — immediate feedback
3. Customer auto-search by plate — fast customer identification
4. Color-coded calculated vs. editable fields — clear distinction
5. Background color customization — operators like personal touches
6. Chrome-style tab dragging — familiar mental model

---

## 8. Data Models (for realistic mock data)

### 8.1 Sample Customer
```json
{
  "id": 42,
  "plateNo": "1818",
  "name": "小林",
  "region": "品川",
  "features": "白いトラック、いつも午前中に来る",
  "totalTransactions": 156,
  "totalAmount": 2340000
}
```

### 8.2 Sample Products (by category)
```
鉄類: ガス切粉(¥30/kg), Ｈ２(¥32/kg), ギロチン(¥33/kg), 新断(¥38/kg), 鉄プレス(¥28/kg)
銅類: 銅線A(¥1,100/kg), 込銅(¥980/kg), 銅管(¥1,050/kg), 銅ラジエター(¥750/kg)
真鍮: 真鍮棒(¥650/kg), バルブ(¥600/kg), 真鍮ダライ(¥550/kg)
アルミ: アルミサッシ(¥180/kg), アルミ機械(¥150/kg), アルミ缶(¥120/kg)
ステンレス: SUS304(¥180/kg), SUS430(¥80/kg), SUSダライ(¥120/kg)
```

### 8.3 Sample Completed Slip
```json
{
  "slipNo": 38946,
  "customerName": "森下興業株式会社",
  "plateNo": "122",
  "operatorName": "四本松 里佳",
  "status": "SAVED",
  "totalAmount": 22990,
  "taxAmount": 2090,
  "items": [
    {
      "productName": "ガス切粉",
      "grossWeight": 1520.0,
      "emptyWeight": 500.0,
      "dustRate": 5.0,
      "dustDeduction": 51.0,
      "weightDeduction": 0.0,
      "netWeight": 969.0,
      "unitPrice": 30,
      "amount": 29070
    }
  ]
}
```

### 8.4 Operators
```
四本松 里佳 (OPERATOR) — main office, daily use
塚田 龍偉 (OPERATOR) — main office, daily use
四本松 誠 (OPERATOR) — manager/admin
室外操作員A/B/C (FIELD_OPERATOR) — yard scale operators
```

---

## 9. Technical Constraints for Designer

### 9.1 Must Preserve
- **Calculation accuracy**: formulas are legally mandated, cannot change field relationships
- **7 item rows**: business rule, always exactly 7 (some can be empty)
- **10 data columns per row**: all are required fields, cannot remove any
- **Multi-tab**: operators need simultaneous slips, non-negotiable
- **Keyboard flow**: Tab/Enter navigation must work for fast data entry
- **Print output**: final printed slip is A4 three-part, separate from screen UI
- **Light/Dark mode**: both must work, using CSS custom property token system

### 9.2 Flexible
- Layout arrangement (grid vs. table, horizontal vs. vertical grouping)
- Row appearance (card-style, inline, expandable accordion, etc.)
- Product selection method (modal, sidebar panel, inline dropdown, etc.)
- Where totals appear (footer, sidebar, inline, sticky, etc.)
- Tab bar position and style
- Overall page composition and whitespace

### 9.3 Viewport Targets
| Breakpoint | Use Case |
|-----------|----------|
| 1920px+ | Office dual-monitor, most common |
| 1440px | Laptop at office desk |
| 1280px | Smaller laptop |
| 1024px | Tablet landscape (yard scale station) |

---

## 10. Design Deliverables Requested

1. **Full page redesign** of the slip entry form (伝票入力)
2. **All states**: empty form, filling in progress, saved, printed
3. **Component variants**: Tab states, row states, button states
4. **Product selector** redesign
5. **Mobile/tablet consideration** for yard-side use
6. **Light and dark mode** versions
7. **Interaction notes**: hover, focus, transition specs

---

## Appendix A: Current Screenshot Reference

The current UI looks like this (light mode, 1440px viewport):

```
┌─ Sidebar ─┬─ Tab Bar: [🚗11 車番11 入力中] [🚗1 車番11 入力中] [🚗1818 小林 入力中 ✕] [+] ──┐
│ 仁和商事   │ ┌─────────────────────────────────────────────────────────────────────┐       │
│ 株式会社   │ │  伝票番号  新規伝票  入力中              [🎨] [印刷] [クリア] [保存]  │       │
│            │ ├──────┬──────────┬──────────┬──────────────────────────────┤       │
│ ■伝票入力  │ │ 車号  │ 顧客名    │ 入力者    │ 備考(任意)                    │       │
│ □Dashboard │ │[1818✕]│[小林   ✕]│[四本松誠▼]│[                         ▼]│       │
│ □取引履歴  │ ├──┬────┴──┬───┬───┬─────┬────┬────┬────┬────┬─────────────┤       │
│ □顧客管理  │ │# │品名  ▼│総重量│皮重│ﾀﾞｽﾄ%│ﾀﾞｽﾄ引│重量引│正味│単価│ 金額       │       │
│ □商品管理  │ ├──┼───────┼────┼───┼─────┼────┼────┼────┼────┼─────────────┤       │
│            │ │1 │品名入力│0.0 │0.0│  % │ ---│0.0 │ ---│ ¥0 │ ---         │       │
│ 管理・分析 │ │2 │品名入力│0.0 │0.0│  % │ ---│0.0 │ ---│ ¥0 │ ---         │       │
│ □統計ﾚﾎﾟｰﾄ│ │3 │品名入力│0.0 │0.0│  % │ ---│0.0 │ ---│ ¥0 │ ---         │       │
│ □現金管理  │ │4 │品名入力│0.0 │0.0│  % │ ---│0.0 │ ---│ ¥0 │ ---         │       │
│ □在庫管理  │ │5 │品名入力│0.0 │0.0│  % │ ---│0.0 │ ---│ ¥0 │ ---         │       │
│            │ │6 │品名入力│0.0 │0.0│  % │ ---│0.0 │ ---│ ¥0 │ ---         │       │
│ 設定      │ │7 │品名入力│0.0 │0.0│  % │ ---│0.0 │ ---│ ¥0 │ ---         │       │
│ □備考設定  │ ├──┴───────┴────┴───┴─────┴────┴────┴────┴────┴─────────────┤       │
│ □会社設定  │ │                            合計(税込) うち消費税  税抜金額  │       │
│            │ │                              ¥0      ¥0        ¥0       │       │
│ ☾ ﾗｲﾄﾓｰﾄﾞ │ └─────────────────────────────────────────────────────────────────────┘       │
│ 四本松 誠  │                                                                              │
└────────────┴──────────────────────────────────────────────────────────────────────────────┘
```

---

## Appendix B: Figma Import Notes

- All color tokens use **space-separated RGB** (e.g., `243 244 246`), convert to hex for Figma:
  - `243 244 246` → `#F3F4F6`
  - `17 24 39` → `#111827`
- Font stack priority: Segoe UI → Meiryo → Hiragino Sans (use Noto Sans JP in Figma as proxy)
- Icons: Heroicons v2 (outline style, 24px viewBox, strokeWidth 1.5)
- All measurements in px (not rem) for Figma

### Quick Color Reference (Hex)
```
Light Background:  #F3F4F6    Dark Background:  #111827
Light Content:     #FFFFFF    Dark Content:     #1F2937
Light Card:        #FFFFFF    Dark Card:        #1F2937
Light Card Alt:    #F9FAFB    Dark Card Alt:    #374151
Light Text:        #111827    Dark Text:        #F9FAFB
Light Border:      #E5E7EB    Dark Border:      #374151
Primary Accent:    #6366F1    (Indigo-500)
Success:           #059669    (Emerald-600)
Warning:           #D97706    (Amber-600)
Error:             #DC2626    (Red-600)
Info:              #2563EB    (Blue-600)
Calc Field Light:  #ECFDF5    Calc Field Dark:  rgba(16,185,129,0.1)
Amount Field Light: #EFF6FF   Amount Field Dark: rgba(59,130,246,0.1)
```
