package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationHit;
import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationSearchResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationLookupResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationStatus;
import com.scrapmetalrecycling.dto.NtaLookupDTO.SearchMode;
import com.scrapmetalrecycling.exception.NtaLookupException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.*;

@DisplayName("CompanyCandidateService: 社名から国税庁の候補を探す（BOARD #55/#61）")
class CompanyCandidateServiceTest {

    private NtaLookupService nta;
    private CompanyNameReadingClient ai;
    private CompanyCandidateService service;
    private final NtaLookupService.Caller caller = NtaLookupService.Caller.business("makoto");

    @BeforeEach
    void setUp() {
        nta = mock(NtaLookupService.class);
        ai = mock(CompanyNameReadingClient.class);
        when(ai.isAvailable(anyBoolean())).thenReturn(true);
        when(ai.readings(anyString(), anyBoolean())).thenReturn(List.of());
        service = new CompanyCandidateService(nta, ai);
        when(nta.searchCorporationsAs(any(), anyString(), any(), any())).thenReturn(result());
        when(nta.searchCorporationsEnglishAs(any(), anyString(), any())).thenReturn(result());
        when(nta.lookupRegistrationsAs(any(), anyList())).thenReturn(new RegistrationLookupResult(List.of(), null));
    }

    private static CorporationHit hit(String number, String name, String pref, String city, boolean closed) {
        return new CorporationHit(number, "T" + number, name, null, "301", "株式会社", pref, city, "1-2-3", null,
                closed, closed ? "2020-01-01" : null, null);
    }

    private static CorporationSearchResult result(CorporationHit... hits) {
        return new CorporationSearchResult(List.of(hits), hits.length, false, null);
    }

    private static RegistrationStatus registered(String number, String name) {
        return new RegistrationStatus(number, true, name, "神奈川県横浜市鶴見区1-2-3", "2", "法人", "2023-10-01",
                null, null, "01", "新規", true);
    }

    @Test
    @DisplayName("番号があれば番号で引き、当たったら名前では探さない（番号は名前より信用できる）")
    void numberFirst() {
        when(nta.lookupRegistrationsAs(any(), eq(List.of("T1234567890123"))))
                .thenReturn(new RegistrationLookupResult(List.of(registered("T1234567890123", "株式会社クールズ")), null));

        var r = service.find(caller, "ｸｰﾙｽﾞ㈱", "１２３４５６７８９０１２３", null, null);

        assertThat(r.candidates()).singleElement().satisfies(c -> {
            assertThat(c.name()).isEqualTo("株式会社クールズ");
            assertThat(c.corporateNumber()).isEqualTo("1234567890123");
            assertThat(c.invoiceRegistered()).isTrue();
            assertThat(c.reasons()).containsExactly("BY_NUMBER");
        });
        verify(nta, never()).searchCorporationsAs(any(), anyString(), any(), any());
    }

    @Test
    @DisplayName("そのままで 0 件 → 会社の種類を外して再検索、当たったら止める。似ている順＋地域で並べ、登録状況をまとめて付ける")
    void coreThenRank() {
        when(nta.searchCorporationsAs(any(), eq("クールズ"), isNull(), eq(SearchMode.PARTIAL))).thenReturn(result(
                hit("1111111111111", "クールズプロダクツ株式会社", "東京都", "港区", false),
                hit("1234567890123", "株式会社クールズ", "神奈川県", "横浜市鶴見区", false),
                hit("2222222222222", "クールズ有限会社", "大阪府", "大阪市北区", true)));
        when(nta.lookupRegistrationsAs(any(), anyList())).thenReturn(new RegistrationLookupResult(
                List.of(registered("T1234567890123", "株式会社クールズ")), null));

        var r = service.find(caller, "クールズ㈱", null, null, "横浜");

        assertThat(r.attempts()).extracting(CompanyCandidateService.Attempt::step).containsExactly("AS_IS", "CORE");
        assertThat(r.candidates()).extracting(CompanyCandidateService.Candidate::name)
                .first().isEqualTo("株式会社クールズ");
        assertThat(r.candidates().get(0).reasons()).contains("NAME_EXACT", "REGION");
        assertThat(r.candidates().get(0).invoiceRegistered()).isTrue();
        assertThat(r.candidates()).filteredOn(c -> c.name().equals("クールズプロダクツ株式会社"))
                .singleElement().satisfies(c -> assertThat(c.invoiceRegistered()).as("応答に現れない番号＝未登録").isFalse());
        assertThat(r.candidates().get(r.candidates().size() - 1).closed()).as("閉鎖済みは最後").isTrue();
        verify(nta, never()).searchCorporationsEnglishAs(any(), anyString(), any());
    }

