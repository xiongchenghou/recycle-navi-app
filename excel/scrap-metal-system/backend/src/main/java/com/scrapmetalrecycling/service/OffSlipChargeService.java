package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.OffSlipChargeLine;
import com.scrapmetalrecycling.dto.OffSlipChargeStatRow;
import com.scrapmetalrecycling.dto.OffSlipChargeTypeRequest;
import com.scrapmetalrecycling.entity.OffSlipChargeType;
import com.scrapmetalrecycling.entity.SlipOffCharge;
import com.scrapmetalrecycling.mapper.OffSlipChargeTypeMapper;
import com.scrapmetalrecycling.mapper.SlipOffChargeMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * 別収費用（ゴミ代など・大王 2026-10-26 問答卡＋D 草稿 SRLjKLm638AWxJNFJjtcA9）。
 *
 * <p>🔴 伝票の合計・消費税・紙・出納帳には入れない（大王「当没收到过这笔钱」）。ここは記録・日ごとの数え・CSV だけ。
 * 客へ渡す額（実際のお支払額）から差し引くのは画面の表示だけで、前端 {@code utils/offSlipCharges.ts} が持つ。</p>
 *
 * <ul>
 *   <li>買取だけ（問 3）。販売伝票に付けようとしたら断る</li>
 *   <li>金額 = floor(数量 × 単価)（明細の行と同じ）。件で数える種類の数量は整数</li>
 *   <li>当日の一覧は全員・他の日と CSV は管理者だけ（問 2）</li>
 * </ul>
 */
@Service
@Transactional
@RequiredArgsConstructor
public class OffSlipChargeService {

    public static final String SALE = "SALE";
    /** 1 行の金額の上限（数量 99999.9 × 単価 999999 は int を溢れる。ゴミ代で 1 千万円を超える行は打ち間違い） */
    public static final int MAX_LINE_AMOUNT = 9_999_999;
    /** 別収費用の付いた伝票を販売へ変えるとき（取引履歴の区分訂正など・Codex 審査 #1149） */
    public static final String SALE_WITH_CHARGES_MSG =
            "この伝票には別収費用（ゴミ代など）が付いています。販売へ変える前に、開単で別収費用を外してください";

    /** ゴミは 1 種類・1 単価（裁定 151・大王 10-29 D 草稿 v3 TYNZNahEs75mYSDJVAneib）。名前はこれだけで決める */
    public static final String GOMI_NAME = "ゴミ";
    /** ゴミの種類がまだ無いときに作る既定の単価（円/kg）。既にあれば触らない */
    public static final int GOMI_DEFAULT_PRICE = 150;

    private final OffSlipChargeTypeMapper typeMapper;
    private final SlipOffChargeMapper chargeMapper;

    // ========== 種類 ==========

    @Transactional(readOnly = true)
    public List<OffSlipChargeType> listTypes() {
        return typeMapper.findAllOrdered();
    }

    public OffSlipChargeType createType(OffSlipChargeTypeRequest request, CurrentActor actor) {
        var now = JstBusinessDate.now();
        OffSlipChargeType type = OffSlipChargeType.builder()
                .name(request.getName().trim())
                .unitKind(request.getUnitKind())
                .unitLabel(unitLabelOf(request))
                .defaultPrice(request.getDefaultPrice())
                .showOnEntry(request.getShowOnEntry() == null || request.getShowOnEntry())
                .sortOrder(request.getSortOrder() != null ? request.getSortOrder() : typeMapper.maxSortOrder() + 1)
                .createdAt(now)
                .updatedAt(now)
                .updatedBy(actor.name())
                .build();
        requireUniqueName(type.getName(), null);
        typeMapper.insert(type);
        return type;
    }

    public OffSlipChargeType updateType(Long id, OffSlipChargeTypeRequest request, CurrentActor actor) {
        OffSlipChargeType type = typeMapper.selectById(id);
        if (type == null) throw new IllegalArgumentException("別収費用の種類が見つかりません");
        String name = request.getName().trim();
        requireUniqueName(name, id);
        type.setName(name);
        type.setUnitKind(request.getUnitKind());
        type.setUnitLabel(unitLabelOf(request));
        type.setDefaultPrice(request.getDefaultPrice());
        if (request.getShowOnEntry() != null) type.setShowOnEntry(request.getShowOnEntry());
        if (request.getSortOrder() != null) type.setSortOrder(request.getSortOrder());
        type.setUpdatedAt(JstBusinessDate.now());
        type.setUpdatedBy(actor.name());
        typeMapper.updateById(type);
        return type;
    }

