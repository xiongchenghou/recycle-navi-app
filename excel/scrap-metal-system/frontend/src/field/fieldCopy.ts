/**
 * 外場モードの文言（日・中・EN・VI）。出どころは D 草稿 v5（https://claude.ai/artifact/Jd5QeHVh96tvXjjWcgeYP5 ・大王 10-18 点頭）。
 *
 * 外場は PC の i18n（ja/zh/en・操作員ごと）と別に、端末の画面で言語を切り替える（一屏一言語・越南語あり）ので、字典を分けてある。
 * 🔴 中・英・越は D の起草。上線前に母語の人が核る（需求 §2-8）。直すときはここだけ。
 */
export type FieldLang = 'ja' | 'zh' | 'en' | 'vi';
export const FIELD_LANGS: readonly FieldLang[] = ['ja', 'zh', 'en', 'vi'];
/** 言語の釦（「🌐 日本語 ▾」）と開いた一覧に出す名前（その言語自身の書き方） */
export const FIELD_LANG_NAME: Record<FieldLang, string> = { ja: '日本語', zh: '中文', en: 'English', vi: 'Tiếng Việt' };
/** 上の帯の言語釦は小さく（紙のメモ版 ②「A 缩小留原位」）: 地球＋1〜2 字。開いた一覧は正式名 */
export const FIELD_LANG_SHORT: Record<FieldLang, string> = { ja: '日', zh: '中', en: 'EN', vi: 'VI' };

export type FieldCopy = {
  busy: string; changed: string; history: string;
  printedToast: string; printedToast2: string;
  /** 印刷で閉じたタブの跡の小札（大王 11-08 卡答）。伝票番号がある時／無い時（車番） */
  printedChip: string; printedChipVeh: string;
  /** 戻されたまま内場が強制印刷した（D 草稿 v2 f・大王 10-19）。「わかった」まで残す */
  forcedPrinted: string; forcedUnsent: string; forcedOk: string;
  returned: string; returned2: string;
  historyCols: [string, string, string, string, string, string];
  today: string; historyReadOnly: string; close: string;
  stInput: string; stSent: string; stBack: string; stLock: string; stNew: string; stFromOffice: string;
  /** 履歴の状態（field-launch/1 の outcome） */
  stPrinted: string; stEnded: string; stDiscarded: string;
  /** 内場が「同じ荷」で閉じた（{no}＝伝票番号） */
  stSameLoad: string;
  newVehicle: string; noPlate: string;
  /** 10-26 裁定 140「車番はあとで（先に量る）」 */
  plateLater: string; plateNotYet: string;
  /** 車番が空で送信釦が灰色のときの一行（11-08）。2.3 の版面もこの鍵を使う */
  sendNeedsPlate: string; enterPlateNo: string; demo: string; lineNew: string; lineAmend: string; keyOk: string; online: string; offline: string;
  vehicleNo: string; plate: string; /** 車の行の客の名の見出し（内場が付けた客・任務 3） */ customer: string; tapToChoose: string; pickProduct: string;
  items: string; rowsEntered: string; addRow: string;
  cols: [string, string, string, string, string, string, string];
    /** ゴミの行（外場ゴミ 案 1・D 草稿 3DUeBkSRfLW89pU7cvmnpo）。釦・品名の格（2 行目は「紙に出ない」）・鍵盤の見出し・皮重だけの空の格・正味 0 以下の赤字 */
  addGomi: string; gomiName: string; gomiOffPaper: string; gomiPad: string; gomiBlocked: string; gomiRowBlocked: string;
  units: [string, string, string, string, string, string, string];
  remark: string; remarkPlaceholder: string;
  netTotal: string; itemCount: string;
  send: string; resend: string; checkResult: string;
  /** 下の一行（紙のメモ版・大王 11-12 問答卡「照这 4 句」）: 車番が無い／品名が要る／重さが要る／そろった。何行目かは言わない（光る格が示す） */
  hintPlate: string; hintProduct: string; hintWeight: string; hintReady: string;
  /** hintReady は 2 行（\n・句の切れ目で折る＝語の途中で折れない） */
  lineSent: string; lineBack: string; lineLock: string; lineOffline: string;
  plateTitle: string; plateSteps: [string, string, string]; cancel: string; ok: string; skip: string;
  /** 車番候補（D 草稿 TgFsvkK2GsAzGiNu3hQWVG）: candNone は 2 行（\n） */
  candTitle: string; candSub: string; candNone: string; candFix: string; candFailToast: string;
  productTitle: string; removeRow: string; removeAsk: string; removeYes: string;
  sendFailed: string; writeFailed: string; rowWriteFailed: string;
  /** 品名より先に重量を入れた行（品名を選ぶまで端末の中だけ・大王 10-23） */
  pickToSave: string; needProduct: string;
  /** 次に押す重量の格（青枠）だけに出す字（裁定 122 ③・提示字 C） */
  tapHere: string;
  rowUnsaved: string; unsavedRows: string;
  /** 来場を外場で削除（大王 10-12 規則・10-22 草稿 A: 下の帯の左端・10-23 伝票でなければ送信済みでも可。discardSent＝伝票になっていて断られた案内） */
  discard: string; discardNote: string; discardTitle: string; discardBody: string; discardNo: string; discardYes: string; discardSent: string; discardFailed: string;
  undo: string; undoCleared: string; undoRemoved: string; undoWeight: string; undoGross: string; clearItems: string; clearItemsNote: string; grossClear: string; remarkCommon: string; remarkClear: string;
  /** 大きい画面（D 草稿 10-21・大王問答卡）：品目の分類・地方・画面鍵盤・状態の色块・断網の帯 */
  frequent: string;
  /** 品目選び（裁定 162〔仮番〕・D 草稿 DrgZDT 案 B）: 上段の帯の見出し（\n で 2 行）と小字・釦の小字・一覧の札・頭の行。{n} {x} は差し込み */
  usualVehicle: string; usualVehicleSub: string; usualShop: string; usualShopSub: string; usualFailed: string;
  usualTimes: string; usualRank: string; listTimes: string; listCurrent: string; itemsCount: string;
  pickerRow: string; pickerNone: string; backToCats: string; backToDetail: string;
  kpRow: string; kpClear: string; kpDustPct: string; kpDustKg: string; kpNeedGross: string;
  /** 秤の「↓」（2.5 方案 v1・D 草稿 v9）：秤の名前・読めない時の「手で入力」・断られた時の一言 */
  scaleSmall: string; scaleTruck: string; scaleManual: string; scaleNo: string;
  /** 外場の大秤（草稿 C1znM8WAsu8pdJUTd8685A）：読み値の札・揺れの予約・次の皮重・標签・複写 */
  truckValueOnly: string; truckOffline: string; truckOfflineB: string; truckWait: string; truckWaitB0: string; truckTaken: string; truckTakenTo: string; truckTakenB: string; truckNoRow: string; truckNoRowB: string; truckPress: string; truckMovingB: string; truckReserving: string; truckWaitB: string; truckBlock: string; truckBlockB: string; truckFail: string; truckFailB: string; truckReserveEnd: string; truckHere: string; truckDone: string; truckCleared: string;
  scaleMoving: string; scaleWaitStable: string; stWaitTare: string; copyTare: string;
  classOtherTitle: string; classLettersNote: string; backspace: string;
  offlineShort: string; language: string;
  /** 外場删单 D 草稿 v5（大王 10-23 選 B）：札の色・削除の確認の ⚠・行末の ×・差し戻しの帯・黒い通知・履歴の面板 */
  stResend: string; stStale: string; lineResend: string; lineBackShort: string; fix: string;
  riskItems: string; riskSent: string; riskOpened: string; riskStale: string; riskBack: string; discardPlain: string; riskOfficeKept: string; discardOfficeTitle: string; discardOfficeYes: string; fromOfficeToast: string;
  skipConfirm: string; confirmBeforeDelete: string;
  deletedToast: string; slipToast: string; adminDeletedToast: string; officeClosedToast: string;
  /** 内場（PC）が作った行の ✕・「この行を消す」を押した時の通知（2.0 11-12 裁決①・外場では行ごと消さない） */
  officeRowOnPc: string;
  rowAsk: string; rowAskBlank: string; rowAskNo: string;
  /** 外場で PC の便利機能 ①②⑦（大王 11-01・D 草稿 AMLUzjtuwgaHBu9hg1eVwr）：車番の ×・車両詳細の ×・同じ車でもう 1 枚 */
  clearPlateNo: string; plateWas: string; clearPlateDetail: string; clearPlateSheet: string; sameCarAgain: string; sameCarAgainNote: string; nthSheet: string; undoPlateDetail: string; undoPlateNo: string; plateLockedPrinted: string; plateChangedElsewhere: string;
  /** 同時編集（2.0 11-09 ②③）: 3 回続けて内場と重なった／鍵盤を開いている格を内場が変えた／鍵盤を開いている行を内場が消した */
  coeditStopped: string; padOfficeValue: string; padRowGone: string; padNewRow: string; padDiscard: string;
  /** 同じ 5 つの「別の外場端末がした」版（大王 11-10 卡答 A）。見ているのは外場の人なので札の 2 つも「別」を付ける（2.2 11-10 指摘：「外場が変更」は自分が変えたと読める）。文は「別の外場端末が…」 */
  busyField: string; changedField: string; coeditStoppedField: string; padFieldValue: string; padRowGoneField: string;
  histToday: string; hist7: string; histSearch: string; histFilters: [string, string, string, string, string]; histTyped: string; histEmpty: string; histOffice: string;
  /** 7 日間の日付の見出し（{m} {d} {w}＝月・日・曜日）と曜日（日曜はじまり・審計 07 #5） */
  histDate: string; histWeekdays: [string, string, string, string, string, string, string];
  /** 秤の小札の「複写」（⚖ は全言語同じ・審計 07 #7） */
  srcCopy: string;
  /** 手套版（裁定 259〔仮番〕・D 稿 KhBhxsTwDTxJV5ApcJZmxm・大王 11-10 Q1〜Q4）: 明細 3 行・「▸ 引く」・▲▼・下の帯・品名 12 格 */
  gloveDedHas: string; gloveInner: string; gloveWeightPh: string; gloveRows: string; gloveUp: string; gloveDown: string; gloveNext: string; gloveNewCar: string;
  /** v2 上の帯（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）：車番の無い車卡／溢れた車の「ほか」卡 */
  carNotYet: string; moreCars: string; moreFromOffice: string;
  usualThisCar: string; usualAll: string; usualBackHome: string; usualFailedGlove: string;
};

