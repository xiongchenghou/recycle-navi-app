package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.TempWeighSlipPayload;
import com.scrapmetalrecycling.dto.TempWeighSlipRequest;
import com.scrapmetalrecycling.dto.TempWeighSlipView;
import com.scrapmetalrecycling.util.PriceTaxMode;
import com.scrapmetalrecycling.util.SlipLineCalculator;
import com.scrapmetalrecycling.util.SlipTaxCalculator;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * 一時計量票（正式な伝票ではない計量の紙）。大王 2026-10-05（Q-20261005-04）。
 *
 * <p>🔴 <b>正式伝票・現金・台帳には一切触れない。</b>正式番号（{@code slip_no_seq}）も使わない。
 * このクラスと {@link TempWeighSlipRepository} は {@code SlipService} / {@code SlipMapper} に依存せず、
 * 守りは {@code TempWeighSlipGuardTest}（反方向の守衛）。</p>
 *
 * <p>紙に出るのは大王が確認した草稿（v3.1）どおり: 品名・正味・単価・金額、全行に単価があるときだけ税額と合計。
 * <b>正味・金額・税・合計は正式伝票と同じ 1 つの実装（{@link SlipLineCalculator}）で出す</b>（第二の口径を作らない）。
 * 金額・正味・行ごとの税区分はリクエストで受け取らない。</p>
 */
@Service
public class TempWeighSlipService {

    private static final Logger log = LoggerFactory.getLogger(TempWeighSlipService.class);
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    /** 1 枚（A5 の 1 頁）に載せる行数の上限。金額・税・合計の欄が増えたので、頁に収まる数に絞る（収まることは PDF のテストが読んで確かめる） */
    static final int MAX_ITEMS = 10;
    static final int MAX_NAME = 100;
    static final int MAX_CUSTOMER = 100;
    static final int MAX_PLATE = 20;
    static final int MAX_UNIT = 10;
    static final int MAX_REASON = 200;
    /** 紙に載せる税込合計の絶対値の上限（円）。行の上限（重量 99999.9 × 単価 9,999,999）を 20 行足しても桁あふれしない余裕を持たせる */
    static final BigDecimal MAX_TOTAL_AMOUNT = new BigDecimal("9999999999");
    static final int PAGE_MAX = 100;
    private static final Set<String> STATUSES = Set.of("ISSUED", "CONVERTED", "VOID");
    private static final Set<String> ROLES = Set.of("ADMIN", "OPERATOR");
    /** 正式伝票の作成時刻との照合に許す時計のずれ */
    private static final long CLOCK_SKEW_MINUTES = 5;

    private final TempWeighSlipRepository repo;
    private final ObjectMapper json;

    public TempWeighSlipService(TempWeighSlipRepository repo, ObjectMapper json) {
        this.repo = repo;
        this.json = json;
    }

    /** {@code replay=true} は同じ鍵・同じ内容の再送（新しい番号は取っていない） */
    public record Issued(long id, int tempNo, String tempNoLabel, boolean replay) {
    }

    /** 紙・画面に出す受付番号。「仮No. 0042」（大王 2026-10-05。T- は使わない） */
    public static String label(int tempNo) {
        return String.format("仮No. %04d", tempNo);
    }

    /** 番号だけ（HTTP ヘッダ・ファイル名のように日本語を入れたくない所用） */
    public static String numberOnly(int tempNo) {
        return String.format("%04d", tempNo);
    }

    /**
     * 権限は JWT の role 声明ではなく <b>DB の現在の role</b>（{@code CurrentActorService.requireActor}）で見る。
     * 声明は最長 24 時間古いことがある。
     */
    public CurrentActor requireOperator(CurrentActor actor) {
        if (actor == null || actor.role() == null || !ROLES.contains(actor.role())) {
            throw new ForbiddenOperationException("一時計量票を扱える権限がありません");
        }
        return actor;
    }

    // ─────────────────────────── 発行 ───────────────────────────

