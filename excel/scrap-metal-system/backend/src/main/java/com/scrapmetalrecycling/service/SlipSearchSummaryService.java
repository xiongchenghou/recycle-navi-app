package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.SlipSearchCriteria;
import com.scrapmetalrecycling.dto.SlipSearchSummaryDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.SlipSearchSql;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 取引履歴の「この条件で N 件」帯。<b>一覧と同じ条件構造器</b>（{@link SlipSearchConditions}）の結果に対して数える。
 * 3 本の問い合わせが同じ瞬間の表を見るよう REPEATABLE_READ の読み取り専用で走らせる。
 */
@Slf4j
@Service
public class SlipSearchSummaryService {

    private final SlipMapper slipMapper;
    private final CustomerMapper customerMapper;

    public SlipSearchSummaryService(SlipMapper slipMapper, CustomerMapper customerMapper) {
        this.slipMapper = slipMapper;
        this.customerMapper = customerMapper;
    }

    /** その名前のお客様が登録されているか（0 件の画面の案内用） */
    @Transactional(readOnly = true)
    public boolean customerKnown(String customerName) {
        return SlipSearchConditions.customerKnown(customerName, customerMapper);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public SlipSearchSummaryDTO summarize(SlipSearchCriteria c) {
        // 集計は既定でテストの伝票を数えない（大王 2026-09-27）。一覧 API 自体の既定は含む（findByNo が同じ口を使う）
        if (c.getExcludeTest() == null) c.setExcludeTest(true);

        SlipSearchConditions.BuiltSearch head = SlipSearchConditions.build(c, customerMapper, slipMapper);
        Map<String, Object> h = slipMapper.summarizeHead(head.wrapper());
        LambdaQueryWrapper<Slip> net = SlipSearchConditions.build(c, customerMapper, slipMapper).wrapper();
        net.apply(SlipSearchSql.IN_TOTALS);
        Map<String, Object> n = slipMapper.summarizeNet(net);
        List<SlipSearchSummaryDTO.OperatorCount> operators = new ArrayList<>();
        for (Map<String, Object> row : slipMapper.summarizeOperators(SlipSearchConditions.build(c, customerMapper, slipMapper).wrapper())) {
            operators.add(new SlipSearchSummaryDTO.OperatorCount(String.valueOf(row.get("name")), num(row.get("n")).longValue()));
        }

        long other = num(n.get("other_unit_rows")).longValue();
        if (other > 0) {
            // 単位は kg か 本 のみのはず（大王 2026-10-09）。それ以外が来たら正味に入らないので知らせる
            log.warn("取引履歴の集計: kg・本 以外の単位の明細が {} 行あります（正味に含めていません）", other);
        }

        Map<String, Long> status = new LinkedHashMap<>();
        status.put("SAVED", num(h.get("status_saved")).longValue());
        status.put("PRINTED", num(h.get("status_printed")).longValue());
        status.put("LEDGER_CONFIRMED", num(h.get("status_ledger")).longValue());
        status.put("VOID", num(h.get("void_count")).longValue());

        Map<String, SlipSearchSummaryDTO.Pay> pay = new LinkedHashMap<>();
        pay.put("CASH", pay(h, "pay_cash"));
        pay.put("MONTHLY", pay(h, "pay_monthly"));
        pay.put("TRANSFER", pay(h, "pay_transfer"));
        pay.put("PAY_LATER", pay(h, "pay_later"));

        Map<String, Long> evidence = new LinkedHashMap<>();
        for (String st : List.of("THIS_SLIP", "REUSED", "ON_FILE", "NONE", "CORP_QUICK", "EXCEL", "UNKNOWN")) {
            evidence.put(st, num(h.get("ev_" + st.toLowerCase())).longValue());
        }

        return new SlipSearchSummaryDTO(
                num(h.get("total")).longValue(), num(h.get("void_count")).longValue(), num(h.get("test_count")).longValue(),
                new SlipSearchSummaryDTO.Purchase(num(h.get("purchase_count")).longValue(), num(h.get("purchase_amount")),
                        num(h.get("purchase_saved_count")).longValue(), num(h.get("purchase_saved_amount")),
                        num(n.get("purchase_kg")), num(n.get("purchase_hon"))),
                new SlipSearchSummaryDTO.Sale(num(h.get("sale_count")).longValue(), num(h.get("sale_amount")),
                        num(h.get("sale_unconfirmed_count")).longValue(), num(n.get("sale_kg")), num(n.get("sale_hon"))),
                status, pay, evidence,
                num(h.get("no_reception")).longValue(), num(h.get("copper_unpresented")).longValue(),
                num(h.get("first_visit_count")).longValue(),
                num(h.get("missing_detail_slips")).longValue(), other, operators, head.candidatesTruncated());
    }

    private static SlipSearchSummaryDTO.Pay pay(Map<String, Object> h, String prefix) {
        return new SlipSearchSummaryDTO.Pay(num(h.get(prefix + "_count")).longValue(), num(h.get(prefix + "_amount")));
    }

    private static BigDecimal num(Object v) {
        if (v == null) return BigDecimal.ZERO;
        return v instanceof BigDecimal b ? b : new BigDecimal(v.toString());
    }
}
