package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.UnitSql;
import com.scrapmetalrecycling.util.SlipTestScope;
import com.scrapmetalrecycling.dto.CustomerDetailDTO;
import com.scrapmetalrecycling.dto.QuantityBreakdownDTO;
import com.scrapmetalrecycling.dto.ReportStatsDTO;
import com.scrapmetalrecycling.dto.SalesRecordDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Read-only attachment to existing customer projections; never recomputes stored baselines. */
public final class CustomerQuantityAnalysis {
    private static final String SETTLED = "COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED')";
    private static final String UNIT = UnitSql.EFFECTIVE_UNIT;
    private static final String BASIS = "CASE WHEN s.slip_type='SALE' AND s.tax_rate IS NOT NULL "
            + "THEN 'EXCLUSIVE' ELSE 'INCLUSIVE' END";
    private final JdbcTemplate jdbc;

    public CustomerQuantityAnalysis(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public record Detail(QuantityBreakdownDTO quantityBreakdown,
                         CustomerDetailDTO.ArchivedQuantityCoverage archivedQuantityCoverage,
                         Map<String, Aggregate> months, Map<String, Aggregate> products) { }

    public Detail detail(Customer customer) {
        Aggregate total = new Aggregate();
        Map<String, Aggregate> months = new HashMap<>();
        Map<String, Aggregate> products = new HashMap<>();
        // Group in SQL, including raw nullable product identity, rather than fetching every line.
        String query = "SELECT TO_CHAR(s.transaction_date,'YYYY-MM') AS month, si.product_name, "
                + BASIS + " AS tax_basis, " + quantityColumns(UNIT)
                + ", COUNT(si.id) AS detail_rows, "
                + "COALESCE(SUM(si.amount) FILTER (WHERE " + UNIT + " IS NOT NULL "
                + "AND COALESCE(si.net_weight,0)<>0),0) AS amount_with_quantity, "
                + "COALESCE(SUM(si.amount) FILTER (WHERE si.id IS NOT NULL "
                + "AND COALESCE(si.net_weight,0)=0),0) AS zero_quantity_amount, "
                + "COALESCE(SUM(si.amount) FILTER (WHERE si.id IS NOT NULL AND " + UNIT
                + " IS NULL AND COALESCE(si.net_weight,0)<>0),0) AS unknown_unit_amount "
                + "FROM public.slips s LEFT JOIN public.slip_items si ON si.slip_id=s.id "
                + "WHERE s.customer_id=? AND " + SETTLED + " AND " + SlipTestScope.NOT_TEST_S
                + " GROUP BY TO_CHAR(s.transaction_date,'YYYY-MM'), si.product_name, " + BASIS + ", " + UNIT
                + ", (si.id IS NULL)";
        for (Map<String, Object> row : jdbc.queryForList(query, customer.getId())) {
            total.add(row);
            months.computeIfAbsent(text(row.get("month")), ignored -> new Aggregate()).add(row);
            if (number(row.get("detail_rows")) > 0) {
                products.computeIfAbsent(text(row.get("product_name")), ignored -> new Aggregate()).add(row);
            }
        }

        long matched = 0;
        List<String> schemas = CustomerHistoryMapper.archiveSchemas(jdbc);
        List<Long> sourceIds = schemas.isEmpty() ? List.of() : archiveSourceIds(customer.getId());
        if (!sourceIds.isEmpty()) {
            for (String schema : schemas) {
                // Identifiers come only from catalog discovery and this exact V79 whitelist.
                if (!schema.matches("^archive_[0-9]{8}$") || !tableExists(schema, "slips")) continue;
                String slips = '"' + schema + '"' + ".slips";
                String where = "s.customer_id IN (" + placeholders(sourceIds.size()) + ") AND " + SETTLED;
                Long count = jdbc.queryForObject("SELECT COUNT(*) FROM " + slips + " s WHERE " + where,
                        Long.class, sourceIds.toArray());
                matched += count == null ? 0 : count;
                if (!tableExists(schema, "slip_items")) {
                    Long missing = jdbc.queryForObject("SELECT COUNT(*) FROM " + slips + " s WHERE " + where
                                    + " AND COALESCE(s.total_net_weight,0)<>0", Long.class, sourceIds.toArray());
                    total.missingSlips += missing == null ? 0 : missing;
                    continue;
                }
                String unit = columnExists(schema, "slip_items", "unit") ? UNIT : UnitSql.EFFECTIVE_UNIT_WITHOUT_UNIT_COLUMN;
                String archived = "SELECT " + quantityColumns(unit) + " FROM " + slips + " s "
                        + "LEFT JOIN \"" + schema + "\".slip_items si ON si.slip_id=s.id "
                        + "WHERE " + where + " GROUP BY " + unit;
                for (Map<String, Object> row : jdbc.queryForList(archived, sourceIds.toArray())) total.add(row);
            }
        }
        long baseline = customer.getArchivedTransactions() == null ? 0 : customer.getArchivedTransactions();
        var coverage = CustomerDetailDTO.ArchivedQuantityCoverage.builder()
                .baselineTransactions(baseline).matchedTransactions(matched)
                .legacyTotalQuantity(decimal(customer.getArchivedNetWeight()))
                .complete(matched == baseline).build();
        return new Detail(total.quantities(), coverage, months, products);
    }

    /** The legacy transaction endpoint includes every status; load only its already selected page. */
    public Map<Long, QuantityBreakdownDTO> transactions(List<Slip> slips) {
        Map<Long, Aggregate> groups = new HashMap<>();
        List<Long> ids = slips.stream().map(Slip::getId).toList();
        if (ids.isEmpty()) return Map.of();
        String query = "SELECT s.id AS slip_id, " + quantityColumns(UNIT)
                + " FROM public.slips s LEFT JOIN public.slip_items si ON si.slip_id=s.id "
                + "WHERE s.id IN (" + placeholders(ids.size()) + ") GROUP BY s.id, " + UNIT;
        for (Map<String, Object> row : jdbc.queryForList(query, ids.toArray())) {
            groups.computeIfAbsent(number(row.get("slip_id")), ignored -> new Aggregate()).add(row);
        }
        Map<Long, QuantityBreakdownDTO> result = new HashMap<>();
        ids.forEach(id -> result.put(id, groups.getOrDefault(id, new Aggregate()).quantities()));
        return result;
    }

    private static String quantityColumns(String unit) {
        return unit + " AS recorded_unit, COALESCE(SUM(si.net_weight),0) AS quantity, "
                + "COUNT(*) FILTER (WHERE si.id IS NOT NULL AND " + unit
                + " IS NULL AND COALESCE(si.net_weight,0)<>0) AS unknown_unit_rows, "
                + "COUNT(*) FILTER (WHERE si.id IS NULL AND COALESCE(s.total_net_weight,0)<>0) AS missing_detail_slips";
    }

    /**
     * The merge-chain walk itself lives in {@code CustomerHistoryMapper} so the two readers of the
     * retired schemas cannot drift apart; this caller keeps the customer itself in the id set.
     */
    private List<Long> archiveSourceIds(Long id) {
        return CustomerHistoryMapper.mergeChainSourceIds(jdbc, id, true);
    }

    private boolean tableExists(String schema, String table) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT to_regclass(?) IS NOT NULL", Boolean.class,
                '"' + schema + '"' + "." + table));
    }

    private boolean columnExists(String schema, String table, String column) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM information_schema.columns "
                + "WHERE table_schema=? AND table_name=? AND column_name=?)", Boolean.class, schema, table, column));
    }

    private static String placeholders(int count) { return String.join(",", java.util.Collections.nCopies(count, "?")); }
    private static String text(Object value) { return value == null ? null : value.toString(); }
    private static long number(Object value) { return value == null ? 0 : ((Number) value).longValue(); }
    private static BigDecimal decimal(Object value) { return value == null ? BigDecimal.ZERO : new BigDecimal(value.toString()); }

    public static final class Aggregate {
        private final Map<String, BigDecimal> quantities = new TreeMap<>();
        private final Map<String, TaxAggregate> taxes = new TreeMap<>();
        private long unknownRows;
        private long missingSlips;

        private void add(Map<String, Object> row) {
            String unit = text(row.get("recorded_unit"));
            if (unit != null) quantities.merge(unit, decimal(row.get("quantity")), BigDecimal::add);
            unknownRows += number(row.get("unknown_unit_rows"));
            missingSlips += number(row.get("missing_detail_slips"));
            String basis = text(row.get("tax_basis"));
            if (basis != null) taxes.computeIfAbsent(basis, ignored -> new TaxAggregate()).add(row);
        }

        public QuantityBreakdownDTO quantities() {
            return QuantityBreakdownDTO.builder().quantities(quantities.entrySet().stream()
                            .map(e -> new QuantityBreakdownDTO.Quantity(e.getKey(), e.getValue())).toList())
                    .unknownUnitRows(unknownRows).missingDetailSlips(missingSlips).build();
        }

        public List<SalesRecordDTO.TaxBasisGroup> taxGroups() {
            return taxes.entrySet().stream().map(e -> SalesRecordDTO.TaxBasisGroup.builder()
                    .taxBasis(e.getKey()).unitAverages(e.getValue().averages())
                    .excludedAmounts(ReportStatsDTO.ExcludedAmounts.builder()
                            .zeroQuantityAmount(e.getValue().zeroAmount)
                            .unknownUnitAmount(e.getValue().unknownAmount).build()).build()).toList();
        }
    }

    private static final class TaxAggregate {
        private final Map<String, BigDecimal> quantities = new TreeMap<>();
        private final Map<String, BigDecimal> amounts = new TreeMap<>();
        private BigDecimal zeroAmount = BigDecimal.ZERO;
        private BigDecimal unknownAmount = BigDecimal.ZERO;

        void add(Map<String, Object> row) {
            String unit = text(row.get("recorded_unit"));
            if (unit != null) {
                quantities.merge(unit, decimal(row.get("quantity")), BigDecimal::add);
                amounts.merge(unit, decimal(row.get("amount_with_quantity")), BigDecimal::add);
            }
            zeroAmount = zeroAmount.add(decimal(row.get("zero_quantity_amount")));
            unknownAmount = unknownAmount.add(decimal(row.get("unknown_unit_amount")));
        }

        List<ReportStatsDTO.UnitAverage> averages() {
            return quantities.entrySet().stream().map(e -> ReportStatsDTO.UnitAverage.builder()
                    .unit(e.getKey()).quantity(e.getValue()).amountWithQuantity(amounts.get(e.getKey()))
                    .avgUnitPrice(e.getValue().signum() <= 0 ? null
                            : amounts.get(e.getKey()).divide(e.getValue(), 2, RoundingMode.HALF_UP))
                    .build()).toList();
        }
    }
}