    /** 検証 → （同じ鍵の再送なら元の行）→ 取号 → 書き込み。検証は「品名があり総重が正の行が 1 行以上」だけ */
    @Transactional
    public Issued issue(CurrentActor actor, TempWeighSlipRequest request) {
        requireOperator(actor);
        TempWeighSlipPayload payload = normalize(request);
        String digest = digest(payload);
        UUID key = request.clientRequestId();

        var existing = repo.findByRequestId(key);
        if (existing.isPresent()) return replayOf(existing.get(), digest);

        // 一覧の「正味の合計」。1 行ごとの正味は 0 より大きいことを normalize が保証しているので、合計も 0 より大きい
        BigDecimal total = payload.items().stream().map(TempWeighSlipPayload.Item::netWeight)
                .reduce(BigDecimal.ZERO, BigDecimal::add).setScale(2, RoundingMode.HALF_UP);
        int tempNo = repo.nextTempNo();
        LocalDateTime now = LocalDateTime.now(JST);
        var inserted = repo.insertIfAbsent(tempNo, key, digest, payload.slipType(), toJson(payload), summary(payload),
                total, payload.customerName(), payload.plateNo(), actor.operatorId(), clip(actor.name(), 100), now);
        if (inserted.isEmpty()) {
            // 同じ鍵が同時に先に入った（二重押し）。元の行を返す。取った番号は欠番になる（許容）
            return replayOf(repo.findByRequestId(key).orElseThrow(), digest);
        }
        log.info("temp weigh slip issued tempNo={} operatorId={} items={}", tempNo, actor.operatorId(), payload.items().size());
        return new Issued(inserted.get(), tempNo, label(tempNo), false);
    }

    private Issued replayOf(TempWeighSlipRepository.Row row, String digest) {
        if (!row.requestDigest().equals(digest)) {
            // 同じ鍵なのに中身が違う。黙って古い紙を返さない
            throw new IllegalStateException("同じ操作の再送ですが内容が前回と違います。もう一度やり直してください");
        }
        return new Issued(row.id(), row.tempNo(), label(row.tempNo()), true);
    }

    // ─────────────────────────── 検証・正規化 ───────────────────────────