    @Test
    @DisplayName("国税庁が返しきれなかった（多すぎる）ことを画面へ伝える")
    void truncatedIsPassedThrough() {
        when(nta.searchCorporationsAs(any(), eq("商事"), any(), any())).thenReturn(new CorporationSearchResult(
                List.of(hit("1234567890123", "山田商事株式会社", "東京都", "港区", false)), 120, true, null));
        assertThat(service.find(caller, "商事", null, null, null).truncated()).isTrue();
    }

    @Test
    @DisplayName("英字の社名は日本語名で 0 件なら英語表記で引く（半角で）")
    void englishFallback() {
        when(nta.searchCorporationsEnglishAs(any(), eq("Cools"), isNull()))
                .thenReturn(result(hit("1234567890123", "株式会社クールズ", "神奈川県", "横浜市", false)));

        var r = service.find(caller, "株式会社Cools", null, null, null);

        assertThat(r.attempts()).extracting(CompanyCandidateService.Attempt::step).containsExactly("AS_IS", "CORE", "ENGLISH");
        assertThat(r.candidates()).hasSize(1);
    }

    @Test
    @DisplayName("簡体字が混ざっていれば日本の字へ直して引く・名前の問い合わせは最大 4 回")
    void simplifiedAndCap() {
        var r = service.find(caller, "宫田Metal株式会社", null, null, null);
        assertThat(r.attempts()).extracting(CompanyCandidateService.Attempt::step)
                .containsExactly("AS_IS", "CORE", "SIMPLIFIED", "ENGLISH");
        assertThat(r.attempts().get(2).query()).isEqualTo("宮田Metal");
        verify(nta, times(3)).searchCorporationsAs(any(), anyString(), any(), any());
        verify(nta, times(1)).searchCorporationsEnglishAs(any(), anyString(), any());
        assertThat(r.candidates()).isEmpty();
    }

    @Test
    @DisplayName("流量の関所に当たったらそこまでで返す（落ちない）。試した検索に -1 で残す")
    void rateLimited() {
        when(nta.searchCorporationsAs(any(), eq("クールズ"), any(), any()))
                .thenThrow(new NtaLookupException(HttpStatus.TOO_MANY_REQUESTS, "NTA_LOCAL_RATE_LIMITED", "多すぎ", null));
        var r = service.find(caller, "クールズ㈱", null, null, null);
        assertThat(r.attempts()).extracting(CompanyCandidateService.Attempt::hits).containsExactly(0, -1);
        assertThat(r.candidates()).isEmpty();
        // 国税庁側で止まったのに AI へ進むと、費用を払って読みを取っても引けない
        verify(ai, never()).readings(anyString(), anyBoolean());
    }

    @Test
    @DisplayName("登録状況が引けなければ「不明」（null）—— 未登録と決めつけない（09-07 裁定）")
    void registrationUnknown() {
        when(nta.searchCorporationsAs(any(), eq("クールズ㈱"), any(), any()))
                .thenReturn(result(hit("1234567890123", "株式会社クールズ", "神奈川県", "横浜市", false)));
        when(nta.lookupRegistrationsAs(any(), anyList()))
                .thenThrow(new NtaLookupException(HttpStatus.GATEWAY_TIMEOUT, "NTA_TIMEOUT", "遅い", null));
        var r = service.find(caller, "クールズ㈱", null, null, null);
        assertThat(r.candidates()).singleElement().satisfies(c -> assertThat(c.invoiceRegistered()).isNull());
    }

    // ---- 6. AI の読み（草稿 ① の 5・大王承認: 全部 0 件のときだけ・社名だけ・AI 1 回＋最多 2 回） ----

