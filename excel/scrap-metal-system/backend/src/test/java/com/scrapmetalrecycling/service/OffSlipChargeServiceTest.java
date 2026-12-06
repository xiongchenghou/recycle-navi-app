package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.OffSlipChargeLine;
import com.scrapmetalrecycling.entity.OffSlipChargeType;
import com.scrapmetalrecycling.entity.SlipOffCharge;
import com.scrapmetalrecycling.mapper.OffSlipChargeTypeMapper;
import com.scrapmetalrecycling.mapper.SlipOffChargeMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.math.BigDecimal;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** 別収費用（大王 2026-10-26 問答卡・D 草稿 SRLjKLm638AWxJNFJjtcA9） */
class OffSlipChargeServiceTest {

    OffSlipChargeTypeMapper types;
    SlipOffChargeMapper charges;
    OffSlipChargeService service;

    static final CurrentActor ADMIN = new CurrentActor(1L, "admin", "管理者", "ADMIN", Set.of());
    static final CurrentActor OPERATOR = new CurrentActor(2L, "op", "操作員", "OPERATOR", Set.of());

    @BeforeEach
    void setUp() {
        types = mock(OffSlipChargeTypeMapper.class);
        charges = mock(SlipOffChargeMapper.class);
        service = new OffSlipChargeService(types, charges);
        when(types.findAllOrdered()).thenReturn(List.of(
                OffSlipChargeType.builder().id(1L).name("ゴミ").unitKind("KG").unitLabel("kg").defaultPrice(50).build(),
                OffSlipChargeType.builder().id(2L).name("タイヤ").unitKind("PIECE").unitLabel("本").defaultPrice(300).build()));
    }

    static OffSlipChargeLine line(long typeId, String qty, int price) {
        return OffSlipChargeLine.builder().chargeTypeId(typeId).quantity(new BigDecimal(qty)).unitPrice(price).build();
    }

    @Test
    void 金額は数量と単価の積の截断() {
        assertThat(OffSlipChargeService.amountOf(new BigDecimal("12.5"), 50)).isEqualTo(625);
        assertThat(OffSlipChargeService.amountOf(new BigDecimal("3.3"), 33)).isEqualTo(108);   // 108.9 → 108
        assertThat(OffSlipChargeService.amountOf(new BigDecimal("1.99"), 100)).isEqualTo(190); // 数量は 1 桁まで
        assertThat(OffSlipChargeService.amountOf(new BigDecimal("4"), 0)).isZero();
    }