    /**
     * 型付きで受けた値を検証し、<b>正式伝票と同じ計算</b>で正味・金額・税額・合計を出して冻結用の値にする。
     * 未知の項目（金額・行ごとの税区分など）は Jackson の段階で捨てられている。
     *
     * <p>資格は「品名が空でなく、正味が 0 より大きい」行。<b>単価は要求しない</b>（空と 0 は別物）。
     * 1 行でも単価が空なら税額・合計は出さない（{@code null}）。0 は有効な単価で、金額 ¥0 として合計に入る。</p>
     *
     * <p>計算は {@link SlipLineCalculator}（正式伝票の {@code SlipService} と同一実装）を
     * {@code applyFiveYenRounding = true}（Web 経路＝仕入の 5 円向下取整あり）で呼ぶ。
     * 販売は<b>整単</b>の税区分（EXCL/INCL）を全行へ同じに当てる。行ごとの混在は作れない。</p>
     */
    static TempWeighSlipPayload normalize(TempWeighSlipRequest r) {
        if (r == null) throw new IllegalArgumentException("リクエストが空です");
        if (r.clientRequestId() == null) throw new IllegalArgumentException("clientRequestId が必要です");
        String type = r.slipType() == null ? "" : r.slipType().trim();
        if (!type.equals("PURCHASE") && !type.equals("SALE")) {
            throw new IllegalArgumentException("slipType は PURCHASE か SALE です");
        }
        boolean sale = type.equals("SALE");
        // 税区分・税率: 仕入は内税 10 固定なので受け取った値は見ない。販売だけ検証して使う
        String mode = sale ? PriceTaxMode.normalize(blankToNull(r.salePriceTaxMode(), 20, "単価の税区分")) : null;
        BigDecimal rate = sale ? saleRate(r.taxRate()) : SlipTaxCalculator.DEFAULT_TAX_RATE;

        List<TempWeighSlipRequest.Item> raw = r.items();
        if (raw == null || raw.isEmpty()) throw new IllegalArgumentException("品目が 1 行も無いので出せません");
        if (raw.size() > MAX_ITEMS) throw new IllegalArgumentException("品目は " + MAX_ITEMS + " 行までです");

        List<TempWeighSlipPayload.Item> items = new ArrayList<>();
        List<SlipLineCalculator.TaxLine> taxLines = new ArrayList<>();
        BigDecimal sum = BigDecimal.ZERO;
        boolean allPriced = true;
        int lineNo = 0;
        for (TempWeighSlipRequest.Item it : raw) {
            lineNo++;
            if (it == null) throw new IllegalArgumentException("空の品目行があります");
            String name = it.productName() == null ? "" : it.productName().trim();
            if (name.isEmpty()) throw new IllegalArgumentException("品名が空の行があります");
            if (name.length() > MAX_NAME) throw new IllegalArgumentException("品名が長すぎます");
            BigDecimal gross = it.grossWeight();
            if (gross == null || gross.signum() <= 0) throw new IllegalArgumentException("総重は 0 より大きい値です: " + name);
            checkScale(gross, 2, "総重", name);
            checkScale(it.emptyWeight(), 2, "皮重", name);
            checkScale(it.weightDeduction(), 2, "重量引", name);
            checkScale(it.dustRate(), 4, "ダスト率", name);
            checkScale(it.unitPrice(), 2, "単価", name);
            String unit = it.unit() == null || it.unit().isBlank() ? "kg" : it.unit().trim();
            if (unit.length() > MAX_UNIT) throw new IllegalArgumentException("単位が長すぎます");

            // 範囲検証と計算は正式伝票と同じ 1 つの実装。金額（amount）は渡さない＝調整行は作れない
            var in = new SlipLineCalculator.Input(name, gross, it.emptyWeight(), it.dustRate(), it.weightDeduction(),
                    it.unitPrice(), null, mode);
            SlipLineCalculator.Line line = SlipLineCalculator.compute(lineNo, in, type, true);
            if (line.netWeight().signum() <= 0) {
                throw new IllegalArgumentException("正味重量が 0 です（総重・皮重・ダスト・重量引を確かめてください）: " + name);
            }
            boolean priced = it.unitPrice() != null;
            BigDecimal amount = priced ? line.amount() : null;
            if (priced) {
                sum = sum.add(amount);
                taxLines.add(new SlipLineCalculator.TaxLine(amount, mode == null ? "EXCL" : mode));
            } else {
                allPriced = false;
            }
            items.add(new TempWeighSlipPayload.Item(name, gross.setScale(2, RoundingMode.UNNECESSARY),
                    scaled(it.emptyWeight(), 2), scaled(it.dustRate(), 4), line.dustDeduction(),
                    scaled(it.weightDeduction(), 2), line.netWeight(), scaled(it.unitPrice(), 2), amount, unit));
        }

        BigDecimal total = null;
        BigDecimal tax = null;
        if (allPriced) {
            SlipTaxCalculator.Totals t = SlipLineCalculator.totalsOf(type, sum, taxLines, rate, true);
            if (t.totalAmount().abs().compareTo(MAX_TOTAL_AMOUNT) > 0) {
                throw new IllegalArgumentException("合計金額が大きすぎます");
            }
            total = t.totalAmount();
            tax = t.taxAmount();
        }
        return new TempWeighSlipPayload(type, blankToNull(r.customerName(), MAX_CUSTOMER, "客先名"),
                blankToNull(r.plateNo(), MAX_PLATE, "車号"), mode, rate, total, tax, List.copyOf(items));
    }

