package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.entity.CompetitorDailyReportLog;
import com.scrapmetalrecycling.mapper.CompetitorDailyReportLogMapper;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.text.NumberFormat;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;
import java.util.stream.Collectors;

/**
 * 「今日、値段を見直したほうがよい品目」だけを 1 通にまとめて送る。
 *
 * <p><b>鳴らすものが無い日は送らない。</b>毎日「異常なし」が届くと、
 * 本当に届いた日にも開かなくなる。</p>
 *
 * <p><b>前回と同じ顔ぶれの日も送らない（V66）。</b> 上の一文は長らく
 * 「静かな日」しか守っておらず、<b>うるさい日が続く</b>ほうには何の防護も無かった。
 * 自社の単価は月に数回しか動かず、サンビームは週 1 回しか更新しないので、
 * いちど乖離が出れば同じ 10 数件が毎朝そのまま届き続ける ——
 * 開かなくなる理由としては「毎日『異常なし』」とまったく同じで、
 * しかもこちらは<b>本物の候補</b>を含んでいるぶん損が大きい。</p>
 *
 * <p>ここへ渡ってくるのは 6 つのゲートを全部通り、かつ ±8% を超えた行だけ。
 * 大阪（大畑）の行・未確認の対照・「45〜」の下限表示・11 日以上更新の無い行は
 * すでに除かれている。</p>
 */
@Service
@RequiredArgsConstructor
public class CompetitorDailyReportService {

    private static final Logger log = LoggerFactory.getLogger(CompetitorDailyReportService.class);

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final NotificationService notificationService;
    private final CompetitorDailyReportLogMapper reportLogMapper;

    /** 画面のバッジと同じ文言にする。人が突き合わせるので表記を割らない */
    private static final Map<String, String> WHERE = Map.of(
            "SHINEI",  "新栄通商（藤沢）",
            "SUNBEAM", "サンビーム（相模原）",
            "OHATA",   "大畑商事（大阪）");

    static String buildReport(List<CompetitorPriceComparison.Gap> gaps,
                              Map<Long, String> productNames,
                              LocalDate today) {
        if (gaps == null || gaps.isEmpty()) return null;

        NumberFormat yen = NumberFormat.getNumberInstance(Locale.JAPAN);
        StringBuilder sb = new StringBuilder();
        sb.append("【競合価格】").append(today).append(" 見直し候補\n\n");

        appendGroup(sb, yen, productNames, gaps, "WE_ARE_LOWER",
                "■ 自社が安い（お客様がよそへ流れる向き）");
        appendGroup(sb, yen, productNames, gaps, "WE_ARE_HIGHER",
                "■ 自社が高い（利益が削れる向き）");

        sb.append("\n※ 神奈川県内・税込換算・等級確認済み・10日以内に更新・同一単位の確定価格のみを比較しています。\n");
        sb.append("※ 基準は県内で一番高い店の価格です（お客様はそこへ行くため）。\n");
        return sb.toString();
    }

    private static void appendGroup(StringBuilder sb, NumberFormat yen,
                                    Map<Long, String> names,
                                    List<CompetitorPriceComparison.Gap> gaps,
                                    String direction, String heading) {
        List<CompetitorPriceComparison.Gap> group = gaps.stream()
                .filter(g -> direction.equals(g.direction())).toList();
        if (group.isEmpty()) return;

        sb.append(heading).append("\n");
        for (CompetitorPriceComparison.Gap g : group) {
            sb.append("  ・").append(names.getOrDefault(g.ourProductId(), "品目#" + g.ourProductId()))
              .append("  自社 ¥").append(yen.format(g.ourPrice()))
              .append(" / ").append(WHERE.getOrDefault(g.benchmarkCompetitorCode(), g.benchmarkCompetitorCode()))
              .append(" ¥").append(yen.format(g.benchmarkPrice()))
              .append("  (").append(g.diffPercent()).append("%)\n");
        }
        sb.append("\n");
    }

    /**
     * その日の見直し候補を 1 本の文字列にする（防重複の鍵）。
     *
     * <p><b>持つのは「誰が・どちら向きに」だけで、幅は持たない。</b>
     * 「銅A が -9% から -15% になった」を再送の理由にすると、相手の値が毎日わずかに
     * 揺れる品目だけで毎朝鳴る（自社の単価は動かないので、差はそのまま相手の揺れになる）。
     * 帯で刻んでも、境界をまたいで揺れる 1 品目が同じことを起こす。
     * 幅は画面にいつでも出ているので、日報が答えるのは
     * <b>「見る顔ぶれが変わったか」</b>だけにする。</p>
     *
     * <p>並べ替えるのは、{@code gapsOf} が返す順序に依存しないため
     * ——順序が違うだけで「変わった」と誤判定すると防重複が効かない。</p>
     */
    static String signatureOf(List<CompetitorPriceComparison.Gap> gaps) {
        if (gaps == null || gaps.isEmpty()) return "";
        return gaps.stream()
                .map(g -> g.ourProductId() + ":" + g.direction())
                .distinct()
                .sorted()
                .collect(Collectors.joining(","));
    }

