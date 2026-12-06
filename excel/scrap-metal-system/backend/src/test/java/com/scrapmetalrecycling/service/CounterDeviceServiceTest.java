package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** カウンター受付端末の登録簿と資格照合（V93）。 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("カウンター受付端末の資格（V93）")
class CounterDeviceServiceTest {

    @Mock private JdbcTemplate jdbc;

    private static final UUID ID = UUID.fromString("11111111-1111-1111-1111-111111111111");

    /** ⚠️ 可変引数は any(Object[].class) で受ける（memory: mockito5-varargs-any-matches-one）。 */
    @BeforeEach
    void updatesSucceedByDefault() {
        when(jdbc.update(anyString(), any(Object[].class))).thenReturn(1);
    }

    private CounterDeviceService service(String pepper) {
        return new CounterDeviceService(jdbc, new CounterCodeHasher(pepper));
    }

    /**
     * 照合の 1 行を返させる。{@code hash} が DB に入っている値。
     *
     * <p>⚠️ <b>{@code List.of(new Object[]{...})} と書いてはいけない</b> ——
     * 可変引数の overload が選ばれて<b>配列が 6 要素へ平らに展開される</b>ので、
     * サービスが {@code getFirst()} で受け取るのは行ではなく最初の 1 要素になり
     * {@code UUID cannot be cast to Object[]} で落ちる。しかも
     * {@code List.of} は null 要素を NPE で弾くので、期限が NULL の行を作ろうとすると
     * <b>その場で別の例外</b>になり、根本原因が見えにくい（実際にこの 2 症状を同時に踏んだ）。</p>
     */
    private void deviceRow(String salt, String hash, LocalDateTime expiresAt) {
        // V123: 照合は開いている回に属する端末だけ（JOIN counter_shifts）
        when(jdbc.query(contains("WHERE d.code_lookup = ?"),
                any(RowMapper.class), any(Object[].class)))
                .thenReturn(java.util.Collections.singletonList(
                        new Object[]{ID, "受付①", "PRIMARY", salt, hash, expiresAt}));
    }

    @Nested
    @DisplayName("🔴 pepper が無ければ弱い資格を 1 つも作らせない")
    class FailClosedOnPepper {

        @Test
        @DisplayName("未設定でも後端は起動する（まだ誰も使っていない機能で業務を止めない）")
        void startupSurvivesWithoutPepper() {
            org.assertj.core.api.Assertions.assertThatCode(() -> new CounterCodeHasher(""))
                    .doesNotThrowAnyException();
            assertThat(new CounterCodeHasher("").isConfigured()).isFalse();
        }

        @Test
        @DisplayName("未設定で端末を登録しようとしたら、その場で断る")
        void issueIsRefusedWithoutPepper() {
            assertThatThrownBy(() -> service("").issue("受付①", "PRIMARY", "makoto"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("APP_COUNTER_CODE_PEPPER");

            verify(jdbc, never()).update(contains("INSERT INTO counter_devices"), any(Object[].class));
        }

        @Test
        @DisplayName("未設定なら照合も通らない（発行できていない以上、通る行も存在しない）")
        void verifyFailsWithoutPepper() {
            assertThat(service("").verify("a".repeat(64))).isEmpty();
        }
    }

    @Nested
    @DisplayName("引くための値と照合するための値を分ける（V45 の教訓）")
    class LookupAndVerifierAreSeparate {

        @Test
        @DisplayName("索引に当たっただけでは通さない —— salt 付きの照合が 2 段目")
        void indexHitAloneIsNotEnough() {
            CounterCodeHasher hasher = new CounterCodeHasher("pep");
            String code = "c".repeat(64);
            // 索引は当たる（lookup は pepper だけ）が、保存されている verifier が別物
            deviceRow("salt-of-another-row", hasher.verifier(code, "the-real-salt"), null);

            assertThat(service("pep").verify(code))
                    .as("行ごとの salt が効くのは 2 段目。ここが素通りするなら salt の意味が無い")
                    .isEmpty();
        }

        @Test
        @DisplayName("salt が合っていれば通る")
        void correctSaltPasses() {
            CounterCodeHasher hasher = new CounterCodeHasher("pep");
            String code = "c".repeat(64);
            String salt = hasher.newSalt();
            deviceRow(salt, hasher.verifier(code, salt), null);

            assertThat(service("pep").verify(code)).isPresent()
                    .get().extracting(CounterDeviceService.VerifiedDevice::id).isEqualTo(ID);
        }

        @Test
        @DisplayName("CHAR(n) の空白詰めで落ちない（回読は右詰めで返る — 既知の罠）")
        void paddedCharColumnsStillMatch() {
            CounterCodeHasher hasher = new CounterCodeHasher("pep");
            String code = "c".repeat(64);
            String salt = hasher.newSalt();
            // DB から返る形を再現: CHAR 列は空白で埋まって返る
            deviceRow(salt + "   ", hasher.verifier(code, salt) + "      ", null);

            assertThat(service("pep").verify(code))
                    .as("trim しないと本番でだけ全端末が 401 になる（単体では気づけない）")
                    .isPresent();
        }

        @Test
        @DisplayName("lookup と verifier は別の値（同じなら 2 段に分けた意味が無い）")
        void theTwoHashesDiffer() {
            CounterCodeHasher hasher = new CounterCodeHasher("pep");
            String code = "c".repeat(64);
            String salt = hasher.newSalt();
            assertThat(hasher.lookup(code)).isNotEqualTo(hasher.verifier(code, salt));
        }

        @Test
        @DisplayName("違う salt は違う verifier を作る")
        void saltChangesTheVerifier() {
            CounterCodeHasher hasher = new CounterCodeHasher("pep");
            String code = "c".repeat(64);
            assertThat(hasher.verifier(code, "salt-a")).isNotEqualTo(hasher.verifier(code, "salt-b"));
        }
    }

    @Nested
    @DisplayName("失効の扱い")
    class Expiry {

        @Test
        @DisplayName("当日限りの合鍵は日を跨いだら通らない（裁定 67-1②）")
        void dayPassExpires() {
            CounterCodeHasher hasher = new CounterCodeHasher("pep");
            String code = "c".repeat(64);
            String salt = hasher.newSalt();
            deviceRow(salt, hasher.verifier(code, salt), LocalDateTime.now().minusMinutes(1));

            assertThat(service("pep").verify(code)).isEmpty();
        }

        @Test
        @DisplayName("期限が NULL（長期資格）は通る")
        void longLivedCredentialHasNoExpiry() {
            CounterCodeHasher hasher = new CounterCodeHasher("pep");
            String code = "c".repeat(64);
            String salt = hasher.newSalt();
            deviceRow(salt, hasher.verifier(code, salt), null);

            assertThat(service("pep").verify(code)).isPresent();
        }

        @Test
        @DisplayName("無効化済みは索引から引かない（SQL に status = 'ACTIVE' が要る）")
        void revokedRowsAreNotEvenFetched() {
            CounterCodeHasher hasher = new CounterCodeHasher("pep");
            when(jdbc.query(contains("code_lookup = ?"), any(RowMapper.class), any(Object[].class)))
                    .thenReturn(List.of());

            service("pep").verify("c".repeat(64));

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).query(sql.capture(), any(RowMapper.class), any(Object[].class));
            assertThat(sql.getValue()).contains("status = 'ACTIVE'");
        }
    }

