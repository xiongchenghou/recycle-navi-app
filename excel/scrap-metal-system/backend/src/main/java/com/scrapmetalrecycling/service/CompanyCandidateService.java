package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationHit;
import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationSearchResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationStatus;
import com.scrapmetalrecycling.dto.NtaLookupDTO.SearchMode;
import com.scrapmetalrecycling.exception.NtaLookupException;
import com.scrapmetalrecycling.util.CompanyNameVariants;
import com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 社名（または番号）から国税庁の候補を探す（BOARD #55/#61・大王 09-26「特别重要，你好好思考和设计」）。
 *
 * <p>PC（開単画面・顧客詳細）と iPad（法人の会社頁）が<b>同じ</b>ここを通る。手順は草稿
 * （https://claude.ai/artifact/VQZtRJNxLhVQgPA9AQoheS）の ① のとおり、<b>当たった時点で止める</b>:</p>
 * <ol>
 *   <li>番号（T＋13 桁・13 桁の法人番号）があれば番号で引く —— 番号は名前より信用できる（2026-09-11 の全件照会）</li>
 *   <li>名前そのまま（全角へ寄せるのは {@code NtaLookupService} が必ずやる）</li>
 *   <li>会社の種類を外した核の名前</li>
 *   <li>簡体字を日本の字へ直した名前（該当する字があるときだけ）</li>
 *   <li>英語表記での検索（英字を含むときだけ）</li>
 * </ol>
 * <p>名前での問い合わせは<b>最大 {@value #MAX_NAME_QUERIES} 回</b>（国税庁の規約が短時間の大量アクセスを禁じる）。
 * 候補は似ている度合い・地域の一致・閉鎖の有無で並べ、上位 {@value #MAX_CANDIDATES} 件だけ登録状況を 1 回でまとめて引く。
 * 登録状況が引けなかったら「不明」（null）のまま返す —— 09-07 裁定: 顧客の種類から推し量らない。</p>
 * <p>6. それでも 0 件なら AI に別の書き方を聞く（Cools ⇄ クールズ・草稿 ① の 5・大王承認済み）。
 * 条件は大王が選んだとおり: 前の段が<b>全部 0 件</b>（国税庁側で中断したときは呼ばない）・
 * <b>会社の種類が書いてある名前だけ</b>（個人の氏名かもしれない名前は外へ送らない）・
 * AI は<b>最多 1 回</b>・返った読みで<b>最多 {@value #MAX_AI_QUERIES} 回</b>引く。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CompanyCandidateService {

    static final int MAX_NAME_QUERIES = 4;
    static final int MAX_CANDIDATES = 5;
    /** AI の読みで国税庁へ問い合わせる上限（草稿「最多 1 次 AI＋2 次查」） */
    static final int MAX_AI_QUERIES = 2;

    private final NtaLookupService nta;
    private final CompanyNameReadingClient ai;

    /** 試した検索 1 回分（画面の「試した検索」の行。なぜ当たった／当たらなかったかを見せる） */
    public record Attempt(String step, String query, int hits) {}

    /**
     * @param invoiceRegistered 登録状況（true/false）。引けなかったら null（不明 —— 推し量らない）
     * @param reasons           並んだ理由（NAME_EXACT / NAME_CLOSE / NAME_PARTIAL / REGION / CLOSED / BY_NUMBER）
     */
    public record Candidate(String corporateNumber, String registrationNumber, String name, String furigana,
                            String prefectureName, String cityName, String streetNumber, String postCode,
                            boolean closed, Boolean invoiceRegistered, double score, List<String> reasons) {
        public String address() {
            return nz(prefectureName) + nz(cityName) + nz(streetNumber);
        }
    }

    /** @param truncated 当たった検索で国税庁が返しきれなかった（多すぎる）—— 画面は「都道府県で絞って」と言う */
    public record Result(List<Candidate> candidates, List<Attempt> attempts, boolean truncated) {}

    public Result find(NtaLookupService.Caller caller, String rawName, String rawNumber, String prefectureCode,
                       String regionHint) {
        List<Attempt> attempts = new ArrayList<>();

        // 1. 番号 —— 名前より先・当たったらそれで終わり
        String number = rawNumber == null || rawNumber.isBlank() ? null : InvoiceRegistrationNormalizer.normalize(rawNumber);
        if (number != null && InvoiceRegistrationNormalizer.isValid(number)) {
            RegistrationStatus st = safeRegistrations(caller, List.of(number)).get(number);
            attempts.add(new Attempt("NUMBER", number, st != null && st.name() != null ? 1 : 0));
            if (st != null && st.name() != null) {
                return new Result(List.of(new Candidate(number.substring(1), number, st.name(), null,
                        null, null, st.address(), null, false, st.registered(), 1.0, List.of("BY_NUMBER"))), attempts, false);
            }
        }

        if (rawName == null || rawName.isBlank()) return new Result(List.of(), attempts, false);
        String name = rawName.trim();

        // 2〜5. 名前の揺れを順に（同じ問い合わせは 2 度送らない）
        Set<String> sent = new LinkedHashSet<>();
        List<CorporationHit> hits = List.of();
        boolean truncated = false;
        String core = CompanyNameVariants.stripLegalForm(name);
        String[][] plan = {
                {"AS_IS", name},
                {"CORE", core},
                {"SIMPLIFIED", CompanyNameVariants.hasSimplified(name) ? CompanyNameVariants.simplifiedToJapanese(core) : null},
                {"ENGLISH", CompanyNameVariants.hasLatin(name) ? CompanyNameVariants.latinPart(name) : null},
        };
        int queries = 0;
        boolean interrupted = false;
        for (String[] step : plan) {
            String query = step[1];
            if (query == null || query.isBlank() || !sent.add(step[0].equals("ENGLISH") ? "E|" + query : query)) continue;
            if (queries >= MAX_NAME_QUERIES) break;
            queries++;
            CorporationSearchResult r;
            try {
                r = step[0].equals("ENGLISH")
                        ? nta.searchCorporationsEnglishAs(caller, query, prefectureCode)
                        : nta.searchCorporationsAs(caller, query, prefectureCode, SearchMode.PARTIAL);
            } catch (NtaLookupException e) {
                // 流量の関所・国税庁側の不調は、そこまでの結果で返す（画面は「試した検索」でどこまで行ったかを見せる）
                attempts.add(new Attempt(step[0], query, -1));
                log.info("会社候補: {} で中断 code={}", step[0], e.code());
                interrupted = true;
                break;
            }
            attempts.add(new Attempt(step[0], query, r.hits().size()));
            if (!r.hits().isEmpty()) {
                hits = r.hits();
                truncated = r.truncated();
                break;
            }
        }
        // 6. AI の読み —— 規則の段が全部外れ、しかも会社の名前だと言えるときだけ
        String aiReading = null;
        // 一覧の点検（車道 BATCH）は AI も別枠で数える —— 開単・柜台の枠を食わない（A の査読 #373）
        boolean batch = caller != null && caller.lane() == NtaLookupService.Lane.BATCH;
        if (hits.isEmpty() && !interrupted && CompanyNameVariants.looksLikeCompany(name) && ai.isAvailable(batch)) {
            List<String> readings = ai.readings(name, batch);
            int aiQueries = 0;
            for (String reading : readings) {
                if (aiQueries >= MAX_AI_QUERIES) break;
                boolean english = CompanyNameVariants.hasLatin(reading);
                if (!sent.add(english ? "E|" + reading : reading)) continue;
                aiQueries++;
                CorporationSearchResult r;
                try {
                    r = english
                            ? nta.searchCorporationsEnglishAs(caller, reading, prefectureCode)
                            : nta.searchCorporationsAs(caller, reading, prefectureCode, SearchMode.PARTIAL);
                } catch (NtaLookupException e) {
                    attempts.add(new Attempt("AI", reading, -1));
                    log.info("会社候補: AI の読みで中断 code={}", e.code());
                    break;
                }
                attempts.add(new Attempt("AI", reading, r.hits().size()));
                if (!r.hits().isEmpty()) {
                    hits = r.hits();
                    truncated = r.truncated();
                    aiReading = reading;
                    break;
                }
            }
        }
        if (hits.isEmpty()) return new Result(List.of(), attempts, false);

        // 並べる: 似ている度合い ＋ 地域 ＋ 閉鎖
        List<Candidate> ranked = new ArrayList<>();
        for (CorporationHit h : hits) {
            List<String> reasons = new ArrayList<>();
            double sim = CompanyNameVariants.similarity(name, h.name());
            if (aiReading != null) {
                // Cools と クールズ は字では似ていない —— AI の読みと比べた方を使い、そう書いておく
                sim = Math.max(sim, CompanyNameVariants.similarity(aiReading, h.name()));
                reasons.add("AI_READING");
            }
            reasons.add(sim >= 1.0 ? "NAME_EXACT" : sim >= 0.6 ? "NAME_PARTIAL" : "NAME_CLOSE");
            double score = sim;
            if (regionHint != null && !regionHint.isBlank()
                    && (contains(h.prefectureName(), regionHint) || contains(h.cityName(), regionHint)
                        || contains(regionHint, h.cityName()))) {
                score += 0.15;
                reasons.add("REGION");
            }
            if (h.closed()) {
                score -= 0.5;
                reasons.add("CLOSED");
            }
            ranked.add(new Candidate(h.corporateNumber(), h.registrationNumber(), h.name(), h.furigana(),
                    h.prefectureName(), h.cityName(), h.streetNumber(), h.postCode(), h.closed(), null, score, reasons));
        }
        ranked.sort(Comparator.comparingDouble(Candidate::score).reversed());
        List<Candidate> top = ranked.subList(0, Math.min(MAX_CANDIDATES, ranked.size()));

        // 登録状況を 1 回でまとめて
        List<String> numbers = top.stream().map(Candidate::registrationNumber)
                .filter(n -> n != null && InvoiceRegistrationNormalizer.isValid(n)).toList();
        Map<String, RegistrationStatus> reg = numbers.isEmpty() ? Map.of() : safeRegistrations(caller, numbers);
        List<Candidate> out = new ArrayList<>();
        for (Candidate c : top) {
            RegistrationStatus st = c.registrationNumber() == null ? null : reg.get(c.registrationNumber());
            Boolean registered = reg.isEmpty() ? null : st != null && st.registered();
            out.add(new Candidate(c.corporateNumber(), c.registrationNumber(), c.name(), c.furigana(), c.prefectureName(),
                    c.cityName(), c.streetNumber(), c.postCode(), c.closed(), registered, c.score(), c.reasons()));
        }
        return new Result(out, attempts, truncated);
    }

    /** 登録状況をまとめて引く。引けなければ空（＝不明。未登録と決めつけない） */
    private Map<String, RegistrationStatus> safeRegistrations(NtaLookupService.Caller caller, List<String> numbers) {
        try {
            Map<String, RegistrationStatus> out = new HashMap<>();
            for (RegistrationStatus st : nta.lookupRegistrationsAs(caller, numbers).results()) {
                out.put(st.registrationNumber(), st);
            }
            return out;
        } catch (NtaLookupException | IllegalArgumentException e) {
            log.info("会社候補: 登録状況を引けなかった（不明のまま返す） {}", e.getClass().getSimpleName());
            return Map.of();
        }
    }

    private static boolean contains(String hay, String needle) {
        return hay != null && needle != null && !hay.isBlank() && !needle.isBlank() && hay.contains(needle);
    }

    private static String nz(String s) {
        return s == null ? "" : s;
    }
}