    @Test
    @DisplayName("規則の段が全部 0 件 → AI の読みで引き、当たった候補に AI_READING を付けて並べる")
    void aiReadingFindsKatakanaName() {
        when(ai.readings(eq("Cools株式会社"), eq(false))).thenReturn(List.of("クールズ", "クールス"));
        when(nta.searchCorporationsAs(any(), eq("クールズ"), isNull(), eq(SearchMode.PARTIAL)))
                .thenReturn(result(hit("1234567890123", "株式会社クールズ", "神奈川県", "横浜市", false)));

        var r = service.find(caller, "Cools株式会社", null, null, null);

        assertThat(r.attempts()).extracting(CompanyCandidateService.Attempt::step)
                .containsExactly("AS_IS", "CORE", "ENGLISH", "AI");
        assertThat(r.attempts().get(3).query()).isEqualTo("クールズ");
        assertThat(r.candidates()).singleElement().satisfies(c -> {
            assertThat(c.name()).isEqualTo("株式会社クールズ");
            assertThat(c.reasons()).contains("AI_READING", "NAME_EXACT");
        });
        verify(ai, times(1)).readings(anyString(), anyBoolean());
        // 1 つ目の読みで当たったので 2 つ目は引かない
        verify(nta, never()).searchCorporationsAs(any(), eq("クールス"), any(), any());
    }

    @Test
    @DisplayName("AI の読みが英字なら英語表記で引く・同じ問い合わせは 2 度送らない・引くのは最多 2 回")
    void aiReadingQueriesAreCapped() {
        when(ai.readings(anyString(), anyBoolean())).thenReturn(List.of("クールズ", "Cools", "コールズ", "クーラーズ"));

        var r = service.find(caller, "クールズ㈱", null, null, null);

        // CORE で「クールズ」は引き済み → AI の 1 つ目は飛ばし、英字の「Cools」は英語表記で、
        // 「コールズ」で 2 回目。4 つ目「クーラーズ」は上限（MAX_AI_QUERIES=2）の外なので引かない
        assertThat(r.attempts()).extracting(CompanyCandidateService.Attempt::step)
                .containsExactly("AS_IS", "CORE", "AI", "AI");
        assertThat(r.attempts()).extracting(CompanyCandidateService.Attempt::query)
                .containsExactly("クールズ㈱", "クールズ", "Cools", "コールズ");
        verify(nta).searchCorporationsEnglishAs(any(), eq("Cools"), isNull());
        verify(nta, never()).searchCorporationsAs(any(), eq("クーラーズ"), any(), any());
        assertThat(r.candidates()).isEmpty();
    }

    @Test
    @DisplayName("会社の種類が書いていない名前は AI へ送らない（個人の氏名かもしれない）")
    void aiNotCalledForNamesThatMayBePeople() {
        var r = service.find(caller, "山田太郎", null, null, null);
        assertThat(r.attempts()).extracting(CompanyCandidateService.Attempt::step).containsExactly("AS_IS");
        verify(ai, never()).readings(anyString(), anyBoolean());
    }

    @Test
    @DisplayName("規則の段で当たったら AI は呼ばない（費用は掛けない）")
    void aiNotCalledWhenRulesHit() {
        when(nta.searchCorporationsAs(any(), eq("クールズ"), any(), any()))
                .thenReturn(result(hit("1234567890123", "株式会社クールズ", "神奈川県", "横浜市", false)));
        var r = service.find(caller, "クールズ㈱", null, null, null);
        assertThat(r.candidates()).hasSize(1);
        verify(ai, never()).readings(anyString(), anyBoolean());
    }

    @Test
    @DisplayName("鍵が無い・今日の上限に達した（isAvailable=false）なら AI の段を飛ばす")
    void aiSkippedWhenUnavailable() {
        when(ai.isAvailable(anyBoolean())).thenReturn(false);
        var r = service.find(caller, "クールズ㈱", null, null, null);
        assertThat(r.attempts()).extracting(CompanyCandidateService.Attempt::step).containsExactly("AS_IS", "CORE");
        verify(ai, never()).readings(anyString(), anyBoolean());
    }

    @Test
    @DisplayName("一覧の点検（車道 BATCH）からは AI も別枠で聞く・開単（BUSINESS）は通常枠（A の査読 #373）")
    void batchCallerUsesBatchAiBudget() {
        var batch = new NtaLookupService.Caller("batch:company-review", NtaLookupService.Lane.BATCH);
        service.find(batch, "Cools株式会社", null, null, null);
        verify(ai).isAvailable(true);
        verify(ai).readings("Cools株式会社", true);
        service.find(caller, "Cools株式会社", null, null, null);
        verify(ai).isAvailable(false);
        verify(ai).readings("Cools株式会社", false);
    }
}
