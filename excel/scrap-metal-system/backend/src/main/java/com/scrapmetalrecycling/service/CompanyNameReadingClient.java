package com.scrapmetalrecycling.service;

import java.util.List;

/**
 * 社名の「別の書き方」を AI に聞く（BOARD #55/#61 草稿 ① の 5「AI 読法」・大王承認済み）。
 *
 * <p>規則（全角化・会社の種類を外す・字形・英語表記）で翻れない揺れ ——
 * {@code Cools ⇄ クールズ} のような英字とカナの読み替え —— だけを埋める。</p>
 *
 * <p>大王の条件（草稿の問 1）: <b>前の段が全部 0 件のときだけ</b>・<b>1 回の照会につき最多 1 回</b>・
 * <b>社名だけを送る</b>（公開情報。個人の氏名・住所・番号は送らない）。呼ぶ側
 * {@link CompanyCandidateService} が「会社らしい名前か」を先に確かめる。</p>
 */
public interface CompanyNameReadingClient {

    /** 1 回で返す読みの上限（草稿「最多 2 种读法」） */
    int MAX_READINGS = 2;

    /**
     * 鍵が無い・止めてある・今日の上限に達した —— どれでも false（照会自体は止めない）。
     *
     * @param batch 既存の法人客を裏で点検する一覧（車道 BATCH）からの呼び出しか。
     *              一覧は<b>別枠の 1 日上限</b>を持ち、開単・柜台（人が待っている照会）の枠を食わない（A の査読 #373）
     */
    boolean isAvailable(boolean batch);

    /**
     * 国税庁に登録されていそうな別の書き方を最大 {@link #MAX_READINGS} 件。
     * 失敗・拒否・読めないときは空 —— 呼ぶ側は「AI でも見つからない」として扱う。
     */
    List<String> readings(String companyName, boolean batch);

    /** 今日あと何回呼べるか（画面の「本日の残り」用。呼び出しは数えない） */
    int remainingToday(boolean batch);

    /** 1 日の上限（0 = 使わない） */
    int dailyLimit(boolean batch);
}
