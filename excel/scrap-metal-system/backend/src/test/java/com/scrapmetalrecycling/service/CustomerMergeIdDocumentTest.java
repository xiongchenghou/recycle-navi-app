package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeResultDTO;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.CustomerMergeMapper;
import com.scrapmetalrecycling.mapper.CustomerPrepaidBalanceMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 顧客統合と身分証写し（V74）。
 *
 * <h2>この 3 つを守る</h2>
 * <ol>
 *   <li><b>写しの画像・監査・作業行を統合先へ引き継ぐ</b> —— 引き継がないと、
 *       名寄せした瞬間に本人確認の記録が「統合済みで検索に出ない側」へ取り残される</li>
 *   <li><b>同じ面が両方に在るときは統合元へ残す</b>（UNIQUE 制約があるので移せない）。
 *       黙って消さず、件数を結果に出して人が見られるようにする</li>
 *   <li><b>統合先に標記が無く統合元に在るときだけ標記を移す</b> ——
 *       統合先が既に持っている「いつ写しを取ったか」を上書きしない</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("顧客統合と身分証写し（V74）")
class CustomerMergeIdDocumentTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private CustomerMergeMapper mergeMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    @Mock private CustomerPrepaidBalanceMapper prepaidBalanceMapper;
    @Mock private CustomerIdDocumentAuditService idDocumentAudit;

    @InjectMocks private CustomerMergeService service;

    private static final LocalDateTime COPIED_AT = LocalDateTime.of(2026, 8, 1, 9, 0);

    private Customer source;
    private Customer target;

    @BeforeEach
    void setUp() {
        source = Customer.builder().id(2L).name("統合元テスト").plateNo("2222").build();
        target = Customer.builder().id(1L).name("統合先テスト").plateNo("1111").build();
        when(customerMapper.selectById(1L)).thenReturn(target);
        when(customerMapper.selectById(2L)).thenReturn(source);
    }

    private MergeResultDTO merge() {
        return service.merge(1L, 2L, "テスト統合", "テスト係員");
    }

    @Test
    @DisplayName("画像・監査・作業行の 3 表を統合先へ付け替える")
    void allThreeTablesAreRepointed() {
        when(mergeMapper.repointCustomerIdDocuments(2L, 1L)).thenReturn(1);
        when(mergeMapper.repointCustomerIdDocumentAudit(2L, 1L)).thenReturn(4);
        when(mergeMapper.repointCustomerIdScanJobs(2L, 1L)).thenReturn(2);

        MergeResultDTO result = merge();

        assertThat(result.getMovedCounts())
                .containsEntry("customer_id_documents", 1)
                .containsEntry("customer_id_document_audit", 4)
                .containsEntry("customer_id_scan_jobs", 2);
    }

    @Test
    @DisplayName("同じ面がぶつかって移せなかった画像は統合元に残し、件数で見せる")
    void collidingImagesAreLeftOnTheSourceAndCounted() {
        when(mergeMapper.repointCustomerIdDocuments(2L, 1L)).thenReturn(0);
        when(mergeMapper.countIdDocumentsOn(2L)).thenReturn(1);

        MergeResultDTO result = merge();

        assertThat(result.getMovedCounts())
                .as("黙って消さない。残った枚数が見えるようにする")
                .containsEntry("customer_id_documents_left_on_source", 1);
    }

    @Test
    @DisplayName("統合先に標記が無く統合元に在れば、標記 3 列を引き継いで監査に残す")
    void theCopiedMarkIsCarriedOverWhenTheTargetHasNone() {
        source.setIdDocumentCopiedAt(COPIED_AT);
        source.setIdDocumentCopiedBy("旧係員");
        source.setIdDocumentType("運転免許証");

        merge();

        @SuppressWarnings("unchecked")
        ArgumentCaptor<UpdateWrapper<Customer>> wrapper =
                ArgumentCaptor.forClass(UpdateWrapper.class);
        verify(customerMapper, org.mockito.Mockito.atLeastOnce())
                .update(isNull(), wrapper.capture());
        assertThat(wrapper.getAllValues().stream().map(UpdateWrapper::getSqlSet))
                .anySatisfy(sql -> assertThat(sql)
                        .contains("id_document_copied_at")
                        .contains("id_document_copied_by")
                        .contains("id_document_type"));
        verify(idDocumentAudit).record(eq(1L), isNull(), isNull(), eq("MARK"), isNull(),
                eq("merge:from=2"));
    }

    @Test
    @DisplayName("統合先が既に標記を持っているなら上書きしない（最初に取った時刻を守る）")
    void theTargetsExistingMarkIsNeverOverwritten() {
        source.setIdDocumentCopiedAt(COPIED_AT);
        target.setIdDocumentCopiedAt(LocalDateTime.of(2026, 5, 1, 9, 0));

        merge();

        verify(idDocumentAudit, never()).record(any(), any(), any(), eq("MARK"), any(), anyString());
    }

    /* ═══ 印だけでなく「確認した中身」も引き継ぐ（監査の所見 4・high、2026-09-04） ═══ */

    /**
     * 🔴 以前は標記 3 列（いつ・誰が・何の証件で）だけを写していた。V74 で足した
     * {@code address} / {@code birth_date} と V75 の {@code id_document_no} は
     * 付け替えも複写もされず、<b>通常検索から外れる統合元に取り残されていた</b>。
     * 統合先は「本人確認済みの印」だけを持ち、確認した中身を持たない行になる ——
     * 統合元の印が紙のみ・標記のみなら、生きている行から番号を復元する手段が無い。
     */
    @Test
    @DisplayName("住所・生年月日・証明書番号も引き継ぐ（印だけでは中身が失われる）")
    void theContentsAreCarriedOverToo() {
        source.setIdDocumentCopiedAt(COPIED_AT);
        source.setIdDocumentNo("123456789012");
        source.setAddress("架空県架空市テスト1-2-3");
        source.setBirthDate(java.time.LocalDate.of(1970, 1, 1));

        merge();

        assertThat(carriedSql())
                .contains("id_document_no")
                .contains("address")
                .contains("birth_date");
    }

    @Test
    @DisplayName("⚠️ 統合先に既に値がある列は上書きしない（現役の顧客は自分の住所を持っている）")
    void existingValuesOnTheTargetAreNeverOverwritten() {
        source.setIdDocumentCopiedAt(COPIED_AT);
        source.setIdDocumentNo("111111111111");
        source.setAddress("統合元の住所");
        source.setBirthDate(java.time.LocalDate.of(1970, 1, 1));
        target.setIdDocumentNo("999999999999");
        target.setAddress("統合先の住所");
        target.setBirthDate(java.time.LocalDate.of(1980, 2, 2));

        merge();

        assertThat(carriedSql())
                .doesNotContain("id_document_no")
                .doesNotContain("address")
                .doesNotContain("birth_date");
    }

    /**
     * 「印」と「中身」は<b>別々に</b>判断する。統合先が既に印を持っていても、
     * 住所が空なら統合元の住所は引き継ぐ —— 逆に印だけ引き継いで中身を捨てるのが元の欠陥。
     */
    @Test
    @DisplayName("印は引き継がなくても、空いている中身は引き継ぐ")
    void contentsAreCarriedEvenWhenTheMarkIsNot() {
        source.setIdDocumentCopiedAt(COPIED_AT);
        source.setIdDocumentNo("123456789012");
        target.setIdDocumentCopiedAt(LocalDateTime.of(2026, 5, 1, 9, 0)); // 印は統合先が持っている

        merge();

        String sql = carriedSql();
        assertThat(sql).contains("id_document_no");
        assertThat(sql)
                .as("最初に取った時刻は守る")
                .doesNotContain("id_document_copied_at");
    }

    /**
     * 🔴 <b>2026-09-04 に自分で作った取りこぼし。</b> 住所・生年月日・証件番号を
     * 「統合先が空なら写す」に変えたとき、{@code id_document_type} だけを
     * 印（copied_at / copied_by）の枝の中に残してしまった。
     * その枝は「統合先が印を持っていない」ときしか通らないので、
     * <b>「統合先は印を持っているが種類は空」という行では黙って捨てられる</b>。
     * 種類は住所や番号と同じ「確認した中身」なので、同じ規則で扱う。
     */
    @Test
    @DisplayName("統合先が印を持っていても、種類が空なら引き継ぐ（印の枝に閉じ込めない）")
    void theDocumentTypeIsCarriedEvenWhenTheTargetAlreadyHasAMark() {
        source.setIdDocumentCopiedAt(COPIED_AT);
        source.setIdDocumentType("運転免許証");
        target.setIdDocumentCopiedAt(LocalDateTime.of(2026, 5, 1, 9, 0)); // 印は統合先が持っている

        merge();

        String sql = carriedSql();
        assertThat(sql).contains("id_document_type");
        assertThat(sql)
                .as("最初に取った時刻は守る")
                .doesNotContain("id_document_copied_at");
    }

    @Test
    @DisplayName("統合先が既に種類を持っていれば上書きしない")
    void theTargetsExistingDocumentTypeIsNeverOverwritten() {
        source.setIdDocumentCopiedAt(COPIED_AT);
        source.setIdDocumentType("在留カード");
        target.setIdDocumentType("運転免許証");

        merge();

        assertThat(carriedSql()).doesNotContain("id_document_type");
    }

    @Test
    @DisplayName("空文字は「値がある」と見なさない（写しても意味が無い）")
    void blankValuesAreNotCarried() {
        source.setIdDocumentCopiedAt(COPIED_AT);
        source.setAddress("   ");

        merge();

        assertThat(carriedSql()).doesNotContain("address");
    }

    /** 引き継ぎで実際に書かれた SET 句をまとめて返す */
    @SuppressWarnings("unchecked")
    private String carriedSql() {
        ArgumentCaptor<UpdateWrapper<Customer>> wrapper = ArgumentCaptor.forClass(UpdateWrapper.class);
        verify(customerMapper, org.mockito.Mockito.atLeastOnce()).update(isNull(), wrapper.capture());
        return wrapper.getAllValues().stream()
                .map(UpdateWrapper::getSqlSet)
                .filter(java.util.Objects::nonNull)
                .reduce("", (a, b) -> a + " " + b);
    }

    @Test
    @DisplayName("統合元にも標記が無ければ何も起きない")
    void nothingHappensWhenNeitherSideHasAMark() {
        merge();
        verify(idDocumentAudit, never()).record(any(), any(), any(), anyString(), any(), any());
    }
}
