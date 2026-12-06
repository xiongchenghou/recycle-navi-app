package com.scrapmetalrecycling.util;

import java.time.LocalDate;
import java.util.List;

/**
 * 証件の内容で顧客マスタ（氏名・住所・生年月日）を<b>自動で</b>揃えてよいかの護欄（大王 2026-10-10 裁定
 * handoff/RULING-AUTO-UPDATE-MASTER-FROM-ID-20261010.md・10-12 Q1「是，不再默默改」）。
 *
 * <p>判定は<b>この 1 か所</b>。証件で一意に認めた客（A 路）は {@link #check}、以前のお客様を証件で補う道（B 路）はより厳しい {@link #checkLegacy}。
 * 当たったら主档は変えず、PC の開単頁に「証件に合わせる／今の登録のまま」の一行を出す（押さなければ変えない・保存も印刷も止めない）。</p>
 *
 * <ol>
 *   <li>{@link Reason#NAME_MISMATCH}: 主档の氏名が証件の氏名の<b>前方</b>でない（主档 ⊆ 証件。異体字・空白・全半角は
 *       {@link CounterDocumentMatch#nameKey} で折り畳む）。結婚で姓が変わった等。どちらかの氏名が空なら比べられないので当たらない</li>
 *   <li>{@link Reason#BIRTH_CONFLICT}: 主档にも証件にも生年月日があり、違う（片方が空なら矛盾ではない）</li>
 *   <li>{@link Reason#SAME_PLATE_SURNAME}: 同じ車号・同じ姓の現役の登録（未統合・テストでない・法人でない）で<b>証件の画像を持つもの</b>が 2 件以上 ——
 *       どれを揃えるか機械は決めない。画像の無い登録は候補でない（大王 2026-11-04・裁定 109）。この客は今回渡す前に持っていたときだけ数える</li>
 * </ol>
 * <p>重なるときは ①→②→③ の順で 1 つだけ返す。「車号＋姓」で機械認定した客（PLATE_SURNAME）の既存の護欄（姓→全名は語の境界だけ・
 * 空欄だけ埋める）は呼び出し側にそのまま残す（A 審 P1-1）。</p>
 */
public final class IdAutofillGuard {
    private IdAutofillGuard() {}

    /** 自動では揃えない理由（画面が三言語に訳す。文言を DB に焼かない） */
    public enum Reason { NAME_MISMATCH, BIRTH_CONFLICT, SAME_PLATE_SURNAME }

    /**
     * @param samePlateSurnameActive 同じ車号・同じ姓で証件の画像を持つ現役の登録の数（この客は今回渡す前に持っていたときだけ含む）
     * @return 揃えない理由。揃えてよければ null
     */
    public static Reason check(String masterName, LocalDate masterBirth, String documentName, LocalDate documentBirth,
                               int samePlateSurnameActive) {
        String master = CounterDocumentMatch.nameKey(masterName);
        String document = CounterDocumentMatch.nameKey(documentName);
        if (!master.isEmpty() && !document.isEmpty() && !document.startsWith(master)) return Reason.NAME_MISMATCH;
        if (masterBirth != null && documentBirth != null && !masterBirth.equals(documentBirth)) return Reason.BIRTH_CONFLICT;
        if (samePlateSurnameActive >= 2) return Reason.SAME_PLATE_SURNAME;
        return null;
    }

    /**
     * 操作員が手で選んだ老客（B 路）の判定。証件で一意に認めた客と違い<b>認人を経ていない</b>ので、氏名は語の境界まで一致を求める
     * （09-29・裁定 22「林」と「林田 太郎」を同じ人にしない）。主档名が空なら比べるものが無いので当たらない。ほかは {@link #check} と同じ。
     */
    public static Reason checkLegacy(String masterName, LocalDate masterBirth, String documentName, LocalDate documentBirth,
                                     int samePlateSurnameActive) {
        if (!CounterDocumentMatch.nameKey(masterName).isEmpty() && !CounterDocumentMatch.legacyNameCompatible(masterName, documentName))
            return Reason.NAME_MISMATCH;
        return check(masterName, masterBirth, documentName, documentBirth, samePlateSurnameActive);
    }

    /** 姓のキー: 原文を空白（半角・全角）で切った最初の語、空白が無ければ全名。{@link CounterDocumentMatch#nameKey} で折り畳む */
    public static String surnameKey(String name) {
        if (name == null || name.isBlank()) return "";
        String[] words = name.strip().split("[\\s\\u3000]+");
        return CounterDocumentMatch.nameKey(words[0]);
    }

    /** {@code names} のうち {@code masterName} と同じ姓の数（空の名前は数えない） */
    public static int sameSurnameCount(String masterName, List<String> names) {
        String key = surnameKey(masterName);
        if (key.isEmpty()) return 0;
        int n = 0;
        for (String other : names) if (key.equals(surnameKey(other))) n++;
        return n;
    }
}
