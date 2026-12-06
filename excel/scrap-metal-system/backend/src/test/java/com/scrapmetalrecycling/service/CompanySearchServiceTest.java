package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationHit;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CompanySearchService.Item;
import com.scrapmetalrecycling.service.CompanySearchService.Match;
import com.scrapmetalrecycling.util.LegalForm;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;

class CompanySearchServiceTest {

    private static NtaLookupService.WideRow row(String no, String name, String pref, boolean latest, String changeDate) {
        return row(no, name, pref, latest, changeDate, false);
    }

    private static NtaLookupService.WideRow row(String no, String name, String pref, boolean latest, String changeDate,
                                                boolean closed) {
        return new NtaLookupService.WideRow(new CorporationHit(no, "T" + no, name, null, "301", "株式会社", pref,
                "市", "1-1", "0000000", closed, closed ? "2024-01-01" : null, "2026-01-01"), latest, changeDate);
    }

    @Test
    @DisplayName("5506 号車の事故: 「株式会社ソレイユ」で沖縄の合同会社が先頭に来ない。完全一致→前後違い→種類違い→含む の順")
    void ranksByLegalFormAndPosition() {
        List<NtaLookupService.WideRow> rows = List.of(
                row("1000000000001", "合同会社ソレイユ", "沖縄県", true, null),
                row("1000000000002", "ソレイユ株式会社", "東京都", true, null),
                row("1000000000003", "株式会社ソレイユ設計", "大阪府", true, null),
                row("1000000000004", "株式会社ソレイユ", "愛知県", true, null));
        List<Item> items = CompanySearchService.classify(rows, LegalForm.parse("株式会社ソレイユ"), null);
        assertThat(items).extracting(Item::name).containsExactly(
                "株式会社ソレイユ", "ソレイユ株式会社", "合同会社ソレイユ", "株式会社ソレイユ設計");
        assertThat(items).extracting(Item::match).containsExactly(
                Match.EXACT, Match.POSITION_DIFF, Match.TYPE_DIFF, Match.PARTIAL);
        assertThat(items.get(0).name()).as("名前は打ったまま・国税庁のまま。種類を外さない").startsWith("株式会社");
    }

    @Test
    @DisplayName("種類を書かずに打てば 種類違いも同じ強さ（SAME）。閉鎖は後ろ・地域の合う方が前")
    void sameWithoutTypeClosedLastRegionFirst() {
        List<NtaLookupService.WideRow> rows = List.of(
                row("2000000000001", "ソレイユ株式会社", "東京都", true, null, true),
                row("2000000000002", "合同会社ソレイユ", "沖縄県", true, null),
                row("2000000000003", "株式会社ソレイユ", "愛知県", true, null));
        List<Item> items = CompanySearchService.classify(rows, LegalForm.parse("ソレイユ"), "愛知県大府市");
        assertThat(items).extracting(Item::match).containsOnly(Match.SAME);
        assertThat(items).extracting(Item::corporateNumber)
                .containsExactly("2000000000003", "2000000000002", "2000000000001");
        assertThat(items.get(0).regionMatch()).isTrue();
    }

    @Test
    @DisplayName("変更履歴: 同じ法人番号は 1 社にまとめ、今の名前と旧名称を持つ。今の名前が合わなければ 旧名称で一致")
    void mergesHistoryRows() {
        List<NtaLookupService.WideRow> rows = List.of(
                row("3000000000001", "株式会社ソレイユ", "愛知県", false, "2020-04-01"),
                row("3000000000001", "株式会社サンライズ", "愛知県", true, "2020-04-01"),
                row("3000000000002", "株式会社ソレイユ", "岐阜県", false, "2019-01-01"));
        List<Item> items = CompanySearchService.classify(rows, LegalForm.parse("株式会社ソレイユ"), null);
        assertThat(items).hasSize(2);
        Item renamed = items.stream().filter(i -> i.corporateNumber().equals("3000000000001")).findFirst().orElseThrow();
        assertThat(renamed.name()).isEqualTo("株式会社サンライズ");
        assertThat(renamed.oldName()).isEqualTo("株式会社ソレイユ");
        assertThat(renamed.match()).isEqualTo(Match.OLD_NAME);
        Item onlyOld = items.stream().filter(i -> i.corporateNumber().equals("3000000000002")).findFirst().orElseThrow();
        assertThat(onlyOld.name()).as("今の行が無いときは null（画面は旧名称を出し、登録状況で埋める）").isNull();
        assertThat(onlyOld.oldName()).isEqualTo("株式会社ソレイユ");
    }

    @Test
    @DisplayName("広い検索の解析: latest・changeDate を拾い、hihyoji=1 を落とし、divideSize>1 で truncated")
    void parsesWideXml() {
        String xml = """
                <?xml version="1.0" encoding="UTF-8"?>
                <corporations>
                  <lastUpdateDate>2026-10-01</lastUpdateDate><count>3</count><divideNumber>1</divideNumber><divideSize>2</divideSize>
                  <corporation><corporateNumber>4000000000001</corporateNumber><name>株式会社ソレイユ</name><kind>301</kind>
                    <prefectureName>愛知県</prefectureName><latest>1</latest><hihyoji>0</hihyoji></corporation>
                  <corporation><corporateNumber>4000000000002</corporateNumber><name>旧ソレイユ株式会社</name><kind>301</kind>
                    <prefectureName>愛知県</prefectureName><latest>0</latest><changeDate>2018-05-01</changeDate><hihyoji>0</hihyoji></corporation>
                  <corporation><corporateNumber>4000000000003</corporateNumber><name>隠す法人</name><kind>301</kind>
                    <latest>1</latest><hihyoji>1</hihyoji></corporation>
                </corporations>
                """;
        NtaLookupService.WideResult r = NtaLookupService.parseCorporationsWide(xml.getBytes(StandardCharsets.UTF_8));
        assertThat(r.rows()).hasSize(2);
        assertThat(r.rows().get(0).latest()).isTrue();
        assertThat(r.rows().get(1).latest()).isFalse();
        assertThat(r.rows().get(1).changeDate()).isEqualTo("2018-05-01");
        assertThat(r.totalCount()).isEqualTo(3);
        assertThat(r.truncated()).isTrue();
        assertThat(NtaLookupService.parseCorporationsWide(xml.replace("<divideSize>2", "<divideSize>1")
                .getBytes(StandardCharsets.UTF_8)).truncated()).isFalse();
    }

