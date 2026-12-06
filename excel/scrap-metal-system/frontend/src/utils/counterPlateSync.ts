/**
 * 車牌の 3 格を PC と iPad の両側から入れる（大王 2026-09-27 09:3x「要方便两边录入」）。
 *
 * <p>正本はサーバの受付（{@code display_json} の 3 鍵＋ {@code plateSync}）。両側とも<b>自分が今変えた格だけ</b>を送り、
 * サーバが受け取った順に上書きする（最後の一回が勝つ）。{@code plateSync.who} が格ごとに最後に書いた側を持つので、
 * 相手側は「自分でない側が最後に書いた格」だけを取り込む —— 自分の送信の戻りで手元を巻き戻さず、
 * 同じ格を両側が同時に直しても行ったり来たりしない。</p>
 *
 * <p>🔴 いま打っている格（iPad の面板が開いている・PC の車牌詳細が開いている）と送信中の格は取り込まない
 * —— 相手の値で黙って上書きしない。打ち終えればこちらの値が最後の一回になる。</p>
 */

export type PlateKey = 'plateRegion' | 'plateClass' | 'plateKana';
export type PlateSide = 'OPERATOR' | 'CUSTOMER';
export type PlateValues = Partial<Record<PlateKey, string>>;

export const PLATE_KEYS: readonly PlateKey[] = ['plateRegion', 'plateClass', 'plateKana'];

export interface CanonicalPlate {
  values: PlateValues;
  who: Partial<Record<PlateKey, PlateSide>>;
  rev: number;
}

const isSide = (v: unknown): v is PlateSide => v === 'OPERATOR' || v === 'CUSTOMER';
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** iPad が受け取った display から正本を読む。窓を一度も使っていなければ null */
export function plateFromDisplaySync(display: Record<string, unknown>): CanonicalPlate | null {
  const sync = display['plateSync'];
  if (sync == null || typeof sync !== 'object' || Array.isArray(sync)) return null;
  const s = sync as Record<string, unknown>;
  const whoRaw = (s['who'] && typeof s['who'] === 'object' ? s['who'] : {}) as Record<string, unknown>;
  const values: PlateValues = {};
  const who: CanonicalPlate['who'] = {};
  for (const key of PLATE_KEYS) {
    const v = text(display[key]);
    if (v !== undefined) values[key] = v;
    if (isSide(whoRaw[key])) who[key] = whoRaw[key];
  }
  return { values, who, rev: typeof s['rev'] === 'number' ? s['rev'] : 0 };
}

/** PC の受付条が読む形（後端 {@code CounterPlate}）から正本を読む */
export function plateFromSessionView(plate: {
  region?: string; plateClass?: string; kana?: string; rev?: number; who?: Record<string, string>;
} | null | undefined): CanonicalPlate | null {
  if (!plate) return null;
  const values: PlateValues = {};
  if (text(plate.region)) values.plateRegion = plate.region;
  if (text(plate.plateClass)) values.plateClass = plate.plateClass;
  if (text(plate.kana)) values.plateKana = plate.kana;
  const who: CanonicalPlate['who'] = {};
  for (const key of PLATE_KEYS) {
    const side = plate.who?.[key];
    if (isSide(side)) who[key] = side;
  }
  return { values, who, rev: plate.rev ?? 0 };
}

/**
 * 相手が最後に書いた格のうち、手元と違い、いま打っていない・送信中でない格。
 * 空にされた格は {@code ''} で返す。
 */
export function plateToAdopt(canon: CanonicalPlate | null, local: PlateValues, me: PlateSide,
  busy: ReadonlySet<PlateKey>): PlateValues {
  if (!canon) return {};
  const out: PlateValues = {};
  for (const key of PLATE_KEYS) {
    const writer = canon.who[key];
    if (!writer || writer === me || busy.has(key)) continue;
    const remote = canon.values[key] ?? '';
    if ((local[key] ?? '') !== remote) out[key] = remote;
  }
  return out;
}

/** 自分が今変えた格だけ（変わっていない格は送らない —— 古い値で相手の直しを上書きしない） */
export function plateToSend(before: PlateValues, after: PlateValues): PlateValues {
  const out: PlateValues = {};
  for (const key of PLATE_KEYS) {
    if ((before[key] ?? '') !== (after[key] ?? '')) out[key] = after[key] ?? '';
  }
  return out;
}

/** 前に見た正本から、相手が書いて値が変わった格（知らせる分）。初めて見た正本では知らせない */
export function plateChangedByOther(before: CanonicalPlate | null, after: CanonicalPlate | null,
  me: PlateSide): PlateKey[] {
  if (!before || !after) return [];
  return PLATE_KEYS.filter((key) => {
    const writer = after.who[key];
    return writer !== undefined && writer !== me && (before.values[key] ?? '') !== (after.values[key] ?? '');
  });
}

/** iPad の手元の枠名（行の見た目・PlatePad が使う名前） */
export type EditedPlate = { region?: string; plateClass?: string; kana?: string };
const SLOT: Record<PlateKey, keyof EditedPlate> = { plateRegion: 'region', plateClass: 'plateClass', plateKana: 'kana' };

/** 行の枠名（{@code counterPlateRowFace} の slot）へ */
export function plateSlotOf(key: PlateKey): keyof EditedPlate {
  return SLOT[key];
}

/** 面板が渡した枠だけを線の名前へ（渡さなかった枠は積まない＝送らない） */
export function editedToPlate(next: EditedPlate): PlateValues {
  const out: PlateValues = {};
  for (const key of PLATE_KEYS) {
    const slot = SLOT[key];
    if (Object.prototype.hasOwnProperty.call(next, slot) && next[slot] !== undefined) out[key] = next[slot];
  }
  return out;
}

/** 取り込んだ枠を客の手元から外す。全部外れたら null（＝客は触っていない・PC へ返す枠が無い） */
export function dropEditedPlate(edited: EditedPlate | null, keys: readonly PlateKey[]): EditedPlate | null {
  if (!edited) return null;
  const out: EditedPlate = { ...edited };
  for (const key of keys) delete out[SLOT[key]];
  return Object.keys(out).length === 0 ? null : out;
}

/**
 * 窓をまだ使っていない受付の「いまの値」（書き手なし）。{@link plateChangedByOther} の比べる元に使う ——
 * 最初の 1 回の書き込みが正本を作るので、正本どうしだけを比べると<b>その 1 回目を知らせ損ねる</b>
 * （実ブラウザ 2026-09-27: 係員が PC で入れた最初のナンバーに一言が出なかった）。
 */
export function plateBaseline(values: PlateValues): CanonicalPlate {
  const clean: PlateValues = {};
  for (const key of PLATE_KEYS) {
    const v = values[key];
    if (v !== undefined) clean[key] = v;
  }
  return { values: clean, who: {}, rev: 0 };
}

/**
 * 送信が届かなかった枠を「送っていない」に戻した控え（A の査読 #374）。戻さないと控えは新しい値のまま
 * ＝二度と送られず、次の「明細を送る」（全体の差し替え）が古い正本で iPad の車牌を上書きする。
 * 戻しておけば、次に何かを直したときに {@link plateToSend} がその枠も拾って送り直す。
 */
export function plateSendFailed(recorded: PlateValues, before: PlateValues, failed: readonly PlateKey[]): PlateValues {
  const out: PlateValues = { ...recorded };
  for (const key of failed) out[key] = before[key] ?? '';
  return out;
}
