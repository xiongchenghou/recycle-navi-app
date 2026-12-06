// ========== 記入済み（閲覧モード）の客区の見せ方 ==========
// 見た目だけの純関数（大王 2026-10-10「布局太差了」・D 草稿 v2）。伝票の値は一切変えない。

/**
 * 車号を日本の車牌の書き方にする: 下 4 桁、足りない左は「・」で埋める。上位 2 桁に数字があれば真ん中にハイフン。
 * 11 → 「・・11」、727 → 「・7-27」、1234 → 「12-34」、空 → 「・・・・」。
 */
export function formatPlateNumber(plateNo: string | null | undefined): string {
  const raw = (plateNo ?? '').trim();
  const padded = `・・・・${raw}`.slice(-4);
  return /[0-9]/.test(padded.slice(0, 2)) ? `${padded.slice(0, 2)}-${padded.slice(2)}` : padded;
}

export interface PlateFace {
  /** 上の段「地名 分類番号」。どちらも無ければ null（淡い「未登録」を出す） */
  top: string | null;
  /** 下の段の左「かな」。無ければ null */
  kana: string | null;
  /** 下の段の大きな番号 */
  number: string;
  /** 車牌詳細（地名・分類・かな）が 1 つでも登録されているか */
  registered: boolean;
}

export function plateFace(input: {
  plateNo?: string | null;
  plateRegion?: string | null;
  plateClass?: string | null;
  plateKana?: string | null;
}): PlateFace {
  const region = (input.plateRegion ?? '').trim();
  const cls = (input.plateClass ?? '').trim();
  const kana = (input.plateKana ?? '').trim();
  const top = [region, cls].filter(Boolean).join('\u3000');
  return {
    top: top || null,
    kana: kana || null,
    number: formatPlateNumber(input.plateNo),
    registered: !!(region || cls || kana),
  };
}

/**
 * 丸い印の字（A 版「名片式」・2026-10-11）: 3 字以内（記入済・印刷済・計上済・作廃）は大きく 1 行。
 * それより長い（印刷済・未計上・記入済/月結）は 2 行に割る。区切り（・ /）があればその直後で、無ければ半分で。
 * 1 行のときは字の間の全角空白を残す（作廃は大印章と同じく「作」「廃」の間に全角空白を 1 つ置いた書き方のまま）。
 */
export function sealLines(label: string): string[] {
  const t = label.replace(/[\s\u3000]/g, '');
  if (t.length <= 3) return [label.trim()];
  const sep = t.search(/[・/／]/);
  const at = sep > 0 && sep < t.length - 1 ? sep + 1 : Math.ceil(t.length / 2);
  return [t.slice(0, at), t.slice(at)];
}

/** 丸い印の下段の日付: 取引日（YYYY-MM-DD…）を「2026.10.11」に。読めない・無いときは null（印に日付を出さない） */
export function formatSealDate(date: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((date ?? '').trim());
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null;
}

/**
 * 存档证件条（前回の証明書の写し）を出すか。印刷後（閲覧モード）は受付が済んでいるので出さない ——
 * 出すと「OCR で読み取り直す」が押せてしまう（#671 Q-20261009-05・T 10-20 隔離庫で JW-38855 再現）。
 */
export function showStoredFrontStrip(input: { hasStoredFront: boolean; current: boolean; locked: boolean }): boolean {
  return input.hasStoredFront && input.current && !input.locked;
}

/**
 * 客区の「最終住所」行を出すか（交易住所が登録と違うときだけ）。印刷後は名片の LockedAddress が同じ交易住所を出すので重ねない（#671）。
 */
export function showFinalAddressLine(input: { hasChoice: boolean; differsFromRegistered: boolean; locked: boolean }): boolean {
  return input.hasChoice && input.differsFromRegistered && !input.locked;
}
