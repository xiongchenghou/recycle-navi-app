package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.AuthDTO;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.OperatorDeletionService;
import com.scrapmetalrecycling.service.OperatorProfileService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * アカウント作成時刻を<b>アプリ側で入れる</b>ことを固定する（DB の DEFAULT に任せない）。
 *
 * <h2>本番で実測して見つけた食い違い</h2>
 * <p>RDS も EC2 も <b>UTC</b> で動いているが、JVM は <b>Asia/Tokyo</b>。
 * したがって:</p>
 * <ul>
 *   <li>アプリが書く時刻（{@code LocalDateTime.now()}）= <b>JST の壁時計</b></li>
 *   <li>DB の {@code DEFAULT CURRENT_TIMESTAMP} が書く時刻 = <b>UTC の壁時計</b></li>
 * </ul>
 * <p>列の型はどちらも {@code TIMESTAMP}（時区を持たない）なので、
 * <b>同じ瞬間なのに 9 時間ずれた値が同じ表に同居する</b>。実測した本番の行:</p>
 * <pre>
 * qaadmin | created_at 10:49（DB の DEFAULT = UTC）| last_login_at 19:50（アプリ = JST）
 * </pre>
 * <p>実際には 1 分差の出来事が、帳簿の上では 9 時間差に見える。
 * 朝 8 時に作ったアカウントは<b>前日の 23 時</b>と表示される。</p>
 *
 * <p>直し方は「アプリ側で入れる」——このリポジトリの他の時刻列（{@code last_login_at} 等）と
 * 同じ流儀に揃える。移行の DEFAULT は VBA 等アプリを通らない経路の保険として残す。</p>
 *
 * <p>⚠️ これは<b>この画面だけの話ではない</b>: {@code DEFAULT CURRENT_TIMESTAMP} は
 * 全移行に 71 箇所ある。アプリが値を入れずに INSERT している経路はすべて同じズレを持つ。
 * 本件はその一例で、横展開の調査は別途。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("操作員作成: created_at はアプリ側で入れる（DB の DEFAULT = UTC に任せない）")
class OperatorCreatedAtTimezoneTest {

    @Mock private OperatorMapper operatorMapper;
    @Mock private AuthService authService;
    @Mock private OperatorDeletionService deletionService;
    @Mock private OperatorProfileService profileService;
    // V222〔仮番〕: 変更の記録・人ごとの世代・ログインの記録（裁定 305〔仮番〕）
    @Mock private com.scrapmetalrecycling.service.OperatorChangeEventService changeEvents;
    @Mock private com.scrapmetalrecycling.service.OperatorSessionService sessionService;
    @Mock private com.scrapmetalrecycling.service.OperatorLoginEventService loginEvents;
    @Mock private com.scrapmetalrecycling.service.OperatorRecordsQueryService records;
    @Mock private com.scrapmetalrecycling.service.OperatorAccountWriteService accountWrites;
    @Mock private com.scrapmetalrecycling.service.LoginLockService loginLockService;
    @Mock private com.scrapmetalrecycling.mapper.OperatorCapabilityMapper capabilityMapper;
    @Mock private com.scrapmetalrecycling.service.CurrentActorService currentActorService;
    @Mock private jakarta.servlet.http.HttpServletRequest request;

    @InjectMocks private OperatorController controller;

    @Test
    @DisplayName("新規作成時に created_at が入る — 入れないと DB の DEFAULT(UTC) が書いて 9 時間ずれる")
    void createdAtIsSetByApplication() {
        when(operatorMapper.selectList(any())).thenReturn(List.of());
        when(authService.hashPassword(any())).thenReturn("hashed");
        // insert は採番して返す（実際の MyBatis Plus と同じく id を書き戻す）
        org.mockito.Mockito.doAnswer(inv -> {
            inv.getArgument(0, Operator.class).setId(99L);
            return 1;
        }).when(operatorMapper).insert(any(Operator.class));

        AuthDTO.CreateOperatorRequest req = new AuthDTO.CreateOperatorRequest();
        req.setName("山田 太郎");
        req.setLoginCode("yamada");
        req.setPassword("temp123456");
        req.setRole("OPERATOR");

        LocalDateTime before = LocalDateTime.now();
        controller.createOperator(req, request);
        LocalDateTime after = LocalDateTime.now();

        ArgumentCaptor<Operator> saved = ArgumentCaptor.forClass(Operator.class);
        org.mockito.Mockito.verify(operatorMapper).insert(saved.capture());

        LocalDateTime createdAt = saved.getValue().getCreatedAt();
        assertThat(createdAt)
                .as("createdAt が null だと DB の DEFAULT CURRENT_TIMESTAMP(UTC) が書き、"
                        + "アプリが書く last_login_at(JST) と 9 時間ずれる")
                .isNotNull();

        assertThat(createdAt)
                .as("JVM の時区(Asia/Tokyo)の壁時計であること。UTC で入ると過去の時刻に見える")
                .isBetween(before.minusSeconds(1), after.plusSeconds(1));
    }

    @Test
    @DisplayName("created_at は last_login_at と同じ時間基準 — 並べて表示しても矛盾しない")
    void createdAtSharesClockWithOtherTimestamps() {
        when(operatorMapper.selectList(any())).thenReturn(List.of());
        when(authService.hashPassword(any())).thenReturn("hashed");
        // insert は採番して返す（実際の MyBatis Plus と同じく id を書き戻す）
        org.mockito.Mockito.doAnswer(inv -> {
            inv.getArgument(0, Operator.class).setId(99L);
            return 1;
        }).when(operatorMapper).insert(any(Operator.class));

        AuthDTO.CreateOperatorRequest req = new AuthDTO.CreateOperatorRequest();
        req.setName("鈴木 花子");
        req.setLoginCode("suzuki");
        req.setPassword("temp123456");

        controller.createOperator(req, request);

        ArgumentCaptor<Operator> saved = ArgumentCaptor.forClass(Operator.class);
        org.mockito.Mockito.verify(operatorMapper).insert(saved.capture());

        // last_login_at を書くのと同じ LocalDateTime.now() 基準か
        // （9 時間ずれていれば、この差が 8 時間以上になる）
        assertThat(Duration.between(saved.getValue().getCreatedAt(), LocalDateTime.now()).abs())
                .as("アプリの現在時刻と大きくずれている＝別の時間基準で入っている")
                .isLessThan(Duration.ofMinutes(1));
    }
}
