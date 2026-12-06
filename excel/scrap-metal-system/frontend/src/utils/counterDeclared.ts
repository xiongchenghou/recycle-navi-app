import { formatJapanesePhone } from './japanesePhone';

/**
 * 客が iPad で確かめた申告（`submitted_json.declared`）を組む。2026-09-19。
 *
 * <h2>なぜ関数にするか</h2>
 *
 * <p>この形は<b>二度送られる</b> —— 客が「この内容で進む」を押した時点と、
 * 署名し終えた時点。二か所で別々に書くと、片方にだけ足した欄がもう片方から落ち、
 * <b>途中で返った値と最後に返った値が食い違う</b>。しかも画面は両方とも正しく見える
 * （`fix-the-shape-not-the-callsite`）。</p>
 *
 * <h2>🔴 なぜ途中でも送るのか</h2>
 *
 * <p><b>本番で閉じた死鎖を踏んだ</b>（大王 2026-09-19 実機）:</p>
 * <ol>
 *   <li>「明細を送る」は伝票に<b>顧客名</b>が無いと押せない</li>
 *   <li>顧客名は客の申告から来るが、申告は<b>署名の瞬間にしか</b>上がっていなかった</li>
 *   <li>署名には明細の確認が要る</li>
 *   <li>明細は送れない → 1 へ戻る</li>
 * </ol>
 * <p>客はとっくに iPad で名前を確かめているのに、その値が PC へ来る口が
 * <b>流れのいちばん最後にしか無かった</b>。だから「この内容で進む」でも送る。</p>
 *
 * <p>⚠️ <b>送る＝主档へ書く、ではない。</b>途中で返った申告は PC の<b>画面</b>を埋めるだけで、
 * 顧客主档へ書く資格は従来どおり「収下」を通ってから
 * （`CounterSessionService.attachSlip` の {@code collected_at IS NOT NULL} は動かさない）。</p>
 */
export interface CounterDeclaredInput {
  /** 登録番号の号码块での客の答え（屋号 PR-B2）。出していない・選んでいない便は undefined */
  invoiceAnswer?: 'CONFIRMED' | 'DENIED';
  /** 便5: 客が選んだ登録形式（初回のみ・選んでいなければ undefined） */
  registrationKind?: 'INDIVIDUAL' | 'CORPORATE' | 'SOLE_PROPRIETOR' | null;
  /** 客が直した氏名。直していなければ証件から読んだ氏名 */
  name?: string | null;
  /** 客が直したご住所。直していなければ証件から読んだ住所 */
  address?: string | null;
  /**
   * 🔴 客が<b>その欄を自分で直したか</b>。null/undefined を渡さず、真偽で渡すこと。
   *
   * <p>これが要る理由は<b>落とし先が変わる</b>から:</p>
   * <ul>
   *   <li>直していない ＝ 客は<b>証件に書いてある値</b>を「はい」と確かめた
   *       → 証件のほう（{@code customer_id_documents.id_name}）へ落としてよい</li>
   *   <li>直した ＝ それは<b>証件に書いてある値ではない</b>、客自身の申告
   *       → 申告のほうだけ。証件の列へ入れると、<b>証件に無い値が証件の記録になる</b></li>
   * </ul>
   *
   * <p>⚠️ ナンバーは<b>最初からこの区別を持っていた</b>（裁定 71-1・触った枠だけ返す）。
   * 氏名とご住所だけ抜けていた。</p>
   */
  editedByCustomer?: { name?: boolean; address?: boolean };
  /** 生の電話。区切りはここで入れる */
  phone?: string | null;
  /** Explicit customer edits may be empty; untouched blank fields remain absent. */
  phoneEditedByCustomer?: boolean;
  /** 証件のない申告経路でだけ尋ねる年齢。 */
  age?: string | null;
  /**
   * 客が「とばした」時刻（草稿 v3.2 T2a）。<b>欄が空のときだけ</b>送る（後端も同じ条件でしか認めない・A 事前審査 10-10）。
   */
  skipped?: { phone?: string | null; age?: string | null; address?: string | null } | null;
  /** 🔴 客が<b>触った枠だけ</b>（裁定 71-1）。触っていなければ鍵ごと付けない */
  plate?: { region?: string | null; plateClass?: string | null; kana?: string | null } | null;
  /** 法人の便だけ（便5）。個人では丸ごと付かない */
  corporate?: {
    /** Only an explicit edit of the currently PC-assigned company phone is submitted. */
    companyPhone?: string;
    companyPhoneEdited?: boolean;
    contact: { id?: number; name?: string | null; furigana?: string | null;
      birthDate?: string | null; phone?: string | null; phoneEditedByCustomer?: boolean };
  } | null;
}