    /**
     * ゴミの種類を返す。無ければ作る（kg・150 円・開単に出す）。既にあれば単価も表示も触らない（裁定 151 の総司令中継 ①）。
     * 名前は UNIQUE。2 台が同時に作りに来ても ON CONFLICT DO NOTHING で取引を壊さず、どちらも読み直して同じ行を返す。
     */
    public OffSlipChargeType ensureGomiType() {
        OffSlipChargeType found = findGomi();
        if (found != null) return found;
        var now = JstBusinessDate.now();
        OffSlipChargeType type = OffSlipChargeType.builder()
                .name(GOMI_NAME)
                .unitKind(OffSlipChargeType.UNIT_KG)
                .unitLabel("kg")
                .defaultPrice(GOMI_DEFAULT_PRICE)
                .showOnEntry(true)
                .sortOrder(typeMapper.maxSortOrder() + 1)
                .createdAt(now)
                .updatedAt(now)
                .updatedBy("system")
                .build();
        typeMapper.insertIfAbsent(type);
        // 作れた・先を越された、どちらでも行は在る（ON CONFLICT は相手の確定を待つので次の読みで見える）
        OffSlipChargeType created = findGomi();
        if (created == null) throw new IllegalStateException("ゴミの種類を作れませんでした");
        return created;
    }

    /** ゴミの単価だけを直す（管理者）。名前・数え方は変えない */
    public OffSlipChargeType updateGomiPrice(int defaultPrice, CurrentActor actor) {
        if (defaultPrice < 0 || defaultPrice > 999_999) throw new IllegalArgumentException("単価は 0〜999999 円です");
        OffSlipChargeType type = ensureGomiType();
        type.setDefaultPrice(defaultPrice);
        type.setUpdatedAt(JstBusinessDate.now());
        type.setUpdatedBy(actor.name());
        typeMapper.updateById(type);
        return type;
    }

    private OffSlipChargeType findGomi() {
        return typeMapper.findAllOrdered().stream()
                .filter(t -> GOMI_NAME.equals(t.getName() == null ? null : t.getName().trim()))
                .findFirst().orElse(null);
    }

    private void requireUniqueName(String name, Long selfId) {
        boolean taken = typeMapper.findAllOrdered().stream()
                .anyMatch(t -> t.getName().equals(name) && !t.getId().equals(selfId));
        if (taken) throw new IllegalArgumentException("同じ名前の種類があります: " + name);
    }

    private static String unitLabelOf(OffSlipChargeTypeRequest request) {
        if (OffSlipChargeType.UNIT_KG.equals(request.getUnitKind())) return "kg";
        String label = request.getUnitLabel() == null ? "" : request.getUnitLabel().trim();
        return label.isEmpty() ? "件" : label;
    }

    // ========== 伝票の行 ==========

    /**
     * 伝票を保存する<b>前</b>に確かめる（不正なら伝票も保存しない）。null は「別収費用に触れない」。
     */
    @Transactional(readOnly = true)
    public void validate(String slipType, List<OffSlipChargeLine> lines) {
        if (lines == null || lines.isEmpty()) return;
        if (SALE.equals(slipType)) throw new IllegalArgumentException("販売伝票には別収費用を付けられません");
        Map<Long, OffSlipChargeType> types = typesById();
        for (OffSlipChargeLine line : lines) {
            OffSlipChargeType type = types.get(line.getChargeTypeId());
            if (type == null) throw new IllegalArgumentException("別収費用の種類が見つかりません");
            if (OffSlipChargeType.UNIT_PIECE.equals(type.getUnitKind())
                    && line.getQuantity().stripTrailingZeros().scale() > 0) {
                throw new IllegalArgumentException(type.getName() + " の数量は整数で入れてください");
            }
            if (line.getGrossWeight() != null || line.getTareWeight() != null) {
                if (line.getGrossWeight() == null || line.getTareWeight() == null)
                    throw new IllegalArgumentException(type.getName() + " の総重量と皮重は両方入れてください");
                if (!OffSlipChargeType.UNIT_KG.equals(type.getUnitKind()))
                    throw new IllegalArgumentException(type.getName() + " は件で数えるので総重量・皮重は入れられません");
                if (line.getTareWeight().signum() < 0 || netOf(line).signum() <= 0)
                    throw new IllegalArgumentException(type.getName() + " の皮重が総重量以上です。総重量と皮重を確かめてください");
            }
            BigDecimal quantity = quantityOf(line);
            if (quantity == null || line.getUnitPrice() == null || quantity.signum() <= 0
                    || line.getUnitPrice() < 0 || exceedsLineAmount(quantity, line.getUnitPrice())) {
                throw new IllegalArgumentException(type.getName() + " の金額が大きすぎます（1 行 ¥"
                        + String.format("%,d", MAX_LINE_AMOUNT) + " まで）。数量と単価を確かめてください");
            }
        }
    }

