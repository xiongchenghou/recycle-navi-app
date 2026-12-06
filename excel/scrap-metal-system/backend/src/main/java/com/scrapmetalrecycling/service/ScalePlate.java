package com.scrapmetalrecycling.service;

/**
 * 大秤の 1 読数（STABLE）の時刻に、秤の上にいた車のナンバー（大王 2026-11-24 問答卡・草稿 78dawSjLxcew6WnnajdEfM）。
 * 判定は車牌の窓の scaleAt が唯一の口径で、ここはその答えを写す器だけ。顧客は持たない（裁定 254）。
 */
public record ScalePlate(State state, String plateNo, String region, String classNo, String kana,
                         boolean full, Integer cameras, String vehicleType, Long yardEventId) {

    /**
     * SOLID＝2 台一致、または 1 台で 2 枚とも同じ（11-27）・四要素揃い ／ WEAK＝読めたが弱い ／ UNPLATED＝読み終えたが板が無い（叉車・台車）／
     * UNREAD＝まだ読んでいない・読取の開関が閉じている（後でもう一度聞く・杂项に数えない）／
     * AMBIGUOUS＝2 台の読みが違う ／ NONE＝秤の前後に進場が無い
     */
    public enum State { SOLID, WEAK, UNPLATED, UNREAD, AMBIGUOUS, NONE }

    public static ScalePlate unread() {
        return new ScalePlate(State.UNREAD, null, null, null, null, false, null, null, null);
    }

    /** UNREAD のときだけ、後でもう一度聞く */
    public boolean pending() {
        return state == State.UNREAD;
    }
}