/** Untouched blanks are absent; explicitly cleared customer phone/plate fields retain an empty string. */
export interface CounterDeclared {
  /** 登録番号の号码块での客の答え。DENIED の受付から保存した伝票は番号を刷らない（後端 CounterInvoiceConfirmService） */
  invoiceAnswer?: 'CONFIRMED' | 'DENIED';
  /**
   * 客が自分で申告した登録形式（便5・裁定 F-2）。初回のお客様だけが答える。
   *
   * <p>⚠️ 主档の `customer_kind` へそのまま入るのではなく、<b>客がこう名乗った</b>という
   * 事実として残す。操作員が PC で見て、会社情報を訊くかどうかを決める材料にする。</p>
   */
  registrationKind?: 'INDIVIDUAL' | 'CORPORATE' | 'SOLE_PROPRIETOR';
  name?: string;
  address?: string;
  phone?: string;
  /**
   * 客が自分で直した欄。<b>付いている鍵＝客が書き換えた</b>、無い鍵＝証件のまま確かめた。
   * ナンバーの 3 鍵と同じ考え方（裁定 71-1）。
   */
  edited?: { name?: true; address?: true };
  age?: string;
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  party?: 'CORPORATE';
  companyPhoneEdited?: true;
  company?: { phone: string };
  contact?: { id?: number; name?: string; furigana?: string; birthDate?: string; phone?: string };
  /** 客が「とばした」欄と時刻。空の欄だけ（{@link CounterDeclaredInput.skipped}） */
  skipped?: { phone?: string; age?: string; address?: string };
}

/** 空白だけ・空文字は「無い」。鍵ごと落とすため undefined を返す。 */
function some(v: string | null | undefined): string | undefined {
  const t = (v ?? '').trim();
  return t === '' ? undefined : t;
}

