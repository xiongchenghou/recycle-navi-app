package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerDTO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 身分証写しの振る舞い（V74）。JdbcTemplate は Mockito で差し替える
 * （{@code ProductWebsiteImageServiceTest} と同じ流儀）。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("身分証写しサービス（V74）")
class CustomerIdDocumentServiceTest {

    @Mock private JdbcTemplate jdbc;
    @Mock private CustomerIdDocumentAuditService audit;
    @Mock private IdDocumentOcrService ocr;
    @Mock private CustomerService customerService;

    @InjectMocks private CustomerIdDocumentService service;

    private static final CurrentActor ACTOR =
            new CurrentActor(3L, "testop", "テスト係員", "OPERATOR", Set.of());
    private static final String TINY_JPEG_BASE64 =
            Base64.getEncoder().encodeToString(new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 0x00});

    @BeforeEach
    @SuppressWarnings("unchecked")
    void customerExists() {
        // 型を明示した RowMapper 経由（java.sql.Timestamp のキャスト罠を避けた形）
        when(jdbc.query(contains("FROM customers WHERE id = ?"), any(RowMapper.class), eq(7L)))
                .thenReturn(List.of(new CustomerIdDocumentService.CustomerMarkRow(
                        null, null, null, null, null, null, null, null, null)));
    }

    @Nested
    @DisplayName("保存")
    class Saving {

        @BeforeEach
        void insertReturnsId() {
            when(jdbc.queryForObject(contains("INSERT INTO customer_id_documents"),
                    eq(Long.class), any(Object[].class))).thenReturn(55L);
        }

        @Test
        @DisplayName("画像が入ったら「写し取得済み」も立てる — ただし既に立っている標記は上書きしない")
        void savingAlsoMarksTheCustomerButNeverOverwritesAnExistingMark() {
            service.save(7L, "FRONT", "image/jpeg", TINY_JPEG_BASE64, "運転免許証",
                    CustomerIdDocumentService.SOURCE_UPLOAD, ACTOR, null);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(), any(), any(), any());
            assertThat(sql.getValue())
                    .as("最初に写しを取った時刻を後から上書きしない")
                    .contains("id_document_copied_at IS NULL");
            assertThat(sql.getValue())
                    .as("種別はこの文から外した（印が在るかどうかで種別の可否を決めない）")
                    .doesNotContain("id_document_type");
        }

        @Test
        @DisplayName("保存が済んだら OCR をコミット後に予約する")
        void savingSchedulesOcrAfterCommit() {
            service.save(7L, "FRONT", "image/jpeg", TINY_JPEG_BASE64, null,
                    CustomerIdDocumentService.SOURCE_UPLOAD, ACTOR, null);
            verify(ocr).scheduleAfterCommit(55L);
        }

        @Test
        @DisplayName("複合機からの取り込みは SCAN として監査する（画面からの取り込みと区別する）")
        void scannerSourceIsAuditedAsScan() {
            service.save(7L, "BACK", "image/jpeg", TINY_JPEG_BASE64, null,
                    CustomerIdDocumentService.SOURCE_SCANNER, ACTOR, 99L);
            verify(audit).record(eq(7L), eq(55L), eq("BACK"), eq("SCAN"), eq(ACTOR), anyString());
        }

        @Test
        @DisplayName("webp は受けない（ImageIO が読めず OCR だけ静かに落ちる）")
        void webpIsRejected() {
            assertThatThrownBy(() -> service.save(7L, "FRONT", "image/webp", TINY_JPEG_BASE64, null,
                    CustomerIdDocumentService.SOURCE_UPLOAD, ACTOR, null))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .hasMessageContaining("JPEG");
        }

        @Test
        @DisplayName("3MB を超える画像は受けない（移行の CHECK と同じ値）")
        void oversizedImageIsRejected() {
            String big = Base64.getEncoder()
                    .encodeToString(new byte[CustomerIdDocumentService.MAX_IMAGE_BYTES + 1]);
            assertThatThrownBy(() -> service.save(7L, "FRONT", "image/jpeg", big, null,
                    CustomerIdDocumentService.SOURCE_UPLOAD, ACTOR, null))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        }

        @Test
        @DisplayName("面は FRONT / BACK のみ")
        void sideIsValidated() {
            assertThatThrownBy(() -> service.save(7L, "SIDE", "image/jpeg", TINY_JPEG_BASE64, null,
                    CustomerIdDocumentService.SOURCE_UPLOAD, ACTOR, null))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .hasMessageContaining("FRONT");
        }
    }

    @Nested
    @DisplayName("証明書の種別（2026-09-04 の監査 D 組）")
    class DocumentType {

        /**
         * 🔴 <b>種別が日常の操作で消えていた。</b> 「コピー済にする」は種別を伴わない
         * （画面が送っていない）のに、無条件で {@code id_document_type = ?} を書いていた。
         * 紙の写しを足しただけの一手で、読み取りが入れた「運転免許証」が NULL になる。
         * C 組の 3 経路と同じ形 —— 元は正しかった記録が、後から静かに消える。
         */
        @Test
        @DisplayName("🔴 種別を伴わない「コピー済にする」で、種別の列に一切触れない")
        void markingCopiedWithoutATypeKeepsTheExistingType() {
            service.mark(7L, true, null, ACTOR);

            // ⚠️ varargs は any(Object[].class) で丸ごと掴む。any() を個数ぶん並べると
            //    列を 1 本足しただけで「呼ばれていない」に化ける（この repo の既知の罠）。
            verify(jdbc, never()).update(contains("id_document_type"), any(Object[].class));
        }

        @Test
        @DisplayName("種別を実際に渡したときは書き換わる（人の申告は機械の読みより強い）")
        void anExplicitTypeIsStillWritten() {
            service.mark(7L, true, "在留カード", ACTOR);

            ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
            verify(jdbc).update(contains("SET id_document_type = ?"), args.capture());
            assertThat(args.getValue()).contains("在留カード");
        }

        /**
         * 🔴 この釦は写し済みの顧客にも常に出ている。無条件に {@code now()} を書いていたので、
         * うっかり押した一手で<b>最初に写しを取った日</b>が今日へ飛んでいた。
         * {@code save} と {@code markPaperCopyOnly} は既に守っていて、ここだけ取り残されていた。
         */
        @Test
        @DisplayName("🔴 既に立っている印は押し直さない（古物営業法の日付が今日へ飛ぶ）")
        void markingAnAlreadyCopiedCustomerNeverMovesTheOriginalDate() {
            service.mark(7L, true, null, ACTOR);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(Object[].class));
            assertThat(sql.getValue())
                    .as("最初に写しを取った日は上書きしない")
                    .contains("id_document_copied_at IS NULL");
        }

        @Test
        @DisplayName("「取っていない」へ戻すときは種別も消す（写しが無いのに種別が残るほうが嘘）")
        void unmarkingClearsTheType() {
            service.mark(7L, false, null, ACTOR);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(Object[].class));
            assertThat(sql.getValue()).contains("id_document_type = NULL");
        }

        /**
         * 🔴 <b>印と中身を別の文で判断する。</b> 以前は 1 文に混ぜて
         * {@code WHERE id_document_copied_at IS NULL} を掛けていたので、
         * 紙だけで既に「写し済」になっている顧客に後から画像を取り込んでも、
         * 種別だけが永久に空のまま残った。統合で踏んだのと同じ形。
         */
        @Test
        @DisplayName("🔴 既に写し済の顧客でも、種別が空なら取り込みで埋める")
        void anAlreadyMarkedCustomerStillGetsTheType() {
            service.save(7L, "FRONT", "image/jpeg", TINY_JPEG_BASE64,
                    "運転免許証", "UPLOAD", ACTOR, null);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), eq("運転免許証"), any(), eq(7L));
            assertThat(sql.getValue())
                    .as("印が在るかどうかで種別の可否を決めない")
                    .doesNotContain("id_document_copied_at IS NULL");
            assertThat(sql.getValue()).contains("id_document_type IS NULL OR id_document_type = ''");
        }

        @Test
        @DisplayName("種別なしの取り込みは主档に何も書かない")
        void anUploadWithoutATypeWritesNothing() {
            service.save(7L, "FRONT", "image/jpeg", TINY_JPEG_BASE64,
                    null, "UPLOAD", ACTOR, null);

            verify(jdbc, never()).update(contains("id_document_type = ?"), any(Object[].class));
        }
    }

    @Nested
    @DisplayName("紙のコピーだけを取った便の標記（V76）")
    class PaperOnlyMark {

        @Test
        @DisplayName("🔴 監査は PAPER_ONLY —— 「画像を保管している」と数えて区別できる形にする")
        void theAuditActionSeparatesPaperFromStoredImages() {
            service.markPaperCopyOnly(7L, "FRONT", ACTOR);

            ArgumentCaptor<String> detail = ArgumentCaptor.forClass(String.class);
            verify(audit).record(eq(7L), eq(null), eq("FRONT"), eq("PAPER_ONLY"), eq(ACTOR),
                    detail.capture());
            assertThat(detail.getValue())
                    .as("監査する人が読んで、画像が無いことが分かる一行にする")
                    .contains("画像は保存していません");
        }

        @Test
        @DisplayName("🔴 「紙が出た」とは書かない —— 分かっているのは複合機が受け付けたことだけ")
        void theDetailDoesNotClaimThePaperActuallyCameOut() {
            service.markPaperCopyOnly(7L, "FRONT", ACTOR);

            ArgumentCaptor<String> detail = ArgumentCaptor.forClass(String.class);
            verify(audit).record(eq(7L), eq(null), eq("FRONT"), eq("PAPER_ONLY"), eq(ACTOR),
                    detail.capture());
            // 代理の printed=true は IPP の Print-Job が成功した＝受け付けた、という意味しか
            // 持たない。受け付けた後の紙切れ・紙詰まりはこの経路に返ってこないので、
            // 「出した」と書くとファイルに紙が無いのに記録だけ在る状態を人が見抜けなくなる。
            assertThat(detail.getValue())
                    .as("受け付けた時点の記録だと分かること")
                    .contains("受け付けた");
            assertThat(detail.getValue())
                    .as("紙の実在は未確認だと分かること")
                    .contains("未確認");
        }

        @Test
        @DisplayName("画像を 1 バイトも書かない（この便に画像は存在しない）")
        void noImageRowIsWritten() {
            service.markPaperCopyOnly(7L, "FRONT", ACTOR);
            verify(jdbc, never()).queryForObject(contains("INSERT INTO customer_id_documents"),
                    eq(Long.class), any(Object[].class));
            verify(ocr, never()).scheduleAfterCommit(any(Long.class));
        }

        @Test
        @DisplayName("最初に写しを取った時刻は上書きしない（save と同じ規律）")
        void theFirstCopyTimestampIsPreserved() {
            service.markPaperCopyOnly(7L, "FRONT", ACTOR);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(), any(), any(), any());
            assertThat(sql.getValue())
                    .contains("id_document_copied_at IS NULL")
                    .as("この便は画像が無いので、種別を推測して書かない")
                    .doesNotContain("id_document_type");
        }

        @Test
        @DisplayName("居ない顧客なら 404（黙って標記だけ書かない）")
        void anUnknownCustomerIsRejected() {
            assertThatThrownBy(() -> service.markPaperCopyOnly(999L, "FRONT", ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            verify(audit, never()).record(eq(999L), any(), any(), eq("PAPER_ONLY"), any(), any());
        }
    }

    @Nested
    @DisplayName("取得と削除")
    class ReadingAndDeleting {

        @BeforeEach
        @SuppressWarnings("unchecked")
        void documentExists() {
            when(jdbc.query(contains("SELECT id FROM customer_id_documents"),
                    any(RowMapper.class), eq(7L), eq("FRONT"), org.mockito.ArgumentMatchers.isNull()))
                    .thenReturn(List.of(55L));
            // 画像の読み出しは自前の SQL（個人の写しは contact_id IS NULL を文に書くので引数は 2 つ）
            when(jdbc.query(contains("SELECT id FROM customer_id_documents"),
                    any(RowMapper.class), eq(7L), eq("FRONT")))
                    .thenReturn(List.of(55L));
        }

        @Test
        @DisplayName("監査を書いてから画像を読む（記録なしの閲覧を成立させない）")
        @SuppressWarnings("unchecked")
        void auditComesBeforeTheBytes() {
            when(jdbc.queryForObject(contains("image_bytes"), any(RowMapper.class), eq(55L)))
                    .thenReturn(new CustomerIdDocumentService.StoredImage("image/jpeg", "AAAA"));

            service.image(7L, "FRONT", ACTOR);

            var order = inOrder(audit, jdbc);
            order.verify(audit).record(eq(7L), eq(55L), eq("FRONT"), eq("VIEW"), eq(ACTOR), anyString());
            order.verify(jdbc).queryForObject(contains("image_bytes"), any(RowMapper.class), eq(55L));
        }

        @Test
        @DisplayName("削除しても顧客の「写し取得済み」標記は触らない")
        void deleteLeavesTheCopiedMarkAlone() {
            service.delete(7L, "FRONT", ACTOR);

            verify(jdbc).update(contains("DELETE FROM customer_id_documents"), eq(55L));
            verify(jdbc, never()).update(contains("UPDATE customers"), any(), any(), any(), any(), any());
        }

        @Test
        @DisplayName("写しが無ければ 404（画像も削除も同じ）")
        @SuppressWarnings("unchecked")
        void missingDocumentIsNotFound() {
            when(jdbc.query(contains("SELECT id FROM customer_id_documents"),
                    any(RowMapper.class), eq(7L), eq("BACK"), org.mockito.ArgumentMatchers.isNull()))
                    .thenReturn(List.of());

            assertThatThrownBy(() -> service.image(7L, "BACK", ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            assertThatThrownBy(() -> service.delete(7L, "BACK", ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        }
    }

    @Nested
    @DisplayName("OCR の反映")
    class ApplyingOcr {

        @BeforeEach
        void currentCustomer() {
            CustomerDTO current = new CustomerDTO();
            current.setName("旧テスト商店");
            current.setAddress("架空県架空市テスト1-2-3");
            current.setBirthDate(LocalDate.of(1970, 1, 1));
            current.setIdDocumentNo("999888777666");
            when(customerService.getById(7L)).thenReturn(current);
            // V96: 反映先は写しの行なので、行が在ることが前提。
            // 「行が無い便」は applyNeedsADocumentRow が上書きして空を返す
            when(jdbc.query(contains("SELECT id FROM customer_id_documents"),
                    org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.RowMapper<Long>>any(),
                    eq(7L), eq("FRONT"), org.mockito.ArgumentMatchers.isNull())).thenReturn(List.of(55L));
        }

        /* ═══ V77: 「人が見た」の印（待办一覧をゼロにできるようにする） ═══ */

        /**
         * 🔴 これが無いと待办一覧が<b>ゼロに到達できない</b>。琥珀の小札が永久に残り、
         * 「消えないことで介入感を作る」仕掛けが常時鳴る警報に化ける。
         */
        @Test
        @DisplayName("反映したら確認済みの印が付く（待办一覧から降りる）")
        void applyingAlsoMarksItReviewed() {
            service.applyOcr(7L, "FRONT", "新テスト商店", null, null, null, ACTOR);

            // V96 以降、反映は 2 文撃つ（証件セットへの UPDATE ＋ 確認済みの印）
            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc, org.mockito.Mockito.atLeastOnce()).update(sql.capture(), any(Object[].class));
            assertThat(String.join("\n", sql.getAllValues())).contains("ocr_reviewed_at = ?");
        }

        /**
         * 何度開いても<b>最初に見た時刻</b>を保つ。最後の時刻で上書きすると、
         * 「いつ確認したか」が事務処理の時刻に化ける。
         */
        @Test
        @DisplayName("確認の印は最初の時刻を保つ（IS NULL の条件を外さない）")
        void theReviewStampKeepsTheFirstTime() {
            service.applyOcr(7L, "FRONT", "新テスト商店", null, null, null, ACTOR);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc, org.mockito.Mockito.atLeastOnce()).update(sql.capture(), any(Object[].class));
            assertThat(String.join("\n", sql.getAllValues()))
                    .as("条件を外すと、開くたびに確認時刻が今へ書き換わる")
                    .contains("ocr_reviewed_at IS NULL");
        }

        @Test
        @DisplayName("「変更不要」でも確認済みになる（顧客マスタが既に正しい場合の唯一の出口）")
        void markReviewedStampsWithoutApplyingAnything() {
            when(jdbc.query(contains("SELECT id FROM customer_id_documents"),
                    org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.RowMapper<Long>>any(),
                    eq(7L), eq("FRONT"), org.mockito.ArgumentMatchers.isNull())).thenReturn(List.of(55L));

            service.markReviewed(7L, "FRONT", ACTOR);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(Object[].class));
            assertThat(sql.getValue()).contains("ocr_reviewed_at = ?");
            verify(audit).record(eq(7L), eq(55L), eq("FRONT"), eq("REVIEW"), any(), any());
            verify(customerService, never()).update(anyLong(), any());
            verify(customerService, never()).update(anyLong(), any(), any());
        }

        @Test
        @DisplayName("写しが無い顧客の「変更不要」は 404（印だけ付けない）")
        void markReviewedNeedsADocument() {
            when(jdbc.query(contains("SELECT id FROM customer_id_documents"),
                    org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.RowMapper<Long>>any(),
                    eq(7L), eq("FRONT"), org.mockito.ArgumentMatchers.isNull())).thenReturn(List.of());

            assertThatThrownBy(() -> service.markReviewed(7L, "FRONT", ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            verify(jdbc, never()).update(contains("ocr_reviewed_at"), any(Object[].class));
        }

        @Test
        @DisplayName("🔴 顧客主档へは 1 列も書かない（V96・証明書セットが社外へ出るのを止めた）")
        void doesNotTouchTheCustomerMaster() {
            service.applyOcr(7L, "FRONT", "証明書 次郎", "証明書県証明書市9-9", null, null, ACTOR);

            // ここが以前の漏れ: customers.name / address を書いていたため、
            // 証件に書かれた住所が仕入税額根拠 CSV の「住所」欄として税理士へ出ていた
            // ⚠️ 過載が 2 つある。片方だけ見ると、もう片方を呼ぶ実装で守衛が素通りする
            verify(customerService, never()).update(anyLong(), any());
            verify(customerService, never()).update(anyLong(), any(), any());
        }

        @Test
        @DisplayName("反映先は写しの行（証明書セット）")
        void writesToTheIdDocumentRow() {
            service.applyOcr(7L, "FRONT", "証明書 次郎", "証明書県証明書市9-9", null, null, ACTOR);

            ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
            verify(jdbc).update(contains("id_name = COALESCE"), args.capture());
            // 陽性対照: 値そのものが渡っている（SQL だけ見て空転しない）
            assertThat(args.getValue()).contains("証明書 次郎", "証明書県証明書市9-9");
        }

        @Test
        @DisplayName("片方だけ反映しても、もう片方は消えない（COALESCE で今の値を保つ）")
        void applyingOneFieldKeepsTheOther() {
            service.applyOcr(7L, "FRONT", null, "証明書県証明書市9-9", null, null, ACTOR);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
            // ⚠️ stampReviewed も同じ表を UPDATE するので、2 文とも捕まえてから選ぶ
            verify(jdbc, org.mockito.Mockito.atLeastOnce()).update(sql.capture(), args.capture());
            int i = sql.getAllValues().indexOf(sql.getAllValues().stream()
                    .filter(q -> q.contains("id_name = COALESCE")).findFirst().orElseThrow());
            String idSetSql = sql.getAllValues().get(i);
            Object[] idSetArgs = args.getAllValues().get(i);
            // 🔴 3 列まとめて書く形（旧 profileFieldsUpdate）に戻すと、
            //    1 つだけ反映したときに残りが黙って NULL になる
            assertThat(idSetSql).contains("COALESCE(?, id_name)");
            assertThat(idSetSql).contains("COALESCE(?, id_birth_date)");
            assertThat(idSetArgs[0]).as("氏名は渡していない＝今の値を保つ").isNull();
            assertThat(idSetArgs[1]).isEqualTo("証明書県証明書市9-9");
            // ⚠️ この便から反映は 2 文（証件セット＋確認済みの印）。上の verify は
            //    SET 句を含む方だけを掴むよう contains で絞ってある
        }

        @Test
        @DisplayName("証明書番号も写しの行へ（主档の id_document_no は触らない）")
        void documentNumberGoesToTheIdDocumentRow() {
            service.applyOcr(7L, "FRONT", null, null, null, "123456789012", ACTOR);

            ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
            verify(jdbc).update(contains("id_name = COALESCE"), args.capture());
            assertThat(args.getValue()).contains("123456789012");
            // ⚠️ 過載が 2 つある。片方だけ見ると、もう片方を呼ぶ実装で守衛が素通りする
            verify(customerService, never()).update(anyLong(), any());
            verify(customerService, never()).update(anyLong(), any(), any());
        }

        @Test
        @DisplayName("写しが無い顧客の反映は 404（書く行が無いのに「反映した」と言わない）")
        void applyNeedsADocumentRow() {
            when(jdbc.query(contains("SELECT id FROM customer_id_documents"),
                    org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.RowMapper<Long>>any(),
                    eq(7L), eq("FRONT"), org.mockito.ArgumentMatchers.isNull())).thenReturn(List.of());

            assertThatThrownBy(() -> service.applyOcr(7L, "FRONT", "証明書 次郎", null, null, null, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            verify(jdbc, never()).update(contains("UPDATE customer_id_documents SET"), any(Object[].class));
        }

        @Test
        @DisplayName("何も指定が無ければ 400（空の更新で監査だけ増やさない）")
        void nothingToApplyIsRejected() {
            assertThatThrownBy(() -> service.applyOcr(7L, "FRONT", null, null, null, null, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            verify(customerService, never()).update(any(), any(), any());
            verify(customerService, never()).update(any(), any());
        }

        @Test
        @DisplayName("反映した項目名を監査に残す（氏名・住所・生年月日のどれを書いたか）")
        void auditNamesTheAppliedFields() {
            service.applyOcr(7L, "FRONT", "新テスト商店", null, LocalDate.of(1985, 12, 24), null, ACTOR);

            ArgumentCaptor<String> detail = ArgumentCaptor.forClass(String.class);
            verify(audit).record(eq(7L), any(), eq("FRONT"), eq("OCR_APPLY"), eq(ACTOR), detail.capture());
            assertThat(detail.getValue()).contains("氏名").contains("生年月日");
        }

        @Test
        @DisplayName("証明書番号を反映したことも監査の detail に名前で残す")
        void auditNamesTheAppliedDocumentNumber() {
            service.applyOcr(7L, "FRONT", null, null, null, "123456789012", ACTOR);

            ArgumentCaptor<String> detail = ArgumentCaptor.forClass(String.class);
            verify(audit).record(eq(7L), any(), eq("FRONT"), eq("OCR_APPLY"), eq(ACTOR), detail.capture());
            assertThat(detail.getValue())
                    .as("番号そのものは監査に書かない — 書いたのが何かだけを残す")
                    .contains("証明書番号")
                    .doesNotContain("123456789012");
        }
    }

    @Nested
    @DisplayName("🔴 証明書を「申告として転記」する（裁定 14-2・V97）")
    class TranscribeAsDeclared {

        /** 証件セットを読ませる。{@code readIdSet} は RowCallbackHandler を使う。 */
        private void idSetIs(String name, String address, LocalDate birth) {
            org.mockito.Mockito.doAnswer(inv -> {
                org.springframework.jdbc.core.RowCallbackHandler h = inv.getArgument(1);
                java.sql.ResultSet rs = org.mockito.Mockito.mock(java.sql.ResultSet.class);
                when(rs.getString("side")).thenReturn("FRONT");
                when(rs.getString("id_name")).thenReturn(name);
                when(rs.getString("id_address")).thenReturn(address);
                when(rs.getObject("id_birth_date", LocalDate.class)).thenReturn(birth);
                when(rs.getString("doc_no")).thenReturn("999888777666");
                h.processRow(rs);
                return null;
            }).when(jdbc).query(contains("id_name, id_address"),
                    any(org.springframework.jdbc.core.RowCallbackHandler.class), eq(7L), isNull());   // 顧客本人の写し（BOARD #32）
        }

        @BeforeEach
        void currentCustomer() {
            CustomerDTO current = new CustomerDTO();
            current.setName("田中");
            current.setAddress(null);                       // ← まさに「住所未入力」の人
            current.setBirthDate(null);
            current.setIdDocumentNo("111111111111");
            when(customerService.getById(7L)).thenReturn(current);
        }

        /**
         * 🔴 これが V96 で開いた穴（証件を読んでも「住所未入力 N 人」が減らない）を
         * <b>合法に</b>塞ぐ唯一の道。無いと、operator は数字が動かないのを見て
         * 「スキャンが壊れた」と読む。
         */
        @Test
        @DisplayName("証明書の値が申告として顧客主档へ入る")
        void writesTheIdValuesIntoTheCustomerMaster() {
            idSetIs("田中 太郎", "証明書県証明書市9-9-9", LocalDate.of(1988, 8, 8));

            service.transcribeAsDeclared(7L, true, true, true, ACTOR);

            ArgumentCaptor<CustomerDTO> patch = ArgumentCaptor.forClass(CustomerDTO.class);
            // 転記は改名にもなる。誰が転記したかを留痕へ渡す（3 引数の過載）
            verify(customerService).update(eq(7L), patch.capture(), eq("テスト係員"));
            assertThat(patch.getValue().getName()).isEqualTo("田中 太郎");
            assertThat(patch.getValue().getAddress()).isEqualTo("証明書県証明書市9-9-9");
            assertThat(patch.getValue().getBirthDate()).isEqualTo(LocalDate.of(1988, 8, 8));
        }

        /**
         * 🔴 <b>OCR_APPLY と同じ語で残さない。</b>同じ値でも、機械が黙って書いたら漏洩、
         * 人が同意を取って書いたら申告 —— 後から見分けられないと裁定 14-2 が成立しない。
         */
        @Test
        @DisplayName("監査は TRANSCRIBE（OCR_APPLY と混ぜない）")
        void auditsWithItsOwnAction() {
            idSetIs("田中 太郎", "証明書県証明書市9-9-9", null);

            service.transcribeAsDeclared(7L, true, true, false, ACTOR);

            verify(audit).record(eq(7L), any(), any(), eq("TRANSCRIBE"), any(), any());
            verify(audit, never()).record(anyLong(), any(), any(), eq("OCR_APPLY"), any(), any());
        }

        /**
         * 🔴 呼び出し側は<b>真偽値しか送らない</b>。値を送れる形にすると、この端点が
         * 「証件に書かれていない住所を転記として主档へ書く口」になる。
         */
        @Test
        @DisplayName("採らなかった項目は今の値を保つ（まとめ書きで黙って消さない）")
        void unselectedFieldsKeepTheirCurrentValue() {
            CustomerDTO current = new CustomerDTO();
            current.setName("田中");
            current.setAddress("本人が打った住所");
            current.setBirthDate(LocalDate.of(1970, 1, 1));
            current.setIdDocumentNo("111111111111");
            when(customerService.getById(7L)).thenReturn(current);
            idSetIs("田中 太郎", "証明書県証明書市9-9-9", LocalDate.of(1988, 8, 8));

            // 生年月日<b>だけ</b>を採る
            service.transcribeAsDeclared(7L, false, false, true, ACTOR);

            ArgumentCaptor<CustomerDTO> patch = ArgumentCaptor.forClass(CustomerDTO.class);
            // 転記は改名にもなる。誰が転記したかを留痕へ渡す（3 引数の過載）
            verify(customerService).update(eq(7L), patch.capture(), eq("テスト係員"));
            assertThat(patch.getValue().getBirthDate()).isEqualTo(LocalDate.of(1988, 8, 8));
            assertThat(patch.getValue().getAddress())
                    .as("採っていない住所が NULL で潰れた（profileFieldsUpdate のまとめ書き）")
                    .isEqualTo("本人が打った住所");
            assertThat(patch.getValue().getName())
                    .as("採っていない氏名まで書き換えている")
                    .isNull();
        }

        @Test
        @DisplayName("証明書の読み取りが空なら 400（空の値で主档を潰さない）")
        void refusesWhenThereIsNothingToTranscribe() {
            idSetIs(null, null, null);

            assertThatThrownBy(() -> service.transcribeAsDeclared(7L, true, true, true, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            // ⚠️ 過載が 2 つある。片方だけ見ると、もう片方を呼ぶ実装で守衛が素通りする
            verify(customerService, never()).update(anyLong(), any());
            verify(customerService, never()).update(anyLong(), any(), any());
        }

        @Test
        @DisplayName("陰性対照: 1 項目も選ばなければ何も書かない")
        void selectingNothingWritesNothing() {
            idSetIs("田中 太郎", "証明書県証明書市9-9-9", LocalDate.of(1988, 8, 8));

            assertThatThrownBy(() -> service.transcribeAsDeclared(7L, false, false, false, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            // ⚠️ 過載が 2 つある。片方だけ見ると、もう片方を呼ぶ実装で守衛が素通りする
            verify(customerService, never()).update(anyLong(), any());
            verify(customerService, never()).update(anyLong(), any(), any());
        }
    }

    @Nested
    @DisplayName("状態")
    class Status {

        /**
         * 🔴 <b>琥珀の「要確認」を出す材料は、状態の応答にしか無い。</b>
         *
         * <p>V77 が {@code ocr_reviewed_at} を足したが読めるのは {@code getOcr} だけで、
         * 小札は面ごとに OCR を取りに行かない（一覧で毎回 2 往復することになる）。
         * ここで運ばないと、<b>人が確認したかどうかを画面が永久に知れない</b> ——
         * 「介入感は消えないことで作る」仕掛けが、降ろす手段の無い常時警報に化ける。</p>
         *
         * <p>⚠️ 選び忘れると本番では {@code getObject("ocr_reviewed_at")} が投げ、
         * <b>状態の照会そのものが 500</b>（＝伝票画面の小札が全滅）になる。</p>
         */
        @Test
        @DisplayName("状態の SQL は ocr_reviewed_at を選ぶ（選び忘れると状態照会ごと 500）")
        @SuppressWarnings("unchecked")
        void statusCarriesTheReviewMark() {
            when(jdbc.query(contains("FROM customers WHERE id = ?"), any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of(new CustomerIdDocumentService.CustomerMarkRow(
                            LocalDateTime.of(2026, 9, 3, 9, 0), "テスト係員", "運転免許証",
                            null, null, null, null, null, null)));
            when(jdbc.query(contains("FROM customer_id_documents WHERE customer_id = ?"),
                    any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of());

            service.status(7L);

            // ⚠️ 捕まえるのは<b>呼んだ後</b>。`when(...capture())` で広い matcher を後から
            //    重ねると、先に置いた顧客行の stub まで奪って別の場所で落ちる
            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc, atLeastOnce()).query(sql.capture(), any(RowMapper.class), eq(7L));

            assertThat(sql.getAllValues())
                    .as("面ごとの状態を引く SQL が確認印の列を運んでいる")
                    .anySatisfy(q -> assertThat(q).contains("ocr_reviewed_at"));
            // 陽性対照 —— 断言が空の集合に当たっていない
            assertThat(sql.getAllValues())
                    .anySatisfy(q -> assertThat(q).contains("FROM customer_id_documents"));
        }

        /**
         * 🔴 <b>顧客区分の推定は後端の 1 か所から出す。</b>
         *
         * <p>2026-09-05 に前端へ<b>3 つ目</b>の推定を書きかけた（1 つ目 =
         * {@code CustomerCategoryResolver}、2 つ目 = 前端の表示 {@code customerCategory.ts}）。
         * 放置すると同じ客が<b>伝票では法人・小札では未指定</b>になる ——
         * 「同じ判断が 2 か所にあって片方だけ直る」の典型。</p>
         *
         * <p>だから状態の応答が<b>推定（`customerCategory`）と人の上書き（`customerKind`）を
         * 別々の欄で</b>運ぶ。合成は画面が 1 か所でやる —— 後端で 1 欄に混ぜると、
         * 画面は「人が決めたのか機械が当てたのか」を区別できなくなる。</p>
         */
        @Test
        @DisplayName("状態は「推定した区分」と「人が上書きした区分」を別々に返す")
        @SuppressWarnings("unchecked")
        void statusCarriesBothTheGuessAndTheOverride() {
            when(jdbc.query(contains("FROM customers WHERE id = ?"), any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of(new CustomerIdDocumentService.CustomerMarkRow(
                            null, null, null, null, null, null,
                            "株式会社架空商店", null, "INDIVIDUAL")));
            when(jdbc.query(contains("FROM customer_id_documents WHERE customer_id = ?"),
                    any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of());

            CustomerIdDocumentService.IdDocumentStatus status = service.status(7L);

            assertThat(status.customerCategory())
                    .as("推定は既存の CustomerCategoryResolver が出す")
                    .isEqualTo("CORPORATE");
            assertThat(status.customerKind())
                    .as("人の上書きはそのまま。後端で合成しない")
                    .isEqualTo("INDIVIDUAL");
            assertThat(status.customerCategoryBasis()).isNotBlank();
            assertThat(status.customerCategoryCertain()).isTrue();
        }

        /**
         * ⚠️ 消去法の「個人」を断定と同じ顔にしない。実測では本番同等 8,932 件の
         * <b>9 割近く</b>がここに落ちる（`CustomerCategoryResolver` の Javadoc）。
         */
        @Test
        @DisplayName("消去法で個人になった顧客は certain=false で返る")
        @SuppressWarnings("unchecked")
        void eliminationIsNotCertain() {
            when(jdbc.query(contains("FROM customers WHERE id = ?"), any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of(new CustomerIdDocumentService.CustomerMarkRow(
                            null, null, null, null, null, null, "西田工業", null, null)));
            when(jdbc.query(contains("FROM customer_id_documents WHERE customer_id = ?"),
                    any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of());

            CustomerIdDocumentService.IdDocumentStatus status = service.status(7L);

            assertThat(status.customerCategory()).isEqualTo("INDIVIDUAL");
            assertThat(status.customerCategoryCertain()).isFalse();
            assertThat(status.customerKind()).isNull();
        }

        @Test
        @DisplayName("テストの受付で預かった写しは、印（is_test）を付けたまま顧客詳細へ渡る（2026-10-16）")
        @SuppressWarnings("unchecked")
        void aTestCopyCarriesItsMarkToTheScreen() throws Exception {
            when(jdbc.query(contains("FROM customers WHERE id = ?"), any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of(new CustomerIdDocumentService.CustomerMarkRow(
                            LocalDateTime.of(2026, 9, 3, 9, 0), "テスト係員", "運転免許証",
                            null, null, null, null, null, null)));
            java.util.concurrent.atomic.AtomicReference<String> sql = new java.util.concurrent.atomic.AtomicReference<>();
            java.util.concurrent.atomic.AtomicReference<RowMapper<CustomerIdDocumentService.SideStatus>> mapper =
                    new java.util.concurrent.atomic.AtomicReference<>();
            when(jdbc.query(contains("FROM customer_id_documents WHERE customer_id = ?"),
                    any(RowMapper.class), eq(7L))).thenAnswer(inv -> {
                        sql.set(inv.getArgument(0));
                        mapper.set(inv.getArgument(1));
                        return List.of();
                    });

            service.status(7L);

            assertThat(sql.get()).contains("is_test");
            java.sql.ResultSet rs = org.mockito.Mockito.mock(java.sql.ResultSet.class);
            when(rs.getString("side")).thenReturn("FRONT");
            when(rs.getBoolean("is_test")).thenReturn(true);
            assertThat(mapper.get().mapRow(rs, 0).test()).isTrue();
            when(rs.getBoolean("is_test")).thenReturn(false);
            assertThat(mapper.get().mapRow(rs, 0).test()).isFalse();
        }

        @Test
        @DisplayName("見た時刻はそのまま画面へ渡る（伏せない・丸めない）")
        @SuppressWarnings("unchecked")
        void theReviewMarkReachesTheScreen() {
            when(jdbc.query(contains("FROM customers WHERE id = ?"), any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of(new CustomerIdDocumentService.CustomerMarkRow(
                            LocalDateTime.of(2026, 9, 3, 9, 0), "テスト係員", "運転免許証",
                            null, null, null, null, null, null)));
            when(jdbc.query(contains("FROM customer_id_documents WHERE customer_id = ?"),
                    any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of(new CustomerIdDocumentService.SideStatus(
                            "FRONT", true, "●●●●9012", null, "DONE",
                            LocalDateTime.of(2026, 9, 4, 18, 30),
                            LocalDateTime.of(2026, 9, 3, 9, 0), "テスト係員", false)));

            assertThat(service.status(7L).sides()).singleElement()
                    .satisfies(side -> assertThat(side.ocrReviewedAt())
                            .isEqualTo(LocalDateTime.of(2026, 9, 4, 18, 30)));
        }

        @Test
        @DisplayName("証明書番号は伏せ字でしか出さない")
        @SuppressWarnings("unchecked")
        void docNumberIsAlwaysMasked() {
            when(jdbc.query(contains("FROM customers WHERE id = ?"), any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of(new CustomerIdDocumentService.CustomerMarkRow(
                            LocalDateTime.of(2026, 9, 3, 9, 0), "テスト係員", "運転免許証",
                            null, null, "999888777666", null, null, null)));
            when(jdbc.query(contains("FROM customer_id_documents WHERE customer_id = ?"),
                    any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of(new CustomerIdDocumentService.SideStatus(
                            "FRONT", true, "●●●●9012", null, "DONE", null,
                            LocalDateTime.of(2026, 9, 3, 9, 0), "テスト係員", false)));

            CustomerIdDocumentService.IdDocumentStatus status = service.status(7L);

            assertThat(status.copied()).isTrue();
            assertThat(status.sides()).singleElement()
                    .satisfies(side -> assertThat(side.docNoMasked())
                            .as("写し 1 枚ごとの番号は今までどおり伏せる")
                            .startsWith("●●●●"));
        }

        @Test
        @DisplayName("🔴 状態が載せるのは<b>証明書セット</b>（主档の申告値ではない・V96）")
        void statusCarriesTheIdDocumentValues() {
            // ⚠️ 申告値と証件値を<b>わざと違う値</b>にする。同じにすると、
            //    どちらを読んでいても断言が通ってしまい、守りが空転する
            when(jdbc.query(contains("FROM customers WHERE id = ?"), any(RowMapper.class), eq(7L)))
                    .thenReturn(List.of(new CustomerIdDocumentService.CustomerMarkRow(
                            LocalDateTime.of(2026, 9, 3, 9, 0), "テスト係員", "運転免許証",
                            "申告県申告市1-1-1", LocalDate.of(1970, 1, 1), "111111111111",
                            null, null, null)));
            when(jdbc.query(contains("FROM customer_id_documents WHERE customer_id = ?"),
                    any(RowMapper.class), eq(7L))).thenReturn(List.of());
            // 証件セットの読み出し（readIdSet）は RowCallbackHandler を使う
            org.mockito.Mockito.doAnswer(inv -> {
                org.springframework.jdbc.core.RowCallbackHandler h = inv.getArgument(1);
                java.sql.ResultSet rs = org.mockito.Mockito.mock(java.sql.ResultSet.class);
                when(rs.getString("side")).thenReturn("FRONT");
                when(rs.getString("id_name")).thenReturn("証明書 次郎");
                when(rs.getString("id_address")).thenReturn("証明書県証明書市9-9-9");
                when(rs.getObject("id_birth_date", LocalDate.class)).thenReturn(LocalDate.of(1988, 8, 8));
                when(rs.getString("doc_no")).thenReturn("999888777666");
                h.processRow(rs);
                return null;
            }).when(jdbc).query(contains("id_name, id_address"),
                    any(org.springframework.jdbc.core.RowCallbackHandler.class), eq(7L), isNull());   // 顧客本人の写し（BOARD #32）

            CustomerIdDocumentService.IdDocumentStatus status = service.status(7L);

            assertThat(status.address())
                    .as("証明書に書かれた住所。主档の申告住所ではない")
                    .isEqualTo("証明書県証明書市9-9-9");
            assertThat(status.birthDate()).isEqualTo(LocalDate.of(1988, 8, 8));
            assertThat(status.idDocumentNo())
                    .as("画面は読み取った番号と<b>証明書セットの今の値</b>を比べて「上書きになる」を出す")
                    .isEqualTo("999888777666");
            assertThat(status.documentName())
                    .as("転記（TRANSCRIBE）が主档へ写す証明書の氏名そのもの（開単の保存後の「替える」が先に見せる・2026-09-26）")
                    .isEqualTo("証明書 次郎");
            // 🔴 陰性対照: 申告側の値が漏れ出していないこと
            assertThat(status.address()).isNotEqualTo("申告県申告市1-1-1");
            assertThat(status.idDocumentNo()).isNotEqualTo("111111111111");
        }

        @Test
        @DisplayName("居ない顧客は 404")
        @SuppressWarnings("unchecked")
        void unknownCustomerIsNotFound() {
            when(jdbc.query(contains("FROM customers WHERE id = ?"), any(RowMapper.class), eq(99L)))
                    .thenReturn(List.of());
            assertThatThrownBy(() -> service.status(99L))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        }
    }
}
