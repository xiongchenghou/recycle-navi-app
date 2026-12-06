package com.scrapmetalrecycling.dto;

import java.util.List;

/**
 * 国税庁 Web-API の応答を画面が使える形へ均した入れ物。
 *
 * <p>国税庁の応答は<b>数値項目もすべて文字列</b>（件数・コード・日付とも）で、
 * 法人番号システムは XML、適格請求書公表システムは JSON と形も違う。
 * ここでその差を吸収し、前端は 2 種類の record だけを見ればよいようにする。</p>
 *
 * <p>コード値（{@code kind} / {@code process}）は<b>生の値と和名の両方</b>を返す。
 * 国税庁がコードを追加したときに画面が空欄になるのを避けるため、
 * 未知のコードは和名の側にも生の値をそのまま入れる（勝手に「不明」と翻訳しない）。</p>
 */
public final class NtaLookupDTO {

    private NtaLookupDTO() {
    }

    /** 法人名の当て方。国税庁の {@code mode} パラメタ（1=前方一致 / 2=部分一致）に対応 */
    public enum SearchMode {
        PREFIX, PARTIAL
    }

    /**
     * 法人番号システムの 1 件。
     *
     * @param corporateNumber    法人番号13桁
     * @param registrationNumber {@code "T" + 法人番号}。<b>登録済みという意味ではない</b> ——
     *                           登録状況は適格請求書公表システムに問い合わせて初めて分かる
     * @param closed             {@code closeDate} が入っていれば閉鎖済み
     */
    public record CorporationHit(
            String corporateNumber,
            String registrationNumber,
            String name,
            String furigana,
            String kind,
            String kindLabel,
            String prefectureName,
            String cityName,
            String streetNumber,
            String postCode,
            boolean closed,
            String closeDate,
            String updateDate) {
    }

    /**
     * @param totalCount 国税庁が返した総件数（{@code hits} の件数とは限らない）
     * @param truncated  返しきれていない可能性がある。分割応答（divideSize&gt;1）と
     *                   50 件打ち切り・非表示除外の両方を含む
     */
    public record CorporationSearchResult(
            List<CorporationHit> hits,
            int totalCount,
            boolean truncated,
            String lastUpdateDate) {
    }

    /**
     * 登録番号 1 件の状況。
     *
     * @param registered {@code announcement} に居て、かつ {@code process} が 03（失効）
     *                   04（取消）のいずれでもないこと。未登録の番号はエラーにならず
     *                   単に応答に現れないので、その場合も {@code false}
     */
    public record RegistrationStatus(
            String registrationNumber,
            boolean registered,
            String name,
            String address,
            String kind,
            String kindLabel,
            String registrationDate,
            String disposalDate,
            String expireDate,
            String process,
            String processLabel,
            boolean latest) {
    }

    /** 問い合わせた順序を保ったまま返す（画面が入力欄と 1 対 1 で並べられるように） */
    public record RegistrationLookupResult(
            List<RegistrationStatus> results,
            String lastUpdateDate) {
    }
}
