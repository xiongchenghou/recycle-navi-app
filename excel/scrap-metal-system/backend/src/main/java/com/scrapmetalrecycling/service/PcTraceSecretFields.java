package com.scrapmetalrecycling.service;

import java.util.List;
import java.util.Locale;

/**
 * 開単軌跡に<b>1 字も入れない欄</b>の判定（パスワード・PIN・ワンタイムコード）。
 *
 * <p>前端の記録器が一次の護り（{@code type=password} と {@code autocomplete} の値で外す）で、ここは二次 ——
 * 前端が壊れた・古い版が残っていた日でも、秘密の欄の件は受け口で捨てる。</p>
 *
 * <p>🔴 {@code pin} は<b>語として</b>だけ当てる。部分一致にすると shipping・mapping・typing・pinyin・spinner の
 * ような普通の欄まで落ちて、軌跡が穴だらけになる。語の切り方は camelCase の境目と、英数字以外すべて。
 * 例: {@code pin}・{@code pinCode}・{@code operator_pin}・{@code input[name=pin]} は秘密、
 * {@code shipping}・{@code pinyin}・{@code spinner} は秘密でない。</p>
 *
 * <p>⚠️ 語の一覧は<b>この 2 つの定数が唯一の出どころ</b>。前端の写し（{@code pcTraceSecret.ts}）は
 * このファイルを読む突き合わせ試験で守る。</p>
 */
public final class PcTraceSecretFields {

    /** 欄名・target に<b>含まれていれば</b>秘密（小文字化して部分一致） */
    public static final List<String> SUBSTRING_WORDS = List.of("password", "passcode", "one-time-code");
    /** 欄名・target を語に割ったとき、語が<b>等しければ</b>秘密 */
    public static final List<String> TOKEN_WORDS = List.of("pin");

    /** camelCase の境目（a|B・1|B・ABc の A|Bc）と、英数字以外の連なり */
    private static final String SPLIT = "(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|[^A-Za-z0-9]+";

    private PcTraceSecretFields() { }

    public static boolean isSecret(String field, String target) {
        return isSecretName(field) || isSecretName(target);
    }

    private static boolean isSecretName(String name) {
        if (name == null || name.isEmpty()) return false;
        String lower = name.toLowerCase(Locale.ROOT);
        for (String w : SUBSTRING_WORDS) {
            if (lower.contains(w)) return true;
        }
        for (String token : name.split(SPLIT)) {
            if (token.isEmpty()) continue;
            String t = token.toLowerCase(Locale.ROOT);
            if (TOKEN_WORDS.contains(t)) return true;
        }
        return false;
    }
}
