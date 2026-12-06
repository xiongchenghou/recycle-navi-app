package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.CounterSurname;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;

/** Candidates an authenticated PC may explicitly choose, never automatic identity proof. */
final class CounterDocumentChoiceEligibility {
    private CounterDocumentChoiceEligibility() {}

    static List<Long> candidates(JdbcTemplate jdbc, CounterIdentityService.AutomaticEvidence evidence,
                                 CounterDocumentMatch.Probe probe, String plateNo, boolean testMode) {
        if(evidence.truncated()) return List.of();
        var allowed=new LinkedHashSet<Long>();
        evidence.matches().forEach(match->allowed.add(match.customerId()));
        allowed.addAll(plateScoped(jdbc,evidence,probe,plateNo,testMode,false));
        return allowed.stream().sorted().toList();
    }

    /**
     * 「車号の範囲＋姓が語の境界で合う＋生年月日が矛盾しない」客（大王 2026-10-08 Q-20261008-01）。
     * 機械が 100% 認定する道（{@link DocumentResolutionPolicy} の規則 R）の入力で、<b>PC の手選び候補（{@link #candidates}）より厳しい</b>:
     * 姓の比較は {@link CounterSurname#boundaryCompatible}（文字の前方一致ではない）。matches に居る客は含めない。
     */
    static List<Long> plateSurnameAuto(JdbcTemplate jdbc, CounterIdentityService.AutomaticEvidence evidence,
                                       CounterDocumentMatch.Probe probe, String plateNo, boolean testMode) {
        if(evidence.truncated()) return List.of();
        var matched=new LinkedHashSet<Long>();
        evidence.matches().forEach(match->matched.add(match.customerId()));
        return plateScoped(jdbc,evidence,probe,plateNo,testMode,true).stream().filter(id->!matched.contains(id)).toList();
    }

    /**
     * {@link #plateSurnameAuto} のうち、<b>主档の氏名が証件の氏名と全名で完全一致</b>する客（空白・記号を除いて比べる。Q-20261008-11）。
     * 同じ車号に同姓が複数居ても、全名まで一致する人が 1 人だけならその人だと言える（全名は姓より厳しい）。姓だけの記録は入らない。
     */
    static List<Long> plateSurnameExactFull(JdbcTemplate jdbc, List<Long> plateSurnameIds, CounterDocumentMatch.Probe probe) {
        if(plateSurnameIds==null || plateSurnameIds.size()<2 || probe==null) return List.of();
        var scanned=probe.names().stream().map(com.scrapmetalrecycling.util.JapaneseNameNormalizer::identityKey)
                .filter(k->k!=null && !k.isEmpty()).collect(java.util.stream.Collectors.toSet());
        if(scanned.isEmpty()) return List.of();
        var rows=jdbc.queryForList("SELECT id,name FROM customers WHERE id IN ("+String.join(",",Collections.nCopies(plateSurnameIds.size(),"?"))+")",plateSurnameIds.toArray());
        var out=new ArrayList<Long>();
        for(var row:rows)
            if(scanned.contains(com.scrapmetalrecycling.util.JapaneseNameNormalizer.identityKey((String)row.get("name"))))
                out.add(((Number)row.get("id")).longValue());
        return out;
    }

    /**
     * 車号の範囲（主档の車号または非 VOID 伝票の車号）の、証件の控えを持たない個人客のうち、
     * 生年月日が矛盾せず姓が合うもの。{@code strict} なら語の境界つき、そうでなければ従来の文字の前方一致。
     */
    private static List<Long> plateScoped(JdbcTemplate jdbc, CounterIdentityService.AutomaticEvidence evidence,
                                          CounterDocumentMatch.Probe probe, String plateNo, boolean testMode, boolean strict) {
        String plate=plateNo==null ? "" : plateNo.strip();
        if(probe==null || !probe.hasMaterial() || plate.isBlank() || "0".equals(plate) || evidence.possibleIds().isEmpty())
            return List.of();
        // The resolver already reserves these bounded possible customers before its receipt/intake locks.
        var possible=evidence.possibleIds().stream().distinct().sorted().toList();
        var args=new ArrayList<Object>(possible);args.add(testMode);args.add(plate);args.add(plate);args.add(testMode);
        var rows=jdbc.queryForList("SELECT c.id,c.name,c.birth_date,c.customer_kind,c.invoice_registration FROM customers c "
                + "WHERE c.id IN ("+String.join(",",Collections.nCopies(possible.size(),"?"))+") "
                + "AND c.is_test=? AND c.merged_into_customer_id IS NULL "
                + "AND (c.plate_no=? OR EXISTS(SELECT 1 FROM slips s WHERE s.customer_id=c.id AND s.plate_no=? AND s.status<>'VOID' AND s.is_test=?)) "
                + "AND NOT EXISTS(SELECT 1 FROM customer_id_documents d WHERE d.customer_id=c.id AND d.side='FRONT' AND d.contact_id IS NULL)",args.toArray());
        var out=new ArrayList<Long>();
        for(var row:rows) {
            String name=(String)row.get("name");
            if(CustomerCategoryResolver.isCorporate((String)row.get("customer_kind"),name,(String)row.get("invoice_registration"))) continue;
            Object rawBirth=row.get("birth_date");
            LocalDate birth=rawBirth instanceof java.sql.Date d ? d.toLocalDate() : rawBirth instanceof LocalDate d ? d : null;
            if(birth!=null && !birth.equals(probe.birthDate())) continue;
            boolean compatible=probe.names().stream().anyMatch(scanned->strict
                    ? CounterSurname.boundaryCompatible(name,scanned)
                    : CounterDocumentMatch.legacyNameCompatible(name,scanned));
            if(compatible) out.add(((Number)row.get("id")).longValue());
        }
        return out;
    }
}
