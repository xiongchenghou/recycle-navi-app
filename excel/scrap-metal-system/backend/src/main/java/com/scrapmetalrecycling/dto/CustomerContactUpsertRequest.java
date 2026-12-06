package com.scrapmetalrecycling.dto;

import java.time.LocalDate;

/**
 * 連絡先（法人なら担当者）の作成・更新の入力。
 *
 * <p>🔴 <b>既定値つきの短い版を足さないこと</b>。呼び出し側が新しい項目を渡し忘れても
 * コンパイルが通ってしまい、「テストは緑なのに画面から入れた値だけ消える」形になる。</p>
 *
 * @param furigana  担当者のフリガナ（便5）。null/空 = 未申告
 * @param birthDate 担当者の生年月日。<b>任意</b>（裁定 Q6・2026-09-10）。null = 聞いていない
 */
public record CustomerContactUpsertRequest(String name, String phone, String furigana,
                                           LocalDate birthDate, Boolean primary) {
}