export function buildCounterDeclared(input: CounterDeclaredInput): CounterDeclared {
  /* 🔴 保存する形は<b>区切り入り</b>（2026-09-17）。後端にも DB にも電話の正規化は
     1 か所も無いので、口径を決めているのは実データの形だけ —— それはハイフン入り。
     画面に出している形とも一致するので、客が見た物がそのまま残る。 */
  const phone = some(formatJapanesePhone(input.phone ?? ''))
    ?? (input.phoneEditedByCustomer && typeof input.phone === 'string' ? '' : undefined);
  const out: CounterDeclared = {
    name: some(input.name),
    address: some(input.address),
    phone,
    age: some(input.age),
    plateRegion: input.plate?.region == null ? undefined : input.plate.region.trim(),
    plateClass: input.plate?.plateClass == null ? undefined : input.plate.plateClass.trim(),
    plateKana: input.plate?.kana == null ? undefined : input.plate.kana.trim(),
  };
  /* 空の鍵は作らない —— 「客は何も直していない」と「この便は区別を持っていない」を
     読み手が取り違えないように、直した欄が在るときだけ載せる */
  // 便5: 客が名乗った登録形式。選んでいない便では鍵ごと作らない
  //      （「個人と答えた」と「訊いていない」を読み手が取り違えないため）
  if (input.registrationKind) out.registrationKind = input.registrationKind;
  if (input.invoiceAnswer) out.invoiceAnswer = input.invoiceAnswer;
  const edited: { name?: true; address?: true } = {};
  if (input.editedByCustomer?.name) edited.name = true;
  if (input.editedByCustomer?.address) edited.address = true;
  if (edited.name || edited.address) out.edited = edited;
  const skipped: { phone?: string; age?: string; address?: string } = {};
  if (some(input.skipped?.phone) && !out.phone) skipped.phone = some(input.skipped?.phone);
  if (some(input.skipped?.age) && !out.age) skipped.age = some(input.skipped?.age);
  if (some(input.skipped?.address) && !out.address) skipped.address = some(input.skipped?.address);
  if (skipped.phone || skipped.age || skipped.address) out.skipped = skipped;
  if (input.corporate) {
    out.party = 'CORPORATE';
    if (input.corporate.companyPhoneEdited) {
      out.companyPhoneEdited = true;
      out.company = { phone: formatJapanesePhone(input.corporate.companyPhone ?? '') };
    }
    /* ⚠️ 担当者の id は<b>PC から来た物をそのまま返す</b>（客は選べない）。
       これが有れば更新、無ければ「はじめての方」＝新しい担当者を作る合図。 */
    out.contact = {
      id: input.corporate.contact.id,
      name: some(input.corporate.contact.name),
      furigana: some(input.corporate.contact.furigana),
      birthDate: some(input.corporate.contact.birthDate),
      phone: some(formatJapanesePhone(input.corporate.contact.phone ?? ''))
        ?? (input.corporate.contact.phoneEditedByCustomer && typeof input.corporate.contact.phone === 'string' ? '' : undefined),
    };
  }
  return out;
}

/**
 * 客が確かめた氏名を、伝票の顧客名の欄へ入れてよいか。
 *
 * <p>🔴 <b>操作員が打った名前を上書きしない。</b>客の申告より、いま目の前で
 * 操作員が決めた相手のほうが新しい（客が「この車ではない」と言って操作員が
 * 打ち替えた、という経路が実在する）。</p>
 *
 * @returns 入れるべき名前。入れないなら null
 */
export function planCounterNameFill(
  declaredName: string | null | undefined,
  currentName: string | null | undefined
): string | null {
  const declared = some(declaredName);
  if (!declared) return null;
  if (some(currentName)) return null;   // 操作員が既に決めている
  return declared;
}

/**
 * `submitted_json` から<b>客が確かめた氏名</b>だけを取り出す。
 *
 * <p>⚠️ 法人の便では会社側の名前を返さない —— 伝票の顧客名に会社名を勝手に入れると、
 * 個人と法人の区別が画面から消える。法人は `counterCorporateReturn.ts` が別に扱う。</p>
 */
export function parseCounterDeclaredName(submittedJson?: string | null): string | null {
  if (!submittedJson || !submittedJson.trim()) return null;
  let raw: unknown;
  try { raw = JSON.parse(submittedJson); } catch { return null; }
  if (typeof raw !== 'object' || raw === null) return null;
  const declared = (raw as { declared?: unknown }).declared;
  if (typeof declared !== 'object' || declared === null) return null;
  const d = declared as { name?: unknown; party?: unknown };
  if (d.party === 'CORPORATE') return null;
  return typeof d.name === 'string' && d.name.trim() !== '' ? d.name.trim() : null;
}

/**
 * 確認頁の「お名前」に<b>出す値</b>と、確定で<b>送る値</b>を 1 つにする（客が直した名 → 証件の名 → PC で打った名）。
 *
 * <p>🔴 2026-10-17 本番: 証件を読まない便で、画面は PC の名（`display.name`）を出していたのに、送る申告には
 * 入れていなかった。サーバは空の氏名で「必要な項目を入力してください」を返し、「再試行」も同じ物を送るので抜けられない。
 * 大王裁定（同日問答卡）: 証件が無いとき PC の名は「記入済み」として送る。</p>
 */
export function counterShownName(editedName: string | null | undefined, idName: string | null | undefined,
  pcName: string | null | undefined): string {
  return editedName ?? idName ?? pcName ?? '';
}
