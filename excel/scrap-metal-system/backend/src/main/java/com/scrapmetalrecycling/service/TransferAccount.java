package com.scrapmetalrecycling.service;

import java.util.ArrayList;
import java.util.List;

/**
 * 振込先（銀行・支店・種別・口座番号・名義）の規則（BOARD #42・V127・大王 2026-09-27 問答卡）。
 *
 * <p>金属盗対策法 施行規則 10 条: 取引記録には支払の方法を記し、振込なら金融機関名・口座番号・名義も記す。
 * 口座番号は<b>全桁</b>（大王「账号全部印」）。台帳・本人確認書・CSV はここで作った 1 文だけを刷る。</p>
 */
public final class TransferAccount {

    private TransferAccount() {}

    public static final List<String> ACCOUNT_TYPES = List.of("普通", "当座", "貯蓄");

    /** 前後の空白を取り、空なら null */
    public static String clean(String s) {
        if (s == null) return null;
        String t = s.strip();
        return t.isEmpty() ? null : t;
    }

    /**
     * 振込の支払を登録する前の確かめ（画面・API の入口）。<b>5 つとも必須</b>（草稿で大王に見せた形）。
     *
     * @return 足りない・形が違う欄の説明（無ければ空）
     */
    public static List<String> problems(String bank, String branch, String type, String number, String holder) {
        List<String> p = new ArrayList<>();
        if (clean(bank) == null) p.add("銀行名");
        if (clean(branch) == null) p.add("支店名");
        if (clean(type) == null || !ACCOUNT_TYPES.contains(clean(type))) p.add("種別（普通・当座・貯蓄）");
        String n = clean(number);
        if (n == null || !n.matches("[0-9]{1,8}")) p.add("口座番号（数字 8 桁まで）");
        if (clean(holder) == null) p.add("口座名義");
        return p;
    }

    /**
     * 台帳に刷る 1 文「架空銀行 厚木支店 普通 1234567 ゾクキ タロウ」。空の欄は飛ばす
     * （V127 以前の支払は銀行名しか無いので「架空銀行」だけになる）。全部空なら null。
     */
    public static String format(String bank, String branch, String type, String number, String holder) {
        List<String> parts = new ArrayList<>();
        for (String s : new String[]{bank, branch, type, number, holder}) {
            String c = clean(s);
            if (c != null) parts.add(c);
        }
        return parts.isEmpty() ? null : String.join(" ", parts);
    }
}
