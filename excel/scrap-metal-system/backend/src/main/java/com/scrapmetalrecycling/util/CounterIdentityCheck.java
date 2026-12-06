package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * 🔴 OCR 平板の確認頁で、この受付が<b>どこまで</b>本人資料を求めるか（大王 2026-10-11）。
 *
 * <p>受付の {@code display_json} に server だけが書く 2 つの鍵の名前と、読み方を 1 か所に置く。
 * PC・平板の送った JSON に混ざっていても、新規受付・明細送信の両方で捨てて今の値を残す。</p>
 *
 * <ul>
 *   <li>{@link #KEY}（{@code identityCheck}）: {@link #FULL} ＝氏名は証件と同じ全名・電話と住所は必須／
 *       {@link #NAME_SIGN} ＝氏名と署名だけ（PC で明細が判っていて、銅なし・1 万円未満・指定品目なし）。
 *       判定は {@code CounterQuickVisitService.identityCheck(...)} だけ —— 2026-10-14 から常に FULL（大王 10-12「不管多少钱…都要扫描」）。
 *       NAME_SIGN は以前に書かれた受付の読みとしてだけ残る。
 *       <b>鍵が無い・知らない値は {@link #FULL}</b>（明細が未確定なら厳しい側）。</li>
 *   <li>{@link #WAIVER}（{@code contactWaiver}）: 客が本当に電話／住所を持たないとき、<b>係員が PC で</b>押した放行
 *       （{@code phone} / {@code address} ごとに {@code at}・{@code operatorId}・{@code by}）。客は平板では飛ばせない。
 *       {@code name} は OCR が氏名を読み違えたとき係員が証明書の実物と目視で同じと確かめた氏名（{@code name} も持つ）。
 *       <b>押した時の証件の人の物</b> —— 別の証件を読み直したら捨てる（{@code CounterSessionService.attachIntake}）。</li>
 * </ul>
 */
public final class CounterIdentityCheck {
    public static final String KEY = "identityCheck";
    public static final String FULL = "FULL";
    public static final String NAME_SIGN = "NAME_SIGN";
    public static final String WAIVER = "contactWaiver";

    private CounterIdentityCheck() {}

    /** 厳しい側（氏名＝証件の全名・電話と住所は必須）か。鍵が無い・壊れている受付は厳しい側 */
    public static boolean strict(JsonNode display) {
        return display == null || !NAME_SIGN.equals(display.path(KEY).asText());
    }

    /**
     * 🔴 証件を読まずに「氏名と署名だけ」で進む便か（B2・大王 2026-10-10／10-11）。
     *
     * <p>{@link #NAME_SIGN} の買取で、<b>証件の預かりが無い</b>（{@code intake_id} が NULL）とき。平板は読み取りの頁を飛ばし
     * 氏名の頁から署名へ進む。証件を読んでいないので、本人確認の時刻は刻まない・申告の来歴は {@code NAME_SIGN} と名乗る
     * （第④種の申告とも証件の提示とも名乗らない）。客が自分で証件を置いて読ませた便（預かりが在る）は今までどおり。</p>
     */
    public static boolean withoutDocument(Object intakeId, JsonNode display) {
        // 🔴 B2 は 2026-10-12 に大王が取り消した（「没有扫描过的…都要扫描」）。#764 は平板の入口だけ止め、ここが残って
        //    10-14 本番で証件なしの便が確認頁へ飛んだ。旧い受付に NAME_SIGN が残っていても証件なしでは通さない
        return false;
    }
}
