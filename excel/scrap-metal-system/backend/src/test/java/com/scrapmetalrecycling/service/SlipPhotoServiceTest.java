package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Slip;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 伝票写真の門番。ここで固定しているのは SQL ではなく<b>制御の流れ</b> ——
 * 「作廃なら DB を一度も触らない」「ADMIN でなければ消せない」
 * 「0 行しか消えなかったら黙って成功と言わない」の 3 つが要点。
 *
 * <p>3 つ目は {@code CustomerPhotoClearTest} が記録した本番バグと
 * <b>利用者から見た症状が同じ</b>になる経路（画面は「削除しました」と言うのに残る）。
 * 機構は違う（あちらは MyBatis の null 落ち、こちらは 0 行 DELETE）が、
 * 見え方が同じなら同じように追跡不能なので同じだけ守る。</p>
 */
class SlipPhotoServiceTest {

    // ⚠️ Mockito 5 で varargs の照合が変わった: any() は可変長引数を
    //    **1 個だけ**照合する。個数が 1 でない呼び出しは any(Object[].class) で
    //    配列ごと受けること。any() のままだとスタブが当たらず、
    //    「4 枚まで」の分岐に落ちて別の失敗に化ける（実際に一度踏んだ）。

    private JdbcTemplate jdbc;
    private SlipService slipService;
    private SlipAuditService slipAuditService;
    private SlipPhotoService service;

    private final CurrentActor admin = new CurrentActor(5L, "makoto", "誠", "ADMIN", Set.of());
    private final CurrentActor operator = new CurrentActor(9L, "tanaka", "田中", "OPERATOR", Set.of());

    /** 1x1 の中身は問わない。形（mime とサイズ）だけが門の対象 */
    private static final String TINY = Base64.getEncoder().encodeToString(new byte[]{1, 2, 3});

    private Slip slip;

    @BeforeEach
    void setUp() {
        jdbc = Mockito.mock(JdbcTemplate.class);
        slipService = Mockito.mock(SlipService.class);
        slipAuditService = Mockito.mock(SlipAuditService.class);
        service = new SlipPhotoService(jdbc, slipService, slipAuditService);

        slip = new Slip();
        slip.setId(101L);
        slip.setSlipNo(51969);
        slip.setStatus("PRINTED");
        when(slipService.assertPhotoMutable(101L)).thenReturn(slip);
    }

    /** 追加が最後まで通るための最小の下ごしらえ（空き位置と採番された id） */
    private void stubHappyInsert(int position) {
        when(jdbc.queryForObject(contains("MIN(g)"), eq(Integer.class), any(Object[].class))).thenReturn(position);
        when(jdbc.queryForObject(contains("INSERT INTO slip_photos"), eq(Long.class), any(Object[].class)))
                .thenReturn(77L);
        when(jdbc.queryForObject(contains("SELECT COUNT(*)"), eq(Integer.class), any(Object[].class)))
                .thenReturn(position);
    }

    private SlipPhotoService.SaveResult add(CurrentActor actor) {
        return service.add(101L, "image/jpeg", TINY, "image/jpeg", TINY, actor);
    }

    // ========== 作廃 ==========

    @Test
    @DisplayName("作廃伝票には 1 バイトも書かない — DB を一度も触らずに止まる")
    void voidedSlipIsRejectedBeforeTouchingTheDatabase() {
        when(slipService.assertPhotoMutable(101L))
                .thenThrow(new IllegalStateException("伝票No.51969 は作廃済みのため写真を変更できません。"));

        assertThatThrownBy(() -> add(admin))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("写真")
                // assertPrintable を流用していたら「印刷できません」が出る。
                // カメラを押した人に印刷の話をしないこと（この門番を分けた理由そのもの）
                .hasMessageNotContaining("印刷");

        verifyNoInteractions(jdbc);
        verifyNoInteractions(slipAuditService);
    }