    @Test
    @DisplayName("検索: 国税庁へは種類を外した核で 1 回だけ。応答に種類の表を載せ、入力の読みを返す")
    void searchCallsOnceWithCore() {
        NtaLookupService nta = Mockito.mock(NtaLookupService.class);
        CustomerMapper mapper = Mockito.mock(CustomerMapper.class);
        Mockito.when(nta.searchCorporationsWideAs(any(), anyString(), any(), anyBoolean(), anyBoolean()))
                .thenReturn(new NtaLookupService.WideResult(List.of(row("5000000000001", "株式会社ソレイユ", "愛知県", true, null)), 1, false));
        Mockito.when(mapper.findVerifiedRegistrationsByNameLike(anyString())).thenReturn(List.of());
        CompanySearchService.Result r = new CompanySearchService(nta, mapper)
                .search(null, "ソレイユ株式会社", "23", false, true, null);
        Mockito.verify(nta, Mockito.times(1)).searchCorporationsWideAs(any(), eq("ソレイユ"), eq("23"), eq(false), eq(true));
        assertThat(r.query().type()).isEqualTo("KK");
        assertThat(r.query().position()).isEqualTo("POST");
        assertThat(r.items()).extracting(Item::match).containsExactly(Match.POSITION_DIFF);
        assertThat(r.legalForms()).isSameAs(LegalForm.TYPES);
    }

    @Test
    @DisplayName("本店のお客さまが使っている番号: 核が同じ顧客だけを番号ごとに数え、多い順・最大 3 件。種類の書き方は問わない")
    void knownNumbersFromCustomers() {
        CustomerMapper mapper = Mockito.mock(CustomerMapper.class);
        Mockito.when(mapper.findVerifiedRegistrationsByNameLike("ソレイユ")).thenReturn(List.of(
                customer("(株)ソレイユ", "T3000000000001", "愛知県大府市"),
                customer("株式会社ソレイユ", "T3000000000001", null),
                customer("ソレイユ設計株式会社", "T3000000000009", "大阪府"),
                customer("合同会社ソレイユ", "T3000000000002", "沖縄県")));
        List<CompanySearchService.Known> known = new CompanySearchService(Mockito.mock(NtaLookupService.class), mapper)
                .known("ソレイユ");
        assertThat(known).extracting(CompanySearchService.Known::registrationNumber)
                .containsExactly("T3000000000001", "T3000000000002");
        assertThat(known.get(0).customers()).isEqualTo(2);
        assertThat(known.get(0).address()).isEqualTo("愛知県大府市");
    }

    @Test
    @DisplayName("本店の番号が読めなくても検索は止めない（宁可记错，也不能挡营业）")
    void knownSwallowsMapperFailure() {
        CustomerMapper mapper = Mockito.mock(CustomerMapper.class);
        Mockito.when(mapper.findVerifiedRegistrationsByNameLike(anyString())).thenThrow(new RuntimeException("db down"));
        assertThat(new CompanySearchService(Mockito.mock(NtaLookupService.class), mapper).known("ソレイユ")).isEmpty();
    }

    @Test
    @DisplayName("番号で引く: 13 桁だけでも T を付けて公表システムへ 1 回。登録状況を行に載せ、法人番号の検索はしない")
    void searchByNumber() {
        NtaLookupService nta = Mockito.mock(NtaLookupService.class);
        var st = new com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationStatus("T3180001100480", true, "株式会社ソレイユ",
                "愛知県大府市", "2", "法人", "2023-10-01", null, null, "01", "新規", true);
        Mockito.when(nta.lookupRegistrationsAs(any(), eq(List.of("T3180001100480"))))
                .thenReturn(new com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationLookupResult(List.of(st), "2026-10-01"));
        CompanySearchService.Result r = new CompanySearchService(nta, Mockito.mock(CustomerMapper.class))
                .search(null, "3180001100480", null, false, true, null);
        assertThat(r.query().number()).isEqualTo("T3180001100480");
        assertThat(r.items()).singleElement().satisfies(i -> {
            assertThat(i.match()).isEqualTo(Match.BY_NUMBER);
            assertThat(i.type()).isEqualTo("KK");
            assertThat(i.core()).isEqualTo("ソレイユ");
            assertThat(i.registration()).isSameAs(st);
        });
        Mockito.verify(nta, Mockito.never()).searchCorporationsWideAs(any(), any(), any(), anyBoolean(), anyBoolean());
    }

    private static Customer customer(String name, String number, String address) {
        Customer c = new Customer();
        c.setName(name);
        c.setInvoiceRegistration(number);
        c.setAddress(address);
        return c;
    }
}