    /**
     * 伝票の別収費用を丸ごと置き換える。null は触れない（VBA 同期など別収費用を知らない経路）。
     * 空の一覧は「全部外す」。
     */
    public List<OffSlipChargeLine> replaceForSlip(Long slipId, String slipType, List<OffSlipChargeLine> lines, String operatorName) {
        if (lines == null) return findBySlip(slipId);
        validate(slipType, lines);
        chargeMapper.deleteBySlipId(slipId);
        Map<Long, OffSlipChargeType> types = typesById();
        var now = JstBusinessDate.now();
        int order = 0;
        for (OffSlipChargeLine line : lines) {
            OffSlipChargeType type = types.get(line.getChargeTypeId());
            BigDecimal quantity = quantityOf(line);
            boolean weighed = line.getGrossWeight() != null;
            chargeMapper.insert(SlipOffCharge.builder()
                    .slipId(slipId)
                    .chargeTypeId(type.getId())
                    .name(type.getName())
                    .unitKind(type.getUnitKind())
                    .unitLabel(type.getUnitLabel())
                    .quantity(quantity.setScale(1, RoundingMode.DOWN))
                    .grossWeight(weighed ? line.getGrossWeight().setScale(1, RoundingMode.DOWN) : null)
                    .tareWeight(weighed ? line.getTareWeight().setScale(1, RoundingMode.DOWN) : null)
                    .unitPrice(line.getUnitPrice())
                    .defaultPrice(type.getDefaultPrice())
                    .amount(amountOf(quantity, line.getUnitPrice()))
                    .sortOrder(order++)
                    .createdAt(now)
                    .createdBy(operatorName)
                    .build());
        }
        return findBySlip(slipId);
    }

    @Transactional(readOnly = true)
    public List<OffSlipChargeLine> findBySlip(Long slipId) {
        return chargeMapper.findBySlipId(slipId).stream().map(OffSlipChargeService::toLine).toList();
    }

    /**
     * 販売へ変える伝票に別収費用が残っていれば断る（費用は買取だけ・販売では画面に出ず数えにだけ残ってしまう）。
     * 開単で販売へ切り替えたときは前端が空の一覧を送って外すので、ここに来るのは区分訂正など費用を知らない経路。
     */
    @Transactional(readOnly = true)
    public void assertNoChargesForSale(Long slipId) {
        if (slipId != null && chargeMapper.countBySlipId(slipId) > 0) throw new IllegalStateException(SALE_WITH_CHARGES_MSG);
    }

    /** 総重量・皮重のある行は 総重量 − 皮重（各 0.1kg へ切り捨ててから引く＝CHECK と同じ値）、無い行は送られた数量 */
    static BigDecimal quantityOf(OffSlipChargeLine line) {
        return line.getGrossWeight() != null && line.getTareWeight() != null ? netOf(line) : line.getQuantity();
    }

    private static BigDecimal netOf(OffSlipChargeLine line) {
        return line.getGrossWeight().setScale(1, RoundingMode.DOWN).subtract(line.getTareWeight().setScale(1, RoundingMode.DOWN));
    }

    static boolean exceedsLineAmount(BigDecimal quantity, int unitPrice) {
        return quantity.setScale(1, RoundingMode.DOWN).multiply(BigDecimal.valueOf(unitPrice))
                .compareTo(BigDecimal.valueOf(MAX_LINE_AMOUNT)) > 0;
    }

    /** 金額 = floor(数量 × 単価)（明細の行と同じ截断） */
    public static int amountOf(BigDecimal quantity, int unitPrice) {
        return quantity.setScale(1, RoundingMode.DOWN).multiply(BigDecimal.valueOf(unitPrice))
                .setScale(0, RoundingMode.FLOOR).intValueExact();
    }

    private static OffSlipChargeLine toLine(SlipOffCharge c) {
        return OffSlipChargeLine.builder()
                .id(c.getId()).chargeTypeId(c.getChargeTypeId()).name(c.getName())
                .unitKind(c.getUnitKind()).unitLabel(c.getUnitLabel()).quantity(c.getQuantity())
                .grossWeight(c.getGrossWeight()).tareWeight(c.getTareWeight())
                .unitPrice(c.getUnitPrice()).defaultPrice(c.getDefaultPrice()).amount(c.getAmount())
                .build();
    }

    private Map<Long, OffSlipChargeType> typesById() {
        return typeMapper.findAllOrdered().stream().collect(Collectors.toMap(OffSlipChargeType::getId, Function.identity()));
    }