export const FIELD_COPY: Record<FieldLang, FieldCopy> = {
  ja: {
    busy: '内場が入力中', changed: '内場が変更', history: '履歴',
    printedToast: '車番 {n} は内場で伝票になりました', printedToast2: 'タブを閉じました。「履歴」で見られます',
    printedChip: '№{no} 印刷済み', printedChipVeh: '車番 {n} 印刷済み',
    forcedPrinted: '車番 {n} は内場で強制印刷されました（{time}）。量り直しは不要です。', forcedUnsent: '⚠ 戻された後に直した {count} か所は伝票に入っていません。必要なら内場へ口頭で伝えてください。', forcedOk: 'わかった',
    returned: '内場から戻ってきました', returned2: '内容を確かめて、直してからもう一度送信',
    historyCols: ['送信', '車番', '車両詳細', '品目', '正味重量の合計', '状態'],
    today: '（今日）', historyReadOnly: '見るだけ（直せません）', close: '閉じる',
    stInput: '入力中', stSent: '送信済み', stBack: '差し戻し', stLock: '採用済み', stNew: '新規', stFromOffice: '内場から',
    stPrinted: '印刷済み', stEnded: '事務所で終了', stSameLoad: '内場で閉じました（No.{no} と同じ荷）', stDiscarded: '削除',
    newVehicle: '新しい車', noPlate: 'ナンバーなし', plateLater: '車番はあとで（先に量る）', plateNotYet: '車番 未入力', sendNeedsPlate: '車番を入れると送れます', enterPlateNo: '車番を入れる', demo: 'デモ（偽データ・保存されません）', lineNew: '車番を入れてください（わからない時は『あとで』）', lineAmend: '車番を入れてください', keyOk: '決定', online: '接続中', offline: 'オフライン',
    vehicleNo: '車番', plate: '車両詳細', customer: 'お客様', tapToChoose: 'タップして選ぶ', pickProduct: '品名を選ぶ',
    items: '品目明細', rowsEntered: '{n} 件入力済', addRow: '＋ 行を追加',
        addGomi: '＋ ゴミ', gomiName: 'ゴミ', gomiOffPaper: '紙に出ない', gomiPad: 'ゴミ・総重量', gomiBlocked: 'ゴミ：皮重が総重量以上です（この行は送りません）', gomiRowBlocked: '皮重が総重量以上・送りません',
    cols: ['', '品名', '総重量', '皮重', 'ダスト', '重量引', '正味重量'], units: ['', '', 'kg', 'kg', '% → kg', 'kg', 'kg'],
    remark: '備考', remarkPlaceholder: '（内場へのメモ・任意）',
    netTotal: '正味重量の合計', itemCount: '品目',
    send: '内場へ送信', resend: 'もう一度送信', checkResult: '結果を確認',
    hintPlate: '車番を入れてください', hintProduct: '品名を選んでください', hintWeight: '重さを入れてください', hintReady: 'できました。\n送信してください', lineSent: '✓ 内場へ送信しました（内場で確認中）。まだ直せます',
    lineBack: '内場から戻りました。直してもう一度送信してください', lineLock: '内場で伝票を印刷済みです。直すときは事務所にお問い合わせください',
    lineOffline: '通信が切れています。この車は内場で伝票を作ります（口頭で伝えてください）',
    plateTitle: '車両詳細を選ぶ', plateSteps: ['地名', '分類番号', 'かな'], cancel: 'キャンセル', ok: '決定', skip: 'あとで（明細へ）',
    candTitle: '車番 {n} の車両詳細', candSub: '前に来た車です。押すと車両詳細に入ります', candNone: '該当なし\n自分で入力', candFix: '車番を直す', candFailToast: '候補を読めませんでした（手で入れてください）',
    productTitle: '品目を選ぶ', removeRow: 'この行を消す', removeAsk: 'この行を消しますか？', removeYes: '消す',
    sendFailed: '送信できませんでした。もう一度押してください', writeFailed: '保存できませんでした。もう一度入れてください', rowWriteFailed: '保存できませんでした。「送信」で保存し直します',
    rowUnsaved: '未保存（送信で保存し直します）', unsavedRows: '保存できていない行（赤）があります。通信を確かめて、もう一度「送信」を押してください',
    pickToSave: '品名を選ぶと保存', tapHere: 'ここをタップ', needProduct: '品名が選ばれていない行があります。品名を選んでから送信してください',
    discard: 'この来場を削除', discardNote: '確認の画面が出ます', discardTitle: '車番 {n} の来場を削除しますか？', discardBody: '入力した {count} 品目も一覧から消えます。記録と来場番号は残ります。', discardNo: 'やめる', discardYes: '削除する', discardSent: '伝票になっているため削除できません。内場で作廃してください。', discardFailed: '削除できませんでした。もう一度押してください',
    undo: '元に戻す', undoCleared: '明細 {n} 品目をクリアしました（来場は残っています）', undoRemoved: '{n} 行目 {name} を消しました', undoWeight: '{n} 行目 {name} の重量を直しました', undoGross: '{n} 行目 {name} の総重量を消しました', clearItems: '明細をクリア', clearItemsNote: '品目を全部消します・車番と車両詳細は残ります', grossClear: '総重量を消す', remarkCommon: 'よく使う備考（PC の設定と同じ）', remarkClear: '備考を消す',
    frequent: 'よく使う',
    usualVehicle: '🚚 この車の\nいつもの', usualVehicleSub: '最近 5 回', usualShop: 'よく出る\n品目', usualShopSub: '全店・直近', usualFailed: 'いつもの品目を読めません。下の分類から選べます',
    usualTimes: '5 回中 {n} 回', usualRank: '全店 {n} 位', listTimes: '🚚 {n}回', listCurrent: 'いまの行', itemsCount: '{n} 品',
    pickerRow: '{n} 行目　いま {x}', pickerNone: 'まだ', backToCats: '‹ 大分類へ', backToDetail: '明細へ戻る',
    kpRow: '{n} 行目', kpClear: 'クリア', kpDustPct: '率で引く', kpDustKg: '重さで引く', kpNeedGross: '総重量を先に入れてください',
    scaleSmall: '小秤', scaleTruck: '大秤', scaleManual: '手で入力', scaleNo: '入りません',
    truckOffline: '未接続', truckOfflineB: '手で入力できます', truckWait: 'トラック待ち', truckWaitB0: '載ると数が出ます', truckTaken: '✓ 入れました', truckTakenTo: '✓ {w}へ', truckTakenB: '次の読み値を待っています', truckNoRow: '入れる行がありません', truckNoRowB: '「＋ 行を追加」を押す', truckPress: '押すと入る', truckMovingB: '揺れ中・押すと予約', truckReserving: '安定待ち… {s} 秒', truckWaitB: 'もう一度押すと取消', truckBlock: '打っている格を決定', truckBlockB: '「決定」か外を押して取消', truckFail: '入りませんでした', truckFailB: 'もう一度押す', truckReserveEnd: '取消・もう一度押す', truckHere: 'ここへ入る', truckDone: '{w} {v} を入れました', truckCleared: '{w} を消しました', truckValueOnly: '読み値は取り直せず、値だけ戻しました',
    scaleMoving: '揺れ中', scaleWaitStable: '安定待ち…', stWaitTare: '皮重待ち', copyTare: '上の皮重と同じ',
    classOtherTitle: '左にない番号は打つ（3 桁で自動でかなへ）', classLettersNote: '2・3 桁目は英字も使えます', backspace: '⌫ 1 字消す',
    offlineShort: '⚠ 送信できません', language: '言語',
    stResend: '再送待ち', stStale: '20分以上未処理', lineResend: '直しました。もう一度送ってください', lineBackShort: '差し戻し：内容を確かめて直してください', fix: '修正する',
    riskItems: '入力した {n} 品目があります', riskSent: '内場へ送信済みです', riskOpened: '内場で開かれました', riskStale: '送信から {min} 分、内場でまだ処理されていません', riskBack: '内場から差し戻されています', discardPlain: 'この来場を削除しますか？', riskOfficeKept: '伝票は内場に残ります（外場の一覧から外すだけ）', discardOfficeTitle: '車番 {n} を外場から外しますか？', discardOfficeYes: '外場から外す', fromOfficeToast: '内場から {n} が届きました',
    skipConfirm: '次から確認しない（この端末だけ）', confirmBeforeDelete: '削除の前に確認する',
    officeRowOnPc: '内場の行は PC で削除してください',
    deletedToast: '{n} の来場を削除しました', slipToast: '{n} は伝票 No.{no} になりました（履歴で見られます）', adminDeletedToast: '車番 {n} は内場で削除されました', officeClosedToast: '内場で {n} を閉じました',
    rowAsk: '「{name}」の行を消しますか？', rowAskBlank: '{n} 行目を消しますか？', rowAskNo: 'やめる',
    clearPlateNo: '車番を入れ直す', plateWas: '前は {n} でした（キャンセルで {n} に戻ります）', clearPlateDetail: '車両詳細を消す', clearPlateSheet: 'クリア', sameCarAgain: '同じ車でもう 1 枚', sameCarAgainNote: '車番・車両詳細をそのまま、明細は空で', nthSheet: '{n} 枚目', undoPlateDetail: '車両詳細（{plate}）を消しました', undoPlateNo: '車番を {from} から {to} に直しました', plateLockedPrinted: '印刷済みのため変更できません。内場へお伝えください', plateChangedElsewhere: '内場が車番を直しました。今の車番を確かめてから直してください',
    busyField: '別端末が入力中', changedField: '別端末が変更', coeditStoppedField: '別の外場端末と同時に変更されました。もう一度入れてください', padFieldValue: '別の外場端末が {v} に変更', padRowGoneField: '別の外場端末がこの行を削除しました',
    coeditStopped: '内場と同時に変更されました。もう一度入れてください', padOfficeValue: '内場が {v} に変更', padRowGone: '内場がこの行を削除しました', padNewRow: '新しい行に入れる', padDiscard: '捨てる',
    histToday: '今日', hist7: '7日間', histSearch: '🔍 車番で探す', histFilters: ['すべて', '完了（伝票）', '取消', '削除（外場）', '作廃（内場）'], histTyped: '外場で入力中だった内容 ›', histEmpty: '該当する来場はありません', histOffice: '内場 PC',
    histDate: '{m}/{d}（{w}）', histWeekdays: ['日', '月', '火', '水', '木', '金', '土'], srcCopy: '複',
    gloveDedHas: '引 −{x}', gloveInner: '内場の行', gloveWeightPh: '重量', gloveRows: '{a}–{b}／{n}', gloveUp: '上へ', gloveDown: '下へ', gloveNext: '＋ 次の品目', gloveNewCar: '＋ 新しい車', carNotYet: '車番まだ', moreCars: 'ほか {n} 台 ▾', moreFromOffice: 'うち 内場から {n}',
    usualThisCar: 'この車', usualAll: '全部の品目（分類から）', usualBackHome: 'いつもの品目へ', usualFailedGlove: 'いつもの品目を読めません。「全部の品目」から選べます',
  },
  zh: {
    busy: '内场正在改', changed: '内场改了', history: '履历',
    printedToast: '车号 {n} 内场已开成订单', printedToast2: '标签已关掉，可以在「履历」里查看',
    printedChip: '№{no} 已打印', printedChipVeh: '车号 {n} 已打印',
    forcedPrinted: '车号 {n} 已在内场强制印刷（{time}）。不用再重新过磅了。', forcedUnsent: '⚠ 退回后改过的 {count} 处没有进订单。需要的话请口头告诉内场。', forcedOk: '知道了',
    returned: '内场退回来了', returned2: '请核对内容，改好后再发送',
    historyCols: ['发送', '车号', '车牌详细', '品目', '净重合计', '状态'],
    today: '（今天）', historyReadOnly: '只能看（不能改）', close: '关闭',
    stInput: '录入中', stSent: '已发送', stBack: '退回中', stLock: '已采用', stNew: '新单', stFromOffice: '内场转来',
    stPrinted: '已打印', stEnded: '事务所已结束', stSameLoad: '内场已关闭（与 No.{no} 同一批货）', stDiscarded: '已删除',
    newVehicle: '新车', noPlate: '无车牌', plateLater: '车号稍后再填（先过磅）', plateNotYet: '车号 未填', sendNeedsPlate: '填好车号就能发送', enterPlateNo: '填车号', demo: '演示（假数据，不会保存）', lineNew: '请输入车号（不知道时按「稍后再填」）', lineAmend: '请输入车号', keyOk: '确定', online: '已连接', offline: '离线',
    vehicleNo: '车号', plate: '车牌详细', customer: '客户', tapToChoose: '点一下选择', pickProduct: '选择品名',
    items: '品目明细', rowsEntered: '已录 {n} 行', addRow: '＋ 加一行',
        addGomi: '＋ 垃圾', gomiName: '垃圾', gomiOffPaper: '不印在纸上', gomiPad: '垃圾的总重量', gomiBlocked: '垃圾：皮重不小于总重量（这一行不发送）', gomiRowBlocked: '皮重不小于总重量，不发送',
    cols: ['', '品名', '毛重', '皮重', '杂质扣', '重量扣', '净重'], units: ['', '', 'kg', 'kg', '% → kg', 'kg', 'kg'],
    remark: '备注', remarkPlaceholder: '（写给内场的话，可不填）',
    netTotal: '净重合计', itemCount: '品目',
    send: '发送到内场', resend: '再次发送', checkResult: '查看结果',
    hintPlate: '请输入车号', hintProduct: '请选品名', hintWeight: '请输入重量', hintReady: '好了\n请发送', lineSent: '✓ 已发送到内场（内场确认中），还可以修改',
    lineBack: '内场退回了，请改好后再发送', lineLock: '内场已打印订单，要修改请联系事务所',
    lineOffline: '通信断了。这辆车由内场开单（请口头告诉内场）',
    plateTitle: '选择车牌详细', plateSteps: ['地名', '分类番号', '假名'], cancel: '取消', ok: '确定', skip: '以后再填（去明细）',
    candTitle: '车号 {n} 的车牌详细', candSub: '以前来过的车，点一下就填好车牌详细', candNone: '都不是\n自己输入', candFix: '改车号', candFailToast: '没能读取候选（请手动输入）',
    productTitle: '选择品目', removeRow: '删掉这一行', removeAsk: '要删掉这一行吗？', removeYes: '删掉',
    sendFailed: '没发出去，请再按一次', writeFailed: '没存上，请再输一次', rowWriteFailed: '没存上，按「发送」时会重新保存',
    rowUnsaved: '没存上（按发送会重存）', unsavedRows: '有没存上的行（红色）。请确认网络，再按一次「发送」',
    pickToSave: '选好品名才保存', tapHere: '点这里', needProduct: '有的行还没选品名，选好品名再发送',
    discard: '删除这个来场', discardNote: '会先弹出确认画面', discardTitle: '删除车号 {n} 的来场吗？', discardBody: '已录入的 {count} 个品目也会从列表里消失。记录和来场编号会保留。', discardNo: '不删', discardYes: '删除', discardSent: '已经成了订单，不能删除。请在内场作废。', discardFailed: '没删掉，请再按一次',
    undo: '撤销', undoCleared: '已清空明细 {n} 个品目（来场还在）', undoRemoved: '已删除第 {n} 行 {name}', undoWeight: '已修改第 {n} 行 {name} 的重量', undoGross: '已清除第 {n} 行 {name} 的总重量', clearItems: '清空明细', clearItemsNote: '删除全部品目，车号和车牌详细保留', grossClear: '清除总重量', remarkCommon: '常用备注（和 PC 设置相同）', remarkClear: '清除备注',
    frequent: '常用',
    usualVehicle: '🚚 这辆车\n常卖的', usualVehicleSub: '最近 5 次', usualShop: '常见\n品目', usualShopSub: '全店、近期', usualFailed: '读不到常卖品目，可从下面的分类选',
    usualTimes: '5 次中 {n} 次', usualRank: '全店第 {n}', listTimes: '🚚 {n}次', listCurrent: '当前行', itemsCount: '{n} 种',
    pickerRow: '第 {n} 行　现在 {x}', pickerNone: '未选', backToCats: '‹ 回大分类', backToDetail: '回到明细',
    kpRow: '第 {n} 行', kpClear: '清空', kpDustPct: '按比例扣', kpDustKg: '按重量扣', kpNeedGross: '请先输入总重量',
    scaleSmall: '小秤', scaleTruck: '大秤', scaleManual: '手动输入', scaleNo: '没填入',
    truckOffline: '没连上', truckOfflineB: '可以手动输入', truckWait: '等车上秤', truckWaitB0: '上秤后出数', truckTaken: '✓ 已填入', truckTakenTo: '✓ 已填 {w}', truckTakenB: '等下一个读数', truckNoRow: '没有可填的行', truckNoRowB: '请按「＋ 加行」', truckPress: '点一下填入', truckMovingB: '变动中，点了等稳定', truckReserving: '等稳定… {s} 秒', truckWaitB: '再点一下取消', truckBlock: '先确定正在打的格', truckBlockB: '按确定，或点外面取消', truckFail: '没填进去', truckFailB: '请再点一下', truckReserveEnd: '已取消，请再点一下', truckHere: '填到这里', truckDone: '已填 {w} {v}', truckCleared: '已清空 {w}', truckValueOnly: '读数取不回来，只还原了数值',
    scaleMoving: '变动中', scaleWaitStable: '等稳定…', stWaitTare: '等皮重', copyTare: '和上一行皮重相同',
    classOtherTitle: '左边没有的番号直接打（满 3 位自动进假名）', classLettersNote: '第 2、3 位也可以用英文字母', backspace: '⌫ 删一个字',
    offlineShort: '⚠ 发不出去', language: '语言',
    stResend: '待重发', stStale: '20分以上未处理', lineResend: '已修改，请再送一次', lineBackShort: '内场退回：请核对内容后修改', fix: '修改',
    riskItems: '已经输入了 {n} 个品目', riskSent: '已经送到内场了', riskOpened: '内场打开过这单', riskStale: '送信已 {min} 分钟，内场还没处理', riskBack: '这单被内场退回了', discardPlain: '要删除这次来场吗？', riskOfficeKept: '订单留在内场（只是从外场列表里拿掉）', discardOfficeTitle: '把车号 {n} 从外场拿掉吗？', discardOfficeYes: '从外场拿掉', fromOfficeToast: '内场转来了 {n}',
    skipConfirm: '下次不再确认（仅这台平板）', confirmBeforeDelete: '删除前先确认',
    officeRowOnPc: '内场的行请在 PC 上删除',
    deletedToast: '已删除 {n} 的来场', slipToast: '{n} 已经开成订单 No.{no}（可在履历里查）', adminDeletedToast: '车号 {n} 已被内场删除', officeClosedToast: '内场已关闭 {n}',
    rowAsk: '要删掉「{name}」这一行吗？', rowAskBlank: '要删掉第 {n} 行吗？', rowAskNo: '不删',
    clearPlateNo: '重新输入车号', plateWas: '原来是 {n}（按取消回到 {n}）', clearPlateDetail: '清空车牌详情', clearPlateSheet: '清空', sameCarAgain: '同一辆车再开 1 张', sameCarAgainNote: '车号、车牌详情照搬，明细是空的', nthSheet: '第 {n} 张', undoPlateDetail: '已清空车牌详情（{plate}）', undoPlateNo: '车号已从 {from} 改为 {to}', plateLockedPrinted: '已经印刷，不能修改。请告诉内场', plateChangedElsewhere: '内场改过车号了。请先看一下现在的车号再改',
    busyField: '另一台正在改', changedField: '另一台改了', coeditStoppedField: '和另一台外场平板同时改了。请再输入一次', padFieldValue: '另一台外场平板改成了 {v}', padRowGoneField: '另一台外场平板删除了这一行',
    coeditStopped: '和内场同时改了。请再输入一次', padOfficeValue: '内场改成了 {v}', padRowGone: '内场删除了这一行', padNewRow: '放进新的一行', padDiscard: '不要了',
    histToday: '今天', hist7: '最近 7 天', histSearch: '🔍 按车号查', histFilters: ['全部', '完成（订单）', '取消', '删除（外场）', '作废（内场）'], histTyped: '外场当时正在输入的内容 ›', histEmpty: '没有符合的来场', histOffice: '内场 PC',
    histDate: '{m}/{d}（周{w}）', histWeekdays: ['日', '一', '二', '三', '四', '五', '六'], srcCopy: '复',
    gloveDedHas: '扣 −{x}', gloveInner: '内场的行', gloveWeightPh: '重量', gloveRows: '{a}–{b}／{n}', gloveUp: '向上', gloveDown: '向下', gloveNext: '＋ 下一个品目', gloveNewCar: '＋ 新车', carNotYet: '还没车号', moreCars: '另外 {n} 辆 ▾', moreFromOffice: '其中内场转来 {n}',
    usualThisCar: '本车', usualAll: '全部品目（按分类）', usualBackHome: '回到常用品目', usualFailedGlove: '读不到常用品目。请从「全部品目」里选',
  },
  en: {
    busy: 'Office is editing', changed: 'Changed by office', history: 'History',
    printedToast: 'Vehicle {n} is now a slip at the office', printedToast2: 'Tab closed. You can see it in “History”',
    printedChip: '№{no} printed', printedChipVeh: 'Vehicle {n} printed',
    forcedPrinted: 'Vehicle {n} was force-printed at the office ({time}). No need to re-weigh.', forcedUnsent: '⚠ The {count} change(s) made after it was returned are not on the slip. Tell the office in person if needed.', forcedOk: 'Got it',
    returned: 'Returned by the office', returned2: 'Check the entries, fix them, and send again',
    historyCols: ['Sent', 'Vehicle', 'Plate', 'Items', 'Net total', 'Status'],
    today: ' (today)', historyReadOnly: 'View only (cannot edit)', close: 'Close',
    stInput: 'Entering', stSent: 'Sent', stBack: 'Returned', stLock: 'Accepted', stNew: 'New', stFromOffice: 'From office',
    stPrinted: 'Printed', stEnded: 'Closed by office', stSameLoad: 'Closed by office (same load as No.{no})', stDiscarded: 'Deleted',
    newVehicle: 'New vehicle', noPlate: 'No plate', plateLater: 'Plate No. later (weigh first)', plateNotYet: 'No. not entered', sendNeedsPlate: 'Enter the vehicle No. to send', enterPlateNo: 'Enter No.', demo: 'Demo (sample data, not saved)', lineNew: 'Enter the vehicle No. (not sure? tap "Later")', lineAmend: 'Enter the vehicle No.', keyOk: 'OK', online: 'Online', offline: 'Offline',
    vehicleNo: 'Vehicle No.', plate: 'Plate details', customer: 'Customer', tapToChoose: 'Tap to choose', pickProduct: 'Choose item',
    items: 'Items', rowsEntered: '{n} rows entered', addRow: '＋ Add row',
        addGomi: '+ Waste', gomiName: 'Waste', gomiOffPaper: 'Not on paper', gomiPad: 'Waste · Gross', gomiBlocked: 'Waste: tare is not less than gross (this row is not sent)', gomiRowBlocked: 'Tare ≥ gross · not sent',
    cols: ['', 'Item', 'Gross', 'Tare', 'Dust', 'Deduct', 'Net'], units: ['', '', 'kg', 'kg', '% → kg', 'kg', 'kg'],
    remark: 'Note', remarkPlaceholder: '(message to the office, optional)',
    netTotal: 'Net weight total', itemCount: 'Items',
    send: 'Send to office', resend: 'Send again', checkResult: 'Check result',
    hintPlate: 'Enter the vehicle No.', hintProduct: 'Choose the item', hintWeight: 'Enter the weight', hintReady: 'Done.\nPlease send', lineSent: '✓ Sent to the office (being checked). You can still edit',
    lineBack: 'The office returned this. Please fix and send again', lineLock: 'The office has printed the slip. To change it, please ask the office',
    lineOffline: 'Connection lost. The office will make this slip (tell them in person)',
    plateTitle: 'Choose plate details', plateSteps: ['Area', 'Class No.', 'Kana'], cancel: 'Cancel', ok: 'OK', skip: 'Later (go to items)',
    candTitle: 'Plate details for No. {n}', candSub: 'Vehicles seen before — tap one to fill in', candNone: 'None of these\nEnter myself', candFix: 'Fix number', candFailToast: "Couldn't load past plates (enter by hand)",
    productTitle: 'Choose an item', removeRow: 'Delete this row', removeAsk: 'Delete this row?', removeYes: 'Delete',
    sendFailed: 'Could not send. Please tap again', writeFailed: 'Could not save. Please enter it again', rowWriteFailed: 'Could not save. It will be saved again when you tap Send',
    rowUnsaved: 'Not saved (Send saves it again)', unsavedRows: 'Some rows (red) are not saved. Check the connection and tap Send again',
    pickToSave: 'Saved once an item is chosen', tapHere: 'Tap here', needProduct: 'Some rows have no item yet. Choose the item, then send',
    discard: 'Delete this visit', discardNote: 'A confirmation screen will appear', discardTitle: 'Delete the visit for vehicle {n}?', discardBody: 'The {count} item(s) entered will also leave the list. The record and visit number are kept.', discardNo: 'Cancel', discardYes: 'Delete', discardSent: 'This visit is already a slip, so it cannot be deleted. Cancel the slip in the office.', discardFailed: 'Could not delete. Please tap again',
    undo: 'Undo', undoCleared: 'Cleared {n} item(s) (the visit is kept)', undoRemoved: 'Removed row {n} {name}', undoWeight: 'Changed the weight of row {n} {name}', undoGross: 'Cleared the gross of row {n} {name}', clearItems: 'Clear items', clearItemsNote: 'Removes every item. Vehicle number and plate stay', grossClear: 'Clear gross', remarkCommon: 'Common notes (same as the PC)', remarkClear: 'Clear note',
    frequent: 'Frequent',
    usualVehicle: '🚚 This truck\nusually', usualVehicleSub: 'Last 5 visits', usualShop: 'Popular\nitems', usualShopSub: 'Whole yard', usualFailed: 'Could not load usual items. Pick from the categories below',
    usualTimes: '{n} of 5 visits', usualRank: 'Yard #{n}', listTimes: '🚚 {n}×', listCurrent: 'This row', itemsCount: '{n} items',
    pickerRow: 'Row {n}　now {x}', pickerNone: 'none', backToCats: '‹ Categories', backToDetail: 'Back to details',
    kpRow: 'Row {n}', kpClear: 'Clear', kpDustPct: 'By rate', kpDustKg: 'By weight', kpNeedGross: 'Enter the gross weight first',
    scaleSmall: 'Small', scaleTruck: 'Truck', scaleManual: 'Type it', scaleNo: 'Not entered',
    truckOffline: 'Offline', truckOfflineB: 'You can type it', truckWait: 'Waiting for truck', truckWaitB0: 'Shows when loaded', truckTaken: '✓ Entered', truckTakenTo: '✓ {w}', truckTakenB: 'Waiting for next', truckNoRow: 'No row to fill', truckNoRowB: 'Tap “+ Add row”', truckPress: 'Tap to enter', truckMovingB: 'Moving · tap to hold', truckReserving: 'Waiting… {s}s', truckWaitB: 'Tap again to cancel', truckBlock: 'Finish open cell', truckBlockB: 'OK, or tap outside', truckFail: 'Not entered', truckFailB: 'Tap again', truckReserveEnd: 'Cancelled · tap again', truckHere: 'Goes here', truckDone: 'Entered {w} {v}', truckCleared: 'Cleared {w}', truckValueOnly: 'Reading is gone. Only the value was restored',
    scaleMoving: 'Moving', scaleWaitStable: 'Waiting…', stWaitTare: 'Waiting tare', copyTare: 'Same as tare above',
    classOtherTitle: 'Not on the left? Type it (3 chars → Kana)', classLettersNote: 'Letters are allowed in the 2nd and 3rd place', backspace: '⌫ Delete one',
    offlineShort: '⚠ Cannot send', language: 'Language',
    stResend: 'Resend', stStale: '20+ min idle', lineResend: 'Edited. Please send again', lineBackShort: 'Returned: check the entries and fix them', fix: 'Edit',
    riskItems: '{n} item(s) entered', riskSent: 'Already sent to the office', riskOpened: 'Opened in the office', riskStale: 'Sent {min} min ago, not handled in the office yet', riskBack: 'Returned by the office', discardPlain: 'Delete this visit?', riskOfficeKept: 'The slip stays in the office (only removed from this list)', discardOfficeTitle: 'Remove vehicle {n} from the yard?', discardOfficeYes: 'Remove from yard', fromOfficeToast: '{n} came from the office',
    skipConfirm: "Don't ask again (this device)", confirmBeforeDelete: 'Confirm before deleting',
    officeRowOnPc: 'Office rows must be deleted on the PC',
    deletedToast: 'Visit {n} deleted', slipToast: '{n} became slip No.{no} (see History)', adminDeletedToast: 'Vehicle {n} was deleted in the office', officeClosedToast: 'The office closed {n}',
    rowAsk: 'Delete the “{name}” row?', rowAskBlank: 'Delete row {n}?', rowAskNo: 'Cancel',
    clearPlateNo: 'Re-enter vehicle No.', plateWas: 'Was {n} (Cancel returns to {n})', clearPlateDetail: 'Clear plate details', clearPlateSheet: 'Clear', sameCarAgain: 'One more for the same vehicle', sameCarAgainNote: 'Same No. and plate details, empty items', nthSheet: 'Sheet {n}', undoPlateDetail: 'Cleared plate details ({plate})', undoPlateNo: 'Vehicle No. changed from {from} to {to}', plateLockedPrinted: 'Already printed, so it cannot be changed. Please tell the office', plateChangedElsewhere: 'The office changed the vehicle No. Check the current one before changing it',
    busyField: 'Other tablet editing', changedField: 'Changed by other tablet', coeditStoppedField: 'Another yard tablet changed it at the same time. Please enter it again', padFieldValue: 'Another yard tablet changed it to {v}', padRowGoneField: 'Another yard tablet deleted this row',
    coeditStopped: 'The office changed it at the same time. Please enter it again', padOfficeValue: 'Office changed it to {v}', padRowGone: 'The office deleted this row', padNewRow: 'Put in a new row', padDiscard: 'Discard',
    histToday: 'Today', hist7: '7 days', histSearch: '🔍 Search vehicle no.', histFilters: ['All', 'Done (slip)', 'Cancelled', 'Deleted (field)', 'Voided (office)'], histTyped: 'What the field was entering ›', histEmpty: 'No matching visits', histOffice: 'Office PC',
    histDate: '{m}/{d} ({w})', histWeekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], srcCopy: 'Copy',
    gloveDedHas: 'Ded. −{x}', gloveInner: 'Office row', gloveWeightPh: 'Weight', gloveRows: '{a}–{b} / {n}', gloveUp: 'Up', gloveDown: 'Down', gloveNext: '＋ Next item', gloveNewCar: '＋ New vehicle', carNotYet: 'No No. yet', moreCars: '{n} more ▾', moreFromOffice: '{n} from office',
    usualThisCar: 'This vehicle', usualAll: 'All items (by category)', usualBackHome: 'Back to usual items', usualFailedGlove: 'Could not load the usual items. Choose from “All items”',
  },
  vi: {
    busy: 'Văn phòng đang sửa', changed: 'Văn phòng vừa sửa', history: 'Lịch sử',
    printedToast: 'Xe {n} đã được văn phòng lập phiếu', printedToast2: 'Đã đóng tab. Xem lại trong “Lịch sử”',
    printedChip: '№{no} đã in', printedChipVeh: 'Xe {n} đã in',
    forcedPrinted: 'Xe {n} đã được văn phòng in bắt buộc ({time}). Không cần cân lại.', forcedUnsent: '⚠ {count} chỗ đã sửa sau khi bị trả lại không có trong phiếu. Nếu cần, hãy báo trực tiếp cho văn phòng.', forcedOk: 'Đã hiểu',
    returned: 'Văn phòng đã trả lại', returned2: 'Kiểm tra, sửa rồi gửi lại',
    historyCols: ['Gửi', 'Số xe', 'Biển số', 'Mặt hàng', 'Tổng KL tịnh', 'Trạng thái'],
    today: ' (hôm nay)', historyReadOnly: 'Chỉ xem (không sửa được)', close: 'Đóng',
    stInput: 'Đang nhập', stSent: 'Đã gửi', stBack: 'Bị trả lại', stLock: 'Đã duyệt', stNew: 'Mới', stFromOffice: 'Từ văn phòng',
    stPrinted: 'Đã in', stEnded: 'VP đã đóng', stSameLoad: 'VP đã đóng (cùng hàng với No.{no})', stDiscarded: 'Đã xóa',
    newVehicle: 'Xe mới', noPlate: 'Không biển số', plateLater: 'Nhập số xe sau (cân trước)', plateNotYet: 'Chưa nhập số xe', sendNeedsPlate: 'Nhập số xe là gửi được', enterPlateNo: 'Nhập số xe', demo: 'Bản demo (dữ liệu mẫu, không lưu)', lineNew: 'Hãy nhập số xe (không biết thì bấm « Nhập số xe sau »)', lineAmend: 'Hãy nhập số xe', keyOk: 'Xác nhận', online: 'Đã kết nối', offline: 'Mất kết nối',
    vehicleNo: 'Số xe', plate: 'Biển số chi tiết', customer: 'Khách hàng', tapToChoose: 'Chạm để chọn', pickProduct: 'Chọn tên hàng',
    items: 'Danh sách hàng', rowsEntered: 'Đã nhập {n} dòng', addRow: '＋ Thêm dòng',
        addGomi: '+ Rác', gomiName: 'Rác', gomiOffPaper: 'Không in ra giấy', gomiPad: 'Rác · Tổng TL', gomiBlocked: 'Rác: bì không nhỏ hơn tổng TL (dòng này không gửi)', gomiRowBlocked: 'Bì ≥ tổng TL · không gửi',
    cols: ['', 'Tên hàng', 'Tổng KL', 'Bì', 'Trừ bụi', 'Trừ KL', 'KL tịnh'], units: ['', '', 'kg', 'kg', '% → kg', 'kg', 'kg'],
    remark: 'Ghi chú', remarkPlaceholder: '(nhắn văn phòng, không bắt buộc)',
    netTotal: 'Tổng KL tịnh', itemCount: 'Số mặt hàng',
    send: 'Gửi về văn phòng', resend: 'Gửi lại', checkResult: 'Kiểm tra kết quả',
    hintPlate: 'Hãy nhập số xe', hintProduct: 'Hãy chọn mặt hàng', hintWeight: 'Hãy nhập trọng lượng', hintReady: 'Xong rồi.\nHãy bấm gửi', lineSent: '✓ Đã gửi về văn phòng (đang kiểm tra). Vẫn sửa được',
    lineBack: 'Văn phòng trả lại. Vui lòng sửa rồi gửi lại', lineLock: 'Văn phòng đã in phiếu. Muốn sửa, vui lòng hỏi văn phòng',
    lineOffline: 'Mất kết nối. Văn phòng sẽ lập phiếu cho xe này (hãy báo trực tiếp)',
    plateTitle: 'Chọn biển số chi tiết', plateSteps: ['Địa danh', 'Số phân loại', 'Kana'], cancel: 'Hủy', ok: 'Xác nhận', skip: 'Để sau (vào chi tiết)',
    candTitle: 'Biển số chi tiết của xe số {n}', candSub: 'Xe đã từng đến — chạm để điền', candNone: 'Không có\nTự nhập', candFix: 'Sửa số xe', candFailToast: 'Không tải được gợi ý (hãy nhập tay)',
    productTitle: 'Chọn mặt hàng', removeRow: 'Xóa dòng này', removeAsk: 'Xóa dòng này?', removeYes: 'Xóa',
    sendFailed: 'Chưa gửi được. Vui lòng bấm lại', writeFailed: 'Chưa lưu được. Vui lòng nhập lại', rowWriteFailed: 'Chưa lưu được. Sẽ lưu lại khi bấm Gửi',
    rowUnsaved: 'Chưa lưu (bấm Gửi để lưu lại)', unsavedRows: 'Có dòng (đỏ) chưa lưu. Kiểm tra mạng rồi bấm Gửi lại',
    pickToSave: 'Chọn tên hàng thì mới lưu', tapHere: 'Chạm vào đây', needProduct: 'Có dòng chưa chọn tên hàng. Hãy chọn rồi gửi',
    discard: 'Xóa lượt xe này', discardNote: 'Sẽ hiện màn hình xác nhận', discardTitle: 'Xóa lượt xe số {n}?', discardBody: '{count} mặt hàng đã nhập cũng sẽ biến mất khỏi danh sách. Bản ghi và số lượt xe vẫn được giữ.', discardNo: 'Thôi', discardYes: 'Xóa', discardSent: 'Lượt xe này đã thành phiếu nên không thể xóa. Hãy hủy phiếu ở văn phòng.', discardFailed: 'Chưa xóa được. Vui lòng bấm lại',
    undo: 'Hoàn tác', undoCleared: 'Đã xóa {n} mặt hàng (lượt xe vẫn còn)', undoRemoved: 'Đã xóa dòng {n} {name}', undoWeight: 'Đã sửa trọng lượng dòng {n} {name}', undoGross: 'Đã xóa tổng trọng lượng dòng {n} {name}', clearItems: 'Xóa hết mặt hàng', clearItemsNote: 'Xóa mọi mặt hàng. Số xe và biển số vẫn giữ', grossClear: 'Xóa tổng trọng lượng', remarkCommon: 'Ghi chú hay dùng (giống trên PC)', remarkClear: 'Xóa ghi chú',
    frequent: 'Hay dùng',
    usualVehicle: '🚚 Xe này\nthường bán', usualVehicleSub: '5 lần gần nhất', usualShop: 'Mặt hàng\nphổ biến', usualShopSub: 'Cả bãi', usualFailed: 'Không tải được mặt hàng thường bán. Chọn từ nhóm bên dưới',
    usualTimes: '{n}/5 lần', usualRank: 'Hạng {n}', listTimes: '🚚 {n} lần', listCurrent: 'Dòng này', itemsCount: '{n} loại',
    pickerRow: 'Dòng {n}　hiện {x}', pickerNone: 'chưa', backToCats: '‹ Nhóm lớn', backToDetail: 'Về chi tiết',
    kpRow: 'Dòng {n}', kpClear: 'Xóa hết', kpDustPct: 'Trừ theo %', kpDustKg: 'Trừ theo kg', kpNeedGross: 'Hãy nhập tổng trọng lượng trước',
    scaleSmall: 'Cân nhỏ', scaleTruck: 'Cân xe', scaleManual: 'Tự nhập', scaleNo: 'Chưa nhập',
    truckOffline: 'Mất kết nối', truckOfflineB: 'Có thể tự nhập', truckWait: 'Chờ xe', truckWaitB0: 'Xe lên sẽ hiện số', truckTaken: '✓ Đã nhập', truckTakenTo: '✓ {w}', truckTakenB: 'Chờ số cân mới', truckNoRow: 'Hết dòng trống', truckNoRowB: 'Chạm “+ Thêm dòng”', truckPress: 'Chạm để nhập', truckMovingB: 'Dao động · chạm chờ', truckReserving: 'Chờ ổn định… {s}s', truckWaitB: 'Chạm lần nữa để hủy', truckBlock: 'Xong ô đang nhập', truckBlockB: 'Xong, hoặc chạm ngoài', truckFail: 'Chưa nhập được', truckFailB: 'Chạm lại', truckReserveEnd: 'Đã hủy · chạm lại', truckHere: 'Nhập vào đây', truckDone: 'Đã nhập {w} {v}', truckCleared: 'Đã xóa {w}', truckValueOnly: 'Không lấy lại được số cân, chỉ khôi phục giá trị',
    scaleMoving: 'Đang dao động', scaleWaitStable: 'Chờ ổn định…', stWaitTare: 'Chờ bì', copyTare: 'Giống bì trên',
    classOtherTitle: 'Không có bên trái? Gõ vào (đủ 3 ký tự → Kana)', classLettersNote: 'Vị trí 2 và 3 có thể dùng chữ cái', backspace: '⌫ Xóa 1 ký tự',
    offlineShort: '⚠ Không gửi được', language: 'Ngôn ngữ',
    stResend: 'Chờ gửi lại', stStale: 'Quá 20 phút chưa xử lý', lineResend: 'Đã sửa. Vui lòng gửi lại', lineBackShort: 'Bị trả lại: kiểm tra và sửa nội dung', fix: 'Sửa',
    riskItems: 'Đã nhập {n} mặt hàng', riskSent: 'Đã gửi về văn phòng', riskOpened: 'Văn phòng đã mở lượt này', riskStale: 'Đã gửi {min} phút, văn phòng chưa xử lý', riskBack: 'Văn phòng đã trả lại', discardPlain: 'Xóa lượt xe này?', riskOfficeKept: 'Phiếu vẫn ở văn phòng (chỉ bỏ khỏi danh sách này)', discardOfficeTitle: 'Bỏ xe số {n} khỏi bãi?', discardOfficeYes: 'Bỏ khỏi bãi', fromOfficeToast: 'Văn phòng chuyển xe {n} tới',
    skipConfirm: 'Lần sau không hỏi lại (chỉ máy này)', confirmBeforeDelete: 'Hỏi lại trước khi xóa',
    officeRowOnPc: 'Dòng của văn phòng: hãy xóa trên PC',
    deletedToast: 'Đã xóa lượt xe {n}', slipToast: '{n} đã thành phiếu No.{no} (xem trong Lịch sử)', adminDeletedToast: 'Xe {n} đã bị văn phòng xóa', officeClosedToast: 'Văn phòng đã đóng {n}',
    rowAsk: 'Xóa dòng “{name}”?', rowAskBlank: 'Xóa dòng {n}?', rowAskNo: 'Thôi',
    clearPlateNo: 'Nhập lại số xe', plateWas: 'Trước là {n} (Hủy để trở về {n})', clearPlateDetail: 'Xóa chi tiết biển số', clearPlateSheet: 'Xóa', sameCarAgain: 'Thêm 1 phiếu cùng xe', sameCarAgainNote: 'Giữ số xe và chi tiết biển số, chi tiết hàng để trống', nthSheet: 'Phiếu {n}', undoPlateDetail: 'Đã xóa chi tiết biển số ({plate})', undoPlateNo: 'Đã đổi số xe từ {from} thành {to}', plateLockedPrinted: 'Đã in nên không thể sửa. Hãy báo cho văn phòng', plateChangedElsewhere: 'Văn phòng đã sửa số xe. Hãy xem số xe hiện tại rồi mới sửa',
    busyField: 'Máy khác đang sửa', changedField: 'Máy khác vừa sửa', coeditStoppedField: 'Máy tính bảng khác ở bãi sửa cùng lúc. Hãy nhập lại', padFieldValue: 'Máy tính bảng khác ở bãi đã đổi thành {v}', padRowGoneField: 'Máy tính bảng khác ở bãi đã xóa dòng này',
    coeditStopped: 'Văn phòng sửa cùng lúc. Hãy nhập lại', padOfficeValue: 'Văn phòng đã đổi thành {v}', padRowGone: 'Văn phòng đã xóa dòng này', padNewRow: 'Đưa vào dòng mới', padDiscard: 'Bỏ',
    histToday: 'Hôm nay', hist7: '7 ngày', histSearch: '🔍 Tìm theo số xe', histFilters: ['Tất cả', 'Xong (phiếu)', 'Đã hủy', 'Đã xóa (bãi)', 'Hủy phiếu (VP)'], histTyped: 'Nội dung bãi đang nhập ›', histEmpty: 'Không có lượt xe phù hợp', histOffice: 'Văn phòng',
    histDate: '{w} {d}/{m}', histWeekdays: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'], srcCopy: 'Sao',
    gloveDedHas: 'Trừ −{x}', gloveInner: 'Dòng của văn phòng', gloveWeightPh: 'Trọng lượng', gloveRows: '{a}–{b} / {n}', gloveUp: 'Lên', gloveDown: 'Xuống', gloveNext: '＋ Mặt hàng tiếp theo', gloveNewCar: '＋ Xe mới', carNotYet: 'Chưa có số', moreCars: 'Thêm {n} xe ▾', moreFromOffice: 'Từ văn phòng {n}',
    usualThisCar: 'Xe này', usualAll: 'Tất cả mặt hàng (theo nhóm)', usualBackHome: 'Về mặt hàng thường dùng', usualFailedGlove: 'Không tải được mặt hàng thường dùng. Hãy chọn từ “Tất cả mặt hàng”',
  },
};

export function fieldText(s: string, params: Record<string, string | number> = {}): string {
  return s.replace(/\{(\w+)\}/g, (_, k: string) => (k in params ? String(params[k]) : `{${k}}`));
}
