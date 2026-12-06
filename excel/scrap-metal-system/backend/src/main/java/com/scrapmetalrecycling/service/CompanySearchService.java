package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationHit;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationStatus;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.exception.NtaLookupException;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.util.CompanyNameVariants;
import com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer;
import com.scrapmetalrecycling.util.LegalForm;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 開単画面の「登録番号を調べる」全画面（大王 2026-10-15 草稿 v3 承認）。
 *
 * <p>旧い {@link CompanyCandidateService}（上位 5 件・会社の種類を外して並べる）が招いた事故への手当て:
 * 「株式会社ソレイユ」と打っても種類を外した「ソレイユ」で並べたため、株式会社・合同会社・〇〇株式会社が
 * 全部「同じ」と見なされ、国税庁の返した順のまま沖縄の合同会社が先頭に来て選ばれた（5506 号車）。</p>
 *
 * <ul>
 *   <li>入力は<b>打ったまま</b>読む。種類（{@link LegalForm} の全種類）と前後の位置を読み取り、
 *     国税庁へは核の名前で 1 回だけ引く（種類違いも全部持ち帰って、画面で数えて見せるため）</li>
 *   <li>各行を同じ表で読み、「完全に同じ／種類は同じで前後が違う／種類が違う／旧名称で一致／名前に含む」に分ける</li>
 *   <li>1 応答（最大 2,000 件）を全部返す。絞り込み・頁送りは画面の側（国税庁へ何度も聞かない）</li>
 *   <li>本店のお客さまが既に使っている（国税庁で登録済みと確かめた）番号を、同じ核の名前から拾って先頭に出す</li>
 * </ul>
 * <p>登録状況（インボイス）は画面が表示中の頁の分だけ {@code /nta/registrations} で引く（10 件ずつ）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CompanySearchService {

    /** 先頭の「本店で使っている番号」に出す最大数 */
    static final int MAX_KNOWN = 3;

    private final NtaLookupService nta;
    private final CustomerMapper customerMapper;

    public enum Match { EXACT, SAME, OLD_NAME, POSITION_DIFF, TYPE_DIFF, PARTIAL, BY_NUMBER }

    /** 入力をどう読んだか。number があれば番号で引いた */
    public record Query(String raw, String type, String position, String core, String number) {}

    /**
     * 1 社。name は今の名前（変更履歴の行しか当たらず今の名前が分からないときは null —— 画面は oldName を出し、
     * 登録状況の照会で返る名前で埋める）。core は種類を外した名前（画面の「全名一致・開頭一致」と種類の付け替えに使う）。
     * registration は番号で引いたときだけ載る（名前で引いた行は画面が表示中の頁の分だけ照会する）。
     */
    public record Item(String corporateNumber, String registrationNumber, String name, String oldName,
                       String furigana, String prefectureName, String cityName, String streetNumber,
                       String postCode, boolean closed, String type, String position, String core, Match match,
                       boolean regionMatch, RegistrationStatus registration) {}

    /** 本店のお客さまが使っている番号（国税庁で登録済みと確かめたもの） */
    public record Known(String registrationNumber, String name, String address, int customers,
                        LocalDateTime lastVerifiedAt) {}

    public record Result(Query query, List<Item> items, int totalCount, boolean truncated, List<Known> known,
                         List<LegalForm.Type> legalForms) {}

    public Result search(NtaLookupService.Caller caller, String rawInput, String prefectureCode,
                         boolean includeClosed, boolean includeHistory, String regionHint) {
        String raw = rawInput == null ? "" : rawInput.trim();
        if (raw.isEmpty()) throw new IllegalArgumentException("会社名か登録番号を入力してください");

        // 番号（T＋13 桁・13 桁）—— 名前より信用できる。個人事業主はこの道しかない
        String normalized = InvoiceRegistrationNormalizer.normalize(raw);
        String number = normalized != null && normalized.matches("\\d{13}") ? "T" + normalized : normalized;
        if (InvoiceRegistrationNormalizer.isValid(number)) {
            Query q = new Query(raw, null, null, null, number);
            RegistrationStatus st = nta.lookupRegistrationsAs(caller, List.of(number)).results().stream()
                    .filter(r -> number.equals(r.registrationNumber())).findFirst().orElse(null);
            if (st == null || st.name() == null) {
                return new Result(q, List.of(), 0, false, List.of(), LegalForm.TYPES);
            }
            LegalForm.Parsed p = LegalForm.parse(st.name());
            Item item = new Item(number.substring(1), number, st.name(), null, null, null, null, st.address(), null,
                    false, p.type(), pos(p), p.core(), Match.BY_NUMBER, false, st);
            return new Result(q, List.of(item), 1, false, List.of(), LegalForm.TYPES);
        }

        LegalForm.Parsed parsed = LegalForm.parse(raw);
        String core = parsed.core();
        Query q = new Query(raw, parsed.type(), pos(parsed), core, null);

        // 国税庁へは核の名前で 1 回（0 件なら簡体字直し → 英語表記を 1 回ずつ）
        NtaLookupService.WideResult wide = nta.searchCorporationsWideAs(caller, core, prefectureCode, includeClosed, includeHistory);
        if (wide.rows().isEmpty() && CompanyNameVariants.hasSimplified(core)) {
            wide = nta.searchCorporationsWideAs(caller, CompanyNameVariants.simplifiedToJapanese(core), prefectureCode,
                    includeClosed, includeHistory);
        }
        List<Item> items = classify(wide.rows(), parsed, regionHint);
        if (items.isEmpty() && CompanyNameVariants.hasLatin(raw)) {
            try {
                var en = nta.searchCorporationsEnglishAs(caller, CompanyNameVariants.latinPart(raw), prefectureCode);
                List<NtaLookupService.WideRow> rows = en.hits().stream().map(h -> new NtaLookupService.WideRow(h, true, null)).toList();
                items = classify(rows, parsed, regionHint);
            } catch (NtaLookupException e) {
                log.info("登録番号しらべ: 英語表記で中断 code={}", e.code());
            }
        }
        return new Result(q, items, wide.totalCount(), wide.truncated(), known(core), LegalForm.TYPES);
    }

    /** 同じ法人番号の行（変更履歴）を 1 社にまとめ、入力と比べて分ける。並びは一致の強さ → 閉鎖は後ろ → 地域 → 国税庁の順 */
    static List<Item> classify(List<NtaLookupService.WideRow> rows, LegalForm.Parsed query, String regionHint) {
        Map<String, List<NtaLookupService.WideRow>> byNumber = new LinkedHashMap<>();
        for (NtaLookupService.WideRow r : rows) {
            String key = r.hit().corporateNumber() == null ? "?" + byNumber.size() : r.hit().corporateNumber();
            byNumber.computeIfAbsent(key, k -> new ArrayList<>()).add(r);
        }
        String queryKey = LegalForm.compareKey(query.core());
        List<Item> out = new ArrayList<>();
        for (List<NtaLookupService.WideRow> group : byNumber.values()) {
            NtaLookupService.WideRow latest = group.stream().filter(NtaLookupService.WideRow::latest).findFirst().orElse(null);
            NtaLookupService.WideRow newestOld = group.stream().filter(r -> !r.latest())
                    .max(Comparator.comparing(r -> r.changeDate() == null ? "" : r.changeDate())).orElse(null);
            CorporationHit h = latest != null ? latest.hit() : newestOld.hit();
            String currentName = latest != null ? latest.hit().name() : null;
            String oldName = null;
            if (newestOld != null && (currentName == null || !currentName.equals(newestOld.hit().name()))) {
                oldName = newestOld.hit().name();
            }
            Match match;
            LegalForm.Parsed p;
            if (currentName != null && !queryKey.isEmpty() && LegalForm.compareKey(currentName).contains(queryKey)) {
                p = LegalForm.parse(currentName);
                match = compare(query, p, queryKey);
            } else if (currentName == null || oldName != null) {
                p = LegalForm.parse(currentName != null ? currentName : oldName);
                match = Match.OLD_NAME;
            } else {
                p = LegalForm.parse(currentName);
                match = Match.PARTIAL;
            }
            boolean region = regionHint != null && !regionHint.isBlank()
                    && h.prefectureName() != null && !h.prefectureName().isBlank() && regionHint.contains(h.prefectureName());
            out.add(new Item(h.corporateNumber(), h.registrationNumber(), currentName, oldName, h.furigana(),
                    h.prefectureName(), h.cityName(), h.streetNumber(), h.postCode(), h.closed(),
                    p.type(), pos(p), p.core(), match, region, null));
        }
        // 安定ソート: 同じ強さの中は国税庁の順を崩さない
        out.sort(Comparator.comparingInt((Item i) -> i.match().ordinal())
                .thenComparing(Item::closed)
                .thenComparing(i -> !i.regionMatch()));
        return out;
    }

    static Match compare(LegalForm.Parsed query, LegalForm.Parsed item, String queryKey) {
        if (!LegalForm.compareKey(item.core()).equals(queryKey)) return Match.PARTIAL;
        if (!query.hasType()) return Match.SAME;
        if (query.type().equals(item.type())) {
            return query.position() == item.position() ? Match.EXACT : Match.POSITION_DIFF;
        }
        return Match.TYPE_DIFF;
    }

    /** 本店のお客さまが使っている番号。核が同じ名前の顧客を番号ごとに数える（種類の書き方は問わない） */
    List<Known> known(String core) {
        String key = LegalForm.compareKey(core);
        if (key.length() < 2) return List.of();
        List<Customer> rows;
        try {
            rows = customerMapper.findVerifiedRegistrationsByNameLike(core);
        } catch (RuntimeException e) {
            // 先頭の手掛かりが出ないだけ。国税庁の結果は返す
            log.warn("登録番号しらべ: 本店の番号を読めなかった {}", e.getClass().getSimpleName());
            return List.of();
        }
        Map<String, List<Customer>> byNumber = new LinkedHashMap<>();
        for (Customer c : rows) {
            if (!LegalForm.compareKey(LegalForm.parse(c.getName()).core()).equals(key)) continue;
            byNumber.computeIfAbsent(c.getInvoiceRegistration(), k -> new ArrayList<>()).add(c);
        }
        List<Known> out = new ArrayList<>();
        for (Map.Entry<String, List<Customer>> e : byNumber.entrySet()) {
            Customer first = e.getValue().get(0);
            String address = e.getValue().stream().map(Customer::getAddress)
                    .filter(a -> a != null && !a.isBlank()).findFirst().orElse(null);
            out.add(new Known(e.getKey(), first.getName(), address, e.getValue().size(),
                    first.getInvoiceRegistrationVerifiedAt()));
        }
        out.sort(Comparator.comparingInt(Known::customers).reversed());
        return out.size() > MAX_KNOWN ? List.copyOf(out.subList(0, MAX_KNOWN)) : out;
    }

    private static String pos(LegalForm.Parsed p) {
        return p.position() == null ? null : p.position().name();
    }
}