    // ========== 数え（小黒板の代わり） ==========

    /**
     * 画面で見られるのは本日を含む直近この日数だけ（大王 2026-11-19 問答卡「画面只显示近7天」）。
     * 行は消さない —— それより前は管理者の CSV でだけ出る（裁定 138「照実に残す」は不変）。
     */
    public static final int VIEW_DAYS = 7;

    /** 画面で見られる最初の日（本日を含めて {@link #VIEW_DAYS} 日） */
    public static LocalDate viewFloor(LocalDate today) {
        return today.minusDays(VIEW_DAYS - 1L);
    }

    /**
     * 期間の別収費用（画面用）。当日だけなら全員（帰る前に「別収」の袋と照らす）、他の日・期間は管理者だけ（問 2）。
     * 管理者でも直近 {@link #VIEW_DAYS} 日より前は返さない（範囲は黙って切り詰める・止めない）。
     */
    @Transactional(readOnly = true)
    public List<OffSlipChargeStatRow> rows(LocalDate from, LocalDate to, CurrentActor actor) {
        if (from == null || to == null || to.isBefore(from)) throw new IllegalArgumentException("期間が正しくありません");
        LocalDate today = JstBusinessDate.today();
        boolean onlyToday = from.equals(today) && to.equals(today);
        if (!onlyToday && !actor.isAdmin()) {
            throw new ForbiddenOperationException("本日以外の別収費用は管理者だけが見られます");
        }
        LocalDate floor = viewFloor(today);
        if (to.isBefore(floor)) return List.of();
        return findInRange(from.isBefore(floor) ? floor : from, to);
    }

    private List<OffSlipChargeStatRow> findInRange(LocalDate from, LocalDate to) {
        if (to.isAfter(from.plusYears(1))) throw new IllegalArgumentException("期間は 1 年までです");
        return chargeMapper.findInRange(from.atStartOfDay(), to.plusDays(1).atStartOfDay());
    }

    private static final DateTimeFormatter CSV_DATE = DateTimeFormatter.ofPattern("yyyy-MM-dd");
    private static final DateTimeFormatter CSV_TIME = DateTimeFormatter.ofPattern("HH:mm");

    /**
     * CSV（管理者だけ）。作廃の行も出し、「作廃」列で分かるようにする（照実に残す）。
     * 画面の直近 {@link #VIEW_DAYS} 日の制限は掛けない —— 古い記録を出せる唯一の出口。
     */
    @Transactional(readOnly = true)
    public String csv(LocalDate from, LocalDate to, CurrentActor actor) {
        if (!actor.isAdmin()) throw new ForbiddenOperationException("別収費用の CSV は管理者だけが出せます");
        if (from == null || to == null || to.isBefore(from)) throw new IllegalArgumentException("期間が正しくありません");
        List<String> out = new ArrayList<>();
        out.add("取引日,時刻,伝票番号,お客様,種類,数量,単位,単価,既定単価,金額,支払方法,作廃,担当");
        for (OffSlipChargeStatRow r : findInRange(from, to)) {
            out.add(String.join(",",
                    r.getTransactionDate() == null ? "" : r.getTransactionDate().format(CSV_DATE),
                    r.getTransactionDate() == null ? "" : r.getTransactionDate().format(CSV_TIME),
                    r.getSlipNo() == null ? "" : String.valueOf(r.getSlipNo()),
                    csvCell(r.getCustomerName()),
                    csvCell(r.getName()),
                    r.getQuantity() == null ? "" : r.getQuantity().stripTrailingZeros().toPlainString(),
                    csvCell(r.getUnitLabel()),
                    String.valueOf(r.getUnitPrice()),
                    r.getDefaultPrice() == null ? "" : String.valueOf(r.getDefaultPrice()),
                    String.valueOf(r.getAmount()),
                    csvCell(r.getPaymentMethod()),
                    Boolean.TRUE.equals(r.getVoided()) ? "作廃" : "",
                    csvCell(r.getOperatorName() != null ? r.getOperatorName() : r.getCreatedBy())));
        }
        return String.join("\r\n", out) + "\r\n";
    }

    static String csvCell(String value) {
        if (value == null) return "";
        String v = value;
        // 表計算ソフトが式として読む頭の字（=+-@）は ' を前に付けて文字にする
        if (!v.isEmpty() && "=+-@".indexOf(v.charAt(0)) >= 0) v = "'" + v;
        if (v.contains(",") || v.contains("\"") || v.contains("\n") || v.contains("\r")) {
            v = "\"" + v.replace("\"", "\"\"") + "\"";
        }
        return v;
    }
}