    @Test
    @DisplayName("作廃伝票からは消せもしない（削除も同じ門を通る）")
    void voidedSlipCannotHavePhotosDeleted() {
        when(slipService.assertPhotoMutable(101L))
                .thenThrow(new IllegalStateException("伝票No.51969 は作廃済みのため写真を変更できません。"));

        assertThatThrownBy(() -> service.delete(101L, 7L, admin))
                .isInstanceOf(IllegalStateException.class);

        verify(jdbc, never()).update(anyString(), any(), any());
    }

    // ========== 形の門 ==========

    @Test
    @DisplayName("JPEG / PNG / WebP 以外は 400。DB には触らない")
    void unsupportedMimeIsRejected() {
        assertThatThrownBy(() -> service.add(101L, "image/gif", TINY, "image/jpeg", TINY, admin))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("JPEG");
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("原図が 1MB を超えたら 400（画面側の自動圧縮を案内する文言）")
    void oversizedOriginalIsRejected() {
        String tooBig = Base64.getEncoder().encodeToString(new byte[1_048_577]);
        assertThatThrownBy(() -> service.add(101L, "image/jpeg", tooBig, "image/jpeg", TINY, admin))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("1MB");
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("サムネが 24KB を超えたら 400 — 一覧 100 行ぶんの転送量を守っている値")
    void oversizedThumbIsRejected() {
        String fatThumb = Base64.getEncoder().encodeToString(new byte[24_577]);
        assertThatThrownBy(() -> service.add(101L, "image/jpeg", TINY, "image/jpeg", fatThumb, admin))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("サムネイル");
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("読めない base64 は 400（例外の中身を利用者に見せない）")
    void undecodableBase64IsRejected() {
        assertThatThrownBy(() -> service.add(101L, "image/jpeg", "!!!not base64!!!",
                "image/jpeg", TINY, admin))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("読み取れませんでした");
        verifyNoInteractions(jdbc);
    }

    // ========== 枚数 ==========

    @Test
    @DisplayName("5 枚目は 409。INSERT は 1 回も発行しない")
    void fifthPhotoIsRejected() {
        // 空き位置が無い = MIN(g) が NULL
        when(jdbc.queryForObject(contains("MIN(g)"), eq(Integer.class), any(Object[].class))).thenReturn(null);

        assertThatThrownBy(() -> add(admin))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("4 枚まで");

        verify(jdbc, never()).queryForObject(contains("INSERT INTO slip_photos"), eq(Long.class), any(Object[].class));
        verifyNoInteractions(slipAuditService);
    }

    @Test
    @DisplayName("同じ写真の再送は配額を食わない（弱電波でのダブルタップ）")
    void resendingTheSamePhotoDoesNotConsumeASlot() {
        when(jdbc.query(contains("AND sha256=?"), any(org.springframework.jdbc.core.RowMapper.class),
                any(Object[].class))).thenReturn(List.of(new SlipPhotoService.SaveResult(42L, 2, 0)));
        when(jdbc.queryForObject(contains("SELECT COUNT(*)"), eq(Integer.class), any(Object[].class))).thenReturn(2);

        SlipPhotoService.SaveResult result = add(admin);

        assertThat(result.id()).isEqualTo(42L);
        assertThat(result.position()).isEqualTo(2);
        verify(jdbc, never()).queryForObject(contains("INSERT INTO slip_photos"), eq(Long.class), any(Object[].class));
    }

    // ========== 追加の正常系 ==========

    @Test
    @DisplayName("追加はログインしていれば誰でもできる（現場で撮るのが仕事なので締め出さない）")
    void operatorCanAddPhotos() {
        stubHappyInsert(1);
        SlipPhotoService.SaveResult result = add(operator);
        assertThat(result.position()).isEqualTo(1);
        assertThat(result.count()).isEqualTo(1);
    }

    @Test
    @DisplayName("追加は伝票の経過に PHOTO_ADD として残る（撮った人の名前つき）")
    void addWritesAudit() {
        stubHappyInsert(1);
        add(operator);
        verify(slipAuditService).logAction(eq(slip), eq("PHOTO_ADD"), isNull(), eq("田中"));
    }

    @Test
    @DisplayName("空き位置は伝票行のロック下で選ぶ（2 台同時でも同じ position を掴まない）")
    void positionIsChosenUnderARowLock() {
        stubHappyInsert(3);
        add(admin);
        verify(jdbc).query(contains("FROM slips WHERE id=? FOR UPDATE"),
                any(org.springframework.jdbc.core.RowMapper.class), any(Object[].class));
    }

    // ========== 削除 ==========

    @Test
    @DisplayName("ADMIN でなければ消せない — @RequireRole だけに頼らず DB の事実でも問い直す")
    void deleteByNonAdminIsRejected() {
        assertThatThrownBy(() -> service.delete(101L, 7L, operator))
                .isInstanceOf(ForbiddenOperationException.class)
                .hasMessageContaining("ADMIN");
        verify(jdbc, never()).update(anyString(), any(), any());
        verifyNoInteractions(slipAuditService);
    }

    @Test
    @DisplayName("0 行しか消えなかったら 404。黙って 204 を返さない")
    void deleteAffectingZeroRowsIsNotSilentSuccess() {
        // jdbc.update の既定値が 0 = 「対象が居なかった」
        assertThatThrownBy(() -> service.delete(101L, 7L, admin))
                .isInstanceOf(ResourceNotFoundException.class)
                .hasMessageContaining("削除する写真がありません");
        // 消えていないのに監査に「消した」と書かない
        verifyNoInteractions(slipAuditService);
    }

    @Test
    @DisplayName("削除は伝票の経過に PHOTO_DELETE として残る")
    void deleteWritesAudit() {
        when(jdbc.update(contains("DELETE FROM slip_photos"), eq(7L), eq(101L))).thenReturn(1);
        when(jdbc.queryForObject(contains("SELECT COUNT(*)"), eq(Integer.class), any(Object[].class))).thenReturn(0);

        int remaining = service.delete(101L, 7L, admin);

        assertThat(remaining).isZero();
        verify(slipAuditService).logAction(eq(slip), eq("PHOTO_DELETE"), isNull(), eq("誠"));
    }

    @Test
    @DisplayName("削除は伝票 ID も条件に入れる（他の伝票の写真を巻き込まない）")
    void deleteIsScopedToTheOwningSlip() {
        when(jdbc.update(contains("DELETE FROM slip_photos"), eq(7L), eq(101L))).thenReturn(1);
        service.delete(101L, 7L, admin);
        verify(jdbc).update(contains("WHERE id=? AND slip_id=?"), eq(7L), eq(101L));
    }

    // ========== 一覧のサムネ ==========

    @Test
    @DisplayName("一括サムネは 100 件まで（= 最大ページサイズ）")
    void thumbLookupRejectsMoreThanOneHundredIds() {
        List<Long> tooMany = Stream.iterate(1L, n -> n + 1).limit(101).collect(Collectors.toList());
        assertThatThrownBy(() -> service.thumbs(tooMany))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("100");
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("空の一括サムネは DB を叩かない（一覧が 0 件の日に無駄打ちしない）")
    void emptyThumbLookupDoesNotHitTheDatabase() {
        assertThat(service.thumbs(List.of())).isEmpty();
        assertThat(service.thumbs(null)).isEmpty();
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("一括サムネは原図バイトに触らない（1 ページ 100 行で数 MB になる）")
    void thumbLookupNeverReadsOriginalBytes() {
        service.thumbs(List.of(1L, 2L));
        verify(jdbc).query(contains("thumb_bytes"),
                any(org.springframework.jdbc.core.RowMapper.class), any(Object[].class));
        verify(jdbc, never()).query(contains("image_bytes"),
                any(org.springframework.jdbc.core.RowMapper.class), any(Object[].class));
    }
}
