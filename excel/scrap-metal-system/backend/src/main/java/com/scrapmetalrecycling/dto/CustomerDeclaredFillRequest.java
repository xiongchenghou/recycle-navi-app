package com.scrapmetalrecycling.dto;

import java.util.UUID;
import lombok.Data;

/**
 * 受付（iPad）で<b>客自身が申告した</b>連絡先を、顧客主档の空欄へ埋める要求。便6・2026-09-20。
 *
 * <p>🔴 <b>「埋める」であって「書き換える」ではない。</b>相手の列に既に値が入っていたら
 * 触らない —— 判断は後端が持つ（{@code CustomerService#fillDeclaredFields}）。
 * 前端に持たせると、申告を受け取る口が増えるたびに同じ規則が増える。</p>
 *
 * <p>⚠️ <b>住所は「証件を読めなかった便」からしか来てはいけない。</b>証件から読んだ住所を
 * {@code customers.address} へ流すと税理士 CSV から社外へ出る（V96・裁定 C-0）。
 * この要求の住所欄を埋めてよいのは、客が iPad で<b>自分で打ち直した</b>値と、
 * 法人の会社所在地（証件に存在しない）だけ。呼ぶ側が
 * {@code planCounterDeclaredFill} でそこを決めている。</p>
 */
@Data
public class CustomerDeclaredFillRequest {
    /** 客の申告住所。null / 空文字 = 申告なし（既存値には触らない） */
    private String address;
    /** 客の申告電話。区切り入りの形のまま保存する（正規化は前端 `formatJapanesePhone` 1 か所） */
    private String phone;
    /**
     * 客が iPad で答えた職業（V118・本人確認書 ②）。🔴 住所・電話と違い<b>空欄埋めではなく上書き</b> ——
     * 大王の裁定「客人改了就更新档案」。法人の顧客には書かない（来店者には聞かない・12:0x）。
     */
    private String occupation;
    /**
     * この申告を運んで来た受付（{@code counter_sessions.id}）。2026-09-25 本地 E2E ①。
     *
     * <p>🔴 在れば、その受付が<b>証件で一意に確かめた人</b>（identity_resolution が ONE）と書き先の顧客が
     * 違うとき 409 {@code COUNTER_IDENTITY_MISMATCH} で断る —— A が申告した電話を、操作員が選び違えた B の
     * 主档へ入れない。判断は {@code CounterSessionService#verifiedOtherPerson}（伝票の結び付けと同じ 1 本）。</p>
     *
     * <p>無ければ（受付を通らない呼び出し）これまでどおり。</p>
     */
    private UUID counterSessionId;
}