    /**
     * 最後に報告した状態の signature。まだ 1 度も報告していなければ {@code null}。
     *
     * <p>読めなかったときは<b>送る側へ倒す</b>（{@code null} を返す）。
     * ここで安全側＝「送らない」にすると、DB の一時的な不調が
     * <b>候補を黙って握り潰す</b>ことになる。二重に届くほうが、届かないより軽い。
     * 倒したことは WARN で残す（防護が隠蔽装置にならないように）。</p>
     */
    private String lastReportedSignature() {
        try {
            LambdaQueryWrapper<CompetitorDailyReportLog> qw = new LambdaQueryWrapper<>();
            qw.orderByDesc(CompetitorDailyReportLog::getId).last("LIMIT 1");
            CompetitorDailyReportLog last = reportLogMapper.selectOne(qw);
            return last != null ? last.getSignature() : null;
        } catch (Exception e) {
            log.warn("競合価格日報: 前回送信内容を読めませんでした（{}）。"
                    + "防重複を諦めて送信します（握り潰すより二重送信のほうが軽い）。", e.getMessage());
            return null;
        }
    }

    /**
     * 「ここまで報告済み」の基準を進める。
     *
     * <p>刻むのは<b>実際に届いた日</b>と<b>候補が消えた日</b>だけ。
     * メールも Slack も失敗した朝に刻むと、その候補は集合が変わるまで永久に沈黙する
     * （V41 の売掛金リマインダが同じ理由で「送信に成功した朝だけ標記を刻む」形にしている）。</p>
     *
     * <p>書き込みの失敗は握って WARN に留める —— 送信そのものは済んでおり、
     * ここで例外を投げると呼び出し元（スクレイパの定時便）を巻き込む。
     * 刻めなかった場合は翌日そのまま再送になる（安全側）。</p>
     */
    private void recordReported(LocalDate today, String signature, int gapCount) {
        try {
            reportLogMapper.insert(CompetitorDailyReportLog.builder()
                    .reportDate(today)
                    .signature(signature)
                    .gapCount(gapCount)
                    .createdAt(LocalDateTime.now(JST))
                    .build());
        } catch (Exception e) {
            log.warn("競合価格日報: 送信状態を記録できませんでした（{}）。"
                    + "明日は同じ内容でももう一度送られます。", e.getMessage());
        }
    }

    /**
     * 送る。<b>戻り値を捨てない</b> — 送信系は例外を投げずに false を返す作りなので、
     * 戻り値を見ないと「送ったつもり」になる。
     *
     * <p>送らない場合が 2 つある。どちらも<b>計算はしたうえで</b>送信だけを止める:</p>
     * <ol>
     *   <li>見直し候補が 1 件も無い日（従来どおり）。次に候補が出たら必ず送れるよう、
     *       空の signature を基準として刻む ——「消えて、また出た」は知らせる価値がある</li>
     *   <li>前回送った顔ぶれと同じ日（V66）。基準はすでに正しいので何も刻まない</li>
     * </ol>
     */
    public void sendDailyReport(List<CompetitorPriceComparison.Gap> gaps,
                               Map<Long, String> productNames,
                               LocalDate today) {
        String signature = signatureOf(gaps);
        String lastSignature = lastReportedSignature();

        String body = buildReport(gaps, productNames, today);
        if (body == null) {
            log.info("競合価格日報: 見直し候補なし。送信しません。");
            if (!signature.equals(lastSignature)) {
                recordReported(today, signature, 0);
            }
            return;
        }

        if (signature.equals(lastSignature)) {
            log.info("競合価格日報: 前回送信時と同じ顔ぶれ（{} 件: {}）のため送信しません。"
                            + "差の幅は画面で見られます。",
                    gaps.size(), signature);
            return;
        }

        String subject = "【競合価格】" + today + " 見直し候補 " + gaps.size() + " 件";
        boolean sent = notificationService.notifyCompetitorDailyReport(lastSignature, signature, subject, body);

        if (!sent) {
            log.error("競合価格日報: メールも Slack も送れませんでした。候補 {} 件が誰にも届いていません。"
                            + "通知台账から設定確認後に再送できます。",
                    gaps.size());
            return;
        }
        recordReported(today, signature, gaps.size());
    }
}