    /** 販売の税率(%)。空は会社既定の 10。0〜100 の外は<b>黙って 10 に落とさず</b>拒否する（紙の税額が静かに変わらないように） */
    private static BigDecimal saleRate(BigDecimal requested) {
        if (requested == null) return SlipTaxCalculator.DEFAULT_TAX_RATE;
        if (requested.signum() < 0 || requested.compareTo(new BigDecimal("100")) > 0) {
            throw new IllegalArgumentException("税率は 0〜100 の範囲で指定してください");
        }
        checkScale(requested, 2, "税率", "");
        return requested;
    }

    /** 小数の桁数の上限（末尾の 0 は数えない）。null は検査しない */
    private static void checkScale(BigDecimal v, int max, String what, String name) {
        if (v == null) return;
        if (v.stripTrailingZeros().scale() > max) {
            throw new IllegalArgumentException(what + "は小数 " + max + " 位までです" + (name.isEmpty() ? "" : ": " + name));
        }
    }

    private static BigDecimal scaled(BigDecimal v, int scale) {
        return v == null ? null : v.setScale(scale, RoundingMode.UNNECESSARY);
    }

    private static String blankToNull(String s, int max, String what) {
        if (s == null) return null;
        String t = s.trim();
        if (t.isEmpty()) return null;
        if (t.length() > max) throw new IllegalArgumentException(what + "が長すぎます");
        return t;
    }