    @Nested
    @DisplayName("発行と無効化")
    class IssueAndRevoke {

        @Test
        @DisplayName("当日限りは期限を必ず持つ（表の CHECK と同じ不変条件）")
        void dayPassAlwaysGetsAnExpiry() {
            CounterDeviceService.IssuedDevice issued =
                    service("pep").issue("当日", "DAY_PASS", "makoto");
            assertThat(issued.device().expiresAt()).isNotNull();
            assertThat(issued.plainCode()).hasSize(64);
        }

        @Test
        @DisplayName("長期資格は期限を持たない")
        void longLivedHasNoExpiry() {
            assertThat(service("pep").issue("受付①", "PRIMARY", "makoto").device().expiresAt()).isNull();
        }

        @Test
        @DisplayName("平文のコードは DB へ 1 文字も書かない")
        void thePlainCodeNeverReachesTheDatabase() {
            CounterDeviceService.IssuedDevice issued =
                    service("pep").issue("受付①", "PRIMARY", "makoto");

            // ⚠️ 可変引数を丸ごと受けるので ArgumentCaptor<Object[]>。
            //    forClass(Object.class) だと「引数 1 個」の照合になり、9 個の実呼び出しに当たらない
            ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
            verify(jdbc).update(anyString(), args.capture());
            assertThat(args.getValue())
                    .as("保存するのは lookup と verifier だけ。失くしたら再発行が正しい")
                    .doesNotContain(issued.plainCode());
        }

        @Test
        @DisplayName("知らない種別は拒む・名前が空も拒む・発行者不明も拒む")
        void badInputIsRejected() {
            assertThatThrownBy(() -> service("pep").issue("受付①", "TABLET", "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> service("pep").issue("  ", "PRIMARY", "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> service("pep").issue("受付①", "PRIMARY", null))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("無効化は 1 台だけに当たる（裁定 63-4: 丸ごとではなく 1 台ずつ）")
        void revokeTargetsOneDevice() {
            service("pep").revoke(ID, "makoto");

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(Object[].class));
            assertThat(sql.getValue()).contains("WHERE id = ?").contains("status = 'ACTIVE'");
            assertThat(sql.getValue()).contains("revoked_at").contains("revoked_by");
        }

        @Test
        @DisplayName("無効化した人が分からない保存は拒む（2 列は必ず対で入る）")
        void revokeNeedsAnActor() {
            assertThatThrownBy(() -> service("pep").revoke(ID, " "))
                    .isInstanceOf(IllegalArgumentException.class);
            verify(jdbc, never()).update(contains("UPDATE counter_devices"), any(Object[].class));
        }
    }
}