    @Test
    void 販売伝票には付けられない_問3() {
        assertThatThrownBy(() -> service.validate("SALE", List.of(line(1, "1", 50))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("販売伝票");
        service.validate("SALE", List.of());   // 空は通す（外すだけ）
        service.validate("SALE", null);
        service.validate("PURCHASE", List.of(line(1, "12.5", 50)));
    }

    @Test
    void 知らない種類と件の小数は断る() {
        assertThatThrownBy(() -> service.validate("PURCHASE", List.of(line(9, "1", 50))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("見つかりません");
        assertThatThrownBy(() -> service.validate("PURCHASE", List.of(line(2, "1.5", 300))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("整数");
        service.validate("PURCHASE", List.of(line(2, "2.0", 300)));
    }

    @Test
    void 置き換えは種類の名前と既定単価を写し_金額はサーバーが決める() {
        OffSlipChargeLine sent = line(1, "12.5", 40);
        sent.setAmount(999_999);
        sent.setName("偽の名前");
        service.replaceForSlip(10L, "PURCHASE", List.of(sent), "操作員");
        verify(charges).deleteBySlipId(10L);
        ArgumentCaptor<SlipOffCharge> saved = ArgumentCaptor.forClass(SlipOffCharge.class);
        verify(charges).insert(saved.capture());
        assertThat(saved.getValue().getName()).isEqualTo("ゴミ");
        assertThat(saved.getValue().getDefaultPrice()).isEqualTo(50);
        assertThat(saved.getValue().getUnitPrice()).isEqualTo(40);
        assertThat(saved.getValue().getAmount()).isEqualTo(500);
        assertThat(saved.getValue().getCreatedBy()).isEqualTo("操作員");
    }

    static OffSlipChargeLine weighed(long typeId, String gross, String tare, String sentQty, int price) {
        OffSlipChargeLine l = line(typeId, sentQty, price);
        l.setGrossWeight(gross == null ? null : new BigDecimal(gross));
        l.setTareWeight(tare == null ? null : new BigDecimal(tare));
        return l;
    }

    @Test
    void 総重量と皮重のある行は数量を差で決め_両方を写す_外場ゴミ案1() {
        // 送られた数量（999）は使わない。1300.0 − 1180.0 = 120.0 kg × 150 円
        service.replaceForSlip(10L, "PURCHASE", List.of(weighed(1, "1300.04", "1180", "999", 150)), "操作員");
        ArgumentCaptor<SlipOffCharge> saved = ArgumentCaptor.forClass(SlipOffCharge.class);
        verify(charges).insert(saved.capture());
        assertThat(saved.getValue().getGrossWeight()).isEqualByComparingTo("1300.0");
        assertThat(saved.getValue().getTareWeight()).isEqualByComparingTo("1180.0");
        assertThat(saved.getValue().getQuantity()).isEqualByComparingTo("120.0");
        assertThat(saved.getValue().getAmount()).isEqualTo(18_000);
    }

    @Test
    void 手打ちの行は総重量皮重を持たない() {
        service.replaceForSlip(10L, "PURCHASE", List.of(line(1, "12.5", 40)), "操作員");
        ArgumentCaptor<SlipOffCharge> saved = ArgumentCaptor.forClass(SlipOffCharge.class);
        verify(charges).insert(saved.capture());
        assertThat(saved.getValue().getGrossWeight()).isNull();
        assertThat(saved.getValue().getTareWeight()).isNull();
        assertThat(saved.getValue().getQuantity()).isEqualByComparingTo("12.5");
    }

    @Test
    void 総重量皮重は対で_重さの種類だけ_正味は正() {
        assertThatThrownBy(() -> service.validate("PURCHASE", List.of(weighed(1, "100", null, "100", 150))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("両方");
        assertThatThrownBy(() -> service.validate("PURCHASE", List.of(weighed(2, "3", "0", "3", 300))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("件で数える");
        assertThatThrownBy(() -> service.validate("PURCHASE", List.of(weighed(1, "100", "100", "1", 150))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("皮重が総重量以上");
        assertThatThrownBy(() -> service.validate("PURCHASE", List.of(weighed(1, "100", "120", "1", 150))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("皮重が総重量以上");
        service.validate("PURCHASE", List.of(weighed(1, "100", "0", "100", 150)));   // 皮重 0＝総重量がそのまま正味
    }

    @Test
    void nullは触れない_空は全部外す() {
        service.replaceForSlip(10L, "PURCHASE", null, "操作員");
        verify(charges, never()).deleteBySlipId(any());
        service.replaceForSlip(10L, "PURCHASE", List.of(), "操作員");
        verify(charges).deleteBySlipId(10L);
        verify(charges, never()).insert(any(SlipOffCharge.class));
    }

    @Test
    void 本日は全員_他の日とCSVは管理者だけ() {
        var today = JstBusinessDate.today();
        service.rows(today, today, OPERATOR);
        assertThatThrownBy(() -> service.rows(today.minusDays(1), today.minusDays(1), OPERATOR))
                .isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(() -> service.rows(today.minusDays(1), today, OPERATOR))
                .isInstanceOf(ForbiddenOperationException.class);
        service.rows(today.minusDays(30), today, ADMIN);
        assertThatThrownBy(() -> service.csv(today, today, OPERATOR))
                .isInstanceOf(ForbiddenOperationException.class);
        assertThat(service.csv(today, today, ADMIN)).startsWith("取引日,時刻,伝票番号");
    }

    @Test
    void 画面は直近7日だけ_古い記録は消さずCSVだけが出す() {
        var today = JstBusinessDate.today();
        var floor = today.minusDays(6);
        assertThat(OffSlipChargeService.viewFloor(today)).isEqualTo(floor);

        // 月の範囲を頼んでも、直近 7 日へ切り詰めて読む（止めない）
        service.rows(today.minusDays(30), today, ADMIN);
        verify(charges).findInRange(floor.atStartOfDay(), today.plusDays(1).atStartOfDay());

        // 7 日目（floor）ちょうどは見られる
        service.rows(floor, floor, ADMIN);
        verify(charges).findInRange(floor.atStartOfDay(), floor.plusDays(1).atStartOfDay());

        // 8 日前より古い日だけを頼むと空・DB は読まない
        clearInvocations(charges);
        assertThat(service.rows(floor.minusDays(1), floor.minusDays(1), ADMIN)).isEmpty();
        assertThat(service.rows(today.minusYears(1), floor.minusDays(1), ADMIN)).isEmpty();
        verify(charges, never()).findInRange(any(), any());

        // CSV は切り詰めない（古い記録の唯一の出口）
        service.csv(today.minusDays(60), today.minusDays(30), ADMIN);
        verify(charges).findInRange(today.minusDays(60).atStartOfDay(), today.minusDays(29).atStartOfDay());
    }

    @Test
    void CSVの欄は式にならず_区切りを含めば括る() {
        assertThat(OffSlipChargeService.csvCell("=SUM(A1)")).isEqualTo("'=SUM(A1)");
        assertThat(OffSlipChargeService.csvCell("山田, 太郎")).isEqualTo("\"山田, 太郎\"");
        assertThat(OffSlipChargeService.csvCell("a\"b")).isEqualTo("\"a\"\"b\"");
        assertThat(OffSlipChargeService.csvCell(null)).isEmpty();
    }

    // ========== ゴミは 1 種類・1 単価（裁定 151） ==========

    @Test
    void ゴミがあればそのまま返し単価も表示も触らない() {
        OffSlipChargeType got = service.ensureGomiType();
        assertThat(got.getId()).isEqualTo(1L);
        assertThat(got.getDefaultPrice()).isEqualTo(50);
        verify(types, never()).insertIfAbsent(any(OffSlipChargeType.class));
        verify(types, never()).updateById(any(OffSlipChargeType.class));
    }

    @Test
    void ゴミが無ければkgと150円で作る() {
        OffSlipChargeType tire = OffSlipChargeType.builder().id(2L).name("タイヤ").unitKind("PIECE").unitLabel("本").defaultPrice(300).build();
        OffSlipChargeType row = OffSlipChargeType.builder().id(9L).name("ゴミ").unitKind("KG").defaultPrice(150).build();
        when(types.findAllOrdered()).thenReturn(List.of(tire), List.of(tire, row));
        when(types.maxSortOrder()).thenReturn(20);
        when(types.insertIfAbsent(any(OffSlipChargeType.class))).thenReturn(1);
        OffSlipChargeType got = service.ensureGomiType();
        ArgumentCaptor<OffSlipChargeType> saved = ArgumentCaptor.forClass(OffSlipChargeType.class);
        verify(types).insertIfAbsent(saved.capture());
        assertThat(saved.getValue().getName()).isEqualTo("ゴミ");
        assertThat(saved.getValue().getUnitKind()).isEqualTo("KG");
        assertThat(saved.getValue().getDefaultPrice()).isEqualTo(150);
        assertThat(saved.getValue().getShowOnEntry()).isTrue();
        assertThat(saved.getValue().getSortOrder()).isEqualTo(21);
        assertThat(got.getId()).isEqualTo(9L);
    }

    @Test
    void 同時に作りに来て先を越されたら例外にせず相手の行を返す() {
        // ON CONFLICT DO NOTHING ＝ 0 行（唯一キー違反で取引を中止させない・#1186 Codex 指摘）
        OffSlipChargeType other = OffSlipChargeType.builder().id(7L).name("ゴミ").unitKind("KG").defaultPrice(150).build();
        when(types.findAllOrdered()).thenReturn(List.of(), List.of(other));
        when(types.insertIfAbsent(any(OffSlipChargeType.class))).thenReturn(0);
        assertThat(service.ensureGomiType().getId()).isEqualTo(7L);
        verify(types, never()).insert(any(OffSlipChargeType.class));
    }

    @Test
    void ゴミの単価だけを直し範囲外は断る() {
        OffSlipChargeType got = service.updateGomiPrice(180, ADMIN);
        assertThat(got.getDefaultPrice()).isEqualTo(180);
        assertThat(got.getName()).isEqualTo("ゴミ");
        assertThat(got.getUpdatedBy()).isEqualTo("管理者");
        verify(types).updateById(got);
        assertThatThrownBy(() -> service.updateGomiPrice(-1, ADMIN)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.updateGomiPrice(1_000_000, ADMIN)).isInstanceOf(IllegalArgumentException.class);
    }
}