    /**
     * 同じ鍵の再送の内容照合。<b>正規化した「入力」</b>から作る（クライアントの書き方の揺れに左右されず、
     * 計算の結果は含めない＝後で計算規則が変わっても同じ再送を別物と誤認しない）。
     */
    static String digest(TempWeighSlipPayload p) {
        StringBuilder sb = new StringBuilder();
        sb.append(p.slipType()).append('\n').append(p.customerName() == null ? "" : p.customerName()).append('\n')
                .append(p.plateNo() == null ? "" : p.plateNo()).append('\n')
                .append(p.salePriceTaxMode() == null ? "" : p.salePriceTaxMode()).append('\n')
                .append(p.taxRate() == null ? "" : p.taxRate().stripTrailingZeros().toPlainString()).append('\n');
        for (TempWeighSlipPayload.Item it : p.items()) {
            sb.append(it.productName()).append('\t').append(plain(it.grossWeight())).append('\t')
                    .append(plain(it.emptyWeight())).append('\t').append(plain(it.dustRate())).append('\t')
                    .append(plain(it.weightDeduction())).append('\t').append(plain(it.unitPrice())).append('\t')
                    .append(it.unit()).append('\n');
        }
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(sb.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** 空（null）と 0 を<b>区別して</b>書く（単価の空と 0 は別の紙になる） */
    private static String plain(BigDecimal v) {
        return v == null ? "-" : v.stripTrailingZeros().toPlainString();
    }

    /** 一覧用の要約。応用側で 200 字に収める（列は VARCHAR(200)） */
    static String summary(TempWeighSlipPayload p) {
        TempWeighSlipPayload.Item first = p.items().get(0);
        String s = first.productName() + " " + first.netWeight().stripTrailingZeros().toPlainString() + first.unit();
        if (p.items().size() > 1) s += " 他" + (p.items().size() - 1) + "件";
        return s.length() <= 200 ? s : s.substring(0, 200);
    }

    private String toJson(TempWeighSlipPayload p) {
        try {
            return json.writeValueAsString(p);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("冻結内容を作れませんでした", e);
        }
    }

    private TempWeighSlipPayload payloadOf(TempWeighSlipRepository.Row row) {
        try {
            return json.readValue(row.payloadJson(), TempWeighSlipPayload.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("保存された内容を読めません（一時計量票 " + label(row.tempNo()) + "）", e);
        }
    }

    private static String clip(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max);
    }

    // ─────────────────────────── 読む ───────────────────────────

    public record Page(List<TempWeighSlipView> items, long total, int page, int size) {
    }

    @Transactional(readOnly = true)
    public Page list(CurrentActor actor, String status, int page, int size) {
        requireOperator(actor);
        String st = status == null || status.isBlank() ? "ISSUED" : status.trim();
        if (!STATUSES.contains(st)) throw new IllegalArgumentException("status は ISSUED / CONVERTED / VOID のどれかです");
        int sz = Math.min(Math.max(size, 1), PAGE_MAX);
        int pg = Math.max(page, 1);
        var rows = repo.list(st, sz, (pg - 1) * sz);
        var nos = slipNos(rows);
        List<TempWeighSlipView> items = rows.stream().map(r -> view(r, false, nos)).toList();
        return new Page(items, repo.count(st), pg, sz);
    }

    @Transactional(readOnly = true)
    public TempWeighSlipView get(CurrentActor actor, long id) {
        requireOperator(actor);
        return view(require(id), true);
    }

    private TempWeighSlipRepository.Row require(long id) {
        return repo.findById(id).orElseThrow(() -> new ResourceNotFoundException("一時計量票が見つかりません: " + id));
    }

    /** 転記先の伝票番号を 1 回の SELECT でまとめて引く（正式伝票は読むだけ） */
    private Map<Long, Integer> slipNos(List<TempWeighSlipRepository.Row> rows) {
        var ids = rows.stream().map(TempWeighSlipRepository.Row::convertedSlipId).filter(Objects::nonNull).distinct().toList();
        Map<Long, Integer> out = new HashMap<>();
        for (var s : repo.findSlipsForLink(ids)) if (s.slipNo() != null) out.put(s.id(), s.slipNo());
        return out;
    }

    private TempWeighSlipView view(TempWeighSlipRepository.Row r, boolean withItems) {
        return view(r, withItems, slipNos(List.of(r)));
    }

    private TempWeighSlipView view(TempWeighSlipRepository.Row r, boolean withItems, Map<Long, Integer> slipNos) {
        // 金額・税・合計は冻結した内容から読む（一覧は最大 100 行。JSON を開くだけで再計算はしない）
        TempWeighSlipPayload p = payloadOf(r);
        return new TempWeighSlipView(r.id(), r.tempNo(), label(r.tempNo()), r.status(), r.slipType(), r.itemSummary(),
                r.totalWeight(), p.totalAmount(), p.taxAmount(), p.priceComplete(), p.salePriceTaxMode(), p.taxRate(),
                r.customerName(), r.plateNo(), r.operatorName(), r.issuedAt(), r.printCount(),
                r.convertedSlipId(), r.convertedSlipId() == null ? null : slipNos.get(r.convertedSlipId()),
                r.convertedAt(), r.convertSource(), withItems ? p.items() : null);
    }

    // ─────────────────────────── 印刷（冻結内容から描く） ───────────────────────────

    /** 紙に描くための材料。作廃した臨時条は紙にしない */
    public record PrintMaterial(int tempNo, TempWeighSlipPayload payload, LocalDateTime issuedAt) {
    }

    /** プレビュー用: 回数を増やさない（GET から呼ぶ。閲覧・先読み・再読込で数えない） */
    @Transactional(readOnly = true)
    public PrintMaterial material(CurrentActor actor, long id) {
        requireOperator(actor);
        TempWeighSlipRepository.Row row = require(id);
        if ("VOID".equals(row.status())) throw new IllegalStateException("作廃済みの一時計量票は紙にできません");
        return new PrintMaterial(row.tempNo(), payloadOf(row), row.issuedAt());
    }

    /** 印刷の確定: 回数を 1 増やす（POST /print が、PDF を作れた後に呼ぶ） */
    @Transactional
    public void recordPrinted(CurrentActor actor, long id) {
        requireOperator(actor);
        repo.markPrinted(id, LocalDateTime.now(JST));
    }

    // ─────────────────────────── 正式伝票への関連づけ ───────────────────────────

    /**
     * 正式な開単が保存できた後の関連づけ。<b>比較して更新（CAS）で冪等</b>。
     * <ul>
     *   <li>同じ {@code slipId} の再送は 200（何もせず現状を返す）</li>
     *   <li>別の {@code slipId} は 409（同じ称重から 2 枚目の正式伝票は認めない）</li>
     *   <li>正式伝票は存在し・作廃でなく・種別が同じで・臨時条より前に作られていないこと</li>
     * </ul>
     * 正式伝票へは<b>読むだけ</b>（専用 SELECT）。{@code manual} は「手で転記済みにする」で、同じ検証を通り、来歴を残す。
     */
    @Transactional
    public TempWeighSlipView link(CurrentActor actor, long id, long slipId, boolean manual) {
        requireOperator(actor);
        TempWeighSlipRepository.Row row = require(id);
        if ("CONVERTED".equals(row.status())) return sameLinkOrConflict(row, slipId);
        if ("VOID".equals(row.status())) throw new IllegalStateException("作廃済みの一時計量票は転記できません");

        var slip = repo.findSlipForLink(slipId)
                .orElseThrow(() -> new ResourceNotFoundException("正式伝票が見つかりません: " + slipId));
        if ("VOID".equals(slip.status())) throw new IllegalStateException("作廃済みの伝票へは関連づけられません");
        if (!row.slipType().equals(slip.slipType())) {
            throw new IllegalStateException("仕入／販売の種別が一時計量票と違う伝票です");
        }
        if (slip.createdAt() != null && slip.createdAt().isBefore(row.issuedAt().minusMinutes(CLOCK_SKEW_MINUTES))) {
            throw new IllegalStateException("この一時計量票より前に作られた伝票へは関連づけられません");
        }
        int n;
        try {
            n = repo.casConvert(id, slipId, LocalDateTime.now(JST), clip(actor.name(), 100), manual ? "MANUAL" : "AUTO_LINK");
        } catch (DuplicateKeyException claimed) {
            throw new IllegalStateException("この伝票は別の一時計量票に関連づけ済みです");
        }
        if (n == 0) return sameLinkOrConflict(require(id), slipId); // 同時に誰かが先に更新した
        log.info("temp weigh slip linked tempNo={} slipId={} source={}", row.tempNo(), slipId, manual ? "MANUAL" : "AUTO_LINK");
        return view(require(id), false);
    }

    private TempWeighSlipView sameLinkOrConflict(TempWeighSlipRepository.Row row, long slipId) {
        if ("CONVERTED".equals(row.status()) && row.convertedSlipId() != null && row.convertedSlipId() == slipId) {
            return view(row, false);
        }
        if ("VOID".equals(row.status())) throw new IllegalStateException("作廃済みの一時計量票は転記できません");
        throw new IllegalStateException("この一時計量票は別の伝票へ転記済みです");
    }

    // ─────────────────────────── 作廃 ───────────────────────────

    /** 未転記のときだけ作廃できる（CAS）。作廃済みへの再送は 200、転記済みは 409 */
    @Transactional
    public TempWeighSlipView voidSlip(CurrentActor actor, long id, String reason) {
        requireOperator(actor);
        String why = reason == null ? "" : reason.trim();
        if (why.isEmpty()) throw new IllegalArgumentException("作廃の理由が必要です");
        if (why.length() > MAX_REASON) throw new IllegalArgumentException("作廃の理由が長すぎます");
        TempWeighSlipRepository.Row row = require(id);
        if ("VOID".equals(row.status())) return view(row, false);
        if ("CONVERTED".equals(row.status())) throw new IllegalStateException("転記済みの一時計量票は作廃できません");
        int n = repo.casVoid(id, LocalDateTime.now(JST), clip(actor.name(), 100), why);
        if (n == 0) {
            TempWeighSlipRepository.Row now = require(id);
            if ("VOID".equals(now.status())) return view(now, false);
            throw new IllegalStateException("この一時計量票は転記済みになりました。作廃できません");
        }
        log.info("temp weigh slip voided tempNo={}", row.tempNo());
        return view(require(id), false);
    }
}
