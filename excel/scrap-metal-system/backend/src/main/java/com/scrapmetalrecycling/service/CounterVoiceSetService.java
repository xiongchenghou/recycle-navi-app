package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CounterVoiceSetRepository;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * OCR の声の人を後台で選ぶ（大王 2026-10-28 問答卡・10-29 既定 Poppy）。
 *
 * <p>3 つの選択: 案内（日本語だけ替わる・英語の案内は今の録音のまま）・スロット日本語・スロット英語
 * （日本語以外の画面＝英語・中国語はスロット英語を流す）。保存した次のお客様から効く。</p>
 *
 * <p>🔴 <b>選べる声の一覧はここだけ</b>。録音は前端 {@code public/voice/{key}/{句}-{lang}.mp3}。
 * 録音が無い句は前端が Bonnie へ戻す（声を変えても黙らない）。
 * 春日部つむぎ・WhiteCUL は公式の利用規約を人の目で確かめていないので一覧に入れない（大王 10-28「核不过就不进候选」）。</p>
 */
@Service
public class CounterVoiceSetService {

    public static final String DEFAULT_GUIDE = "bp_bonnie";
    public static final String DEFAULT_SLOT = "bp_poppy";
    public static final String DEFAULT_SLOT_EN = "bp_poppy";

    /** 声の素性。credit は VOICEVOX だけ（規約が求める「VOICEVOX:キャラ名」の表記） */
    public record Voice(String key, String labelJa, String engine, String credit, List<String> langs) { }

    static final List<Voice> VOICES = List.of(
            new Voice("bp_bonnie", "Bonnie（やさしい・今の案内の声）", "BYTEPLUS", null, List.of("ja", "en")),
            new Voice("bp_poppy", "Poppy（明るいナレーション）", "BYTEPLUS", null, List.of("ja", "en")),
            new Voice("bp_minimi", "Minimi（明るく元気）", "BYTEPLUS", null, List.of("ja", "en")),
            new Voice("vv_metan", "四国めたん（あまあま）", "VOICEVOX", "VOICEVOX:四国めたん", List.of("ja")),
            new Voice("vv_sora", "九州そら（あまあま）", "VOICEVOX", "VOICEVOX:九州そら", List.of("ja")),
            new Voice("vv_himari", "冥鳴ひまり", "VOICEVOX", "VOICEVOX:冥鳴ひまり", List.of("ja")),
            new Voice("vv_nana", "春歌ナナ", "VOICEVOX", "VOICEVOX:春歌ナナ", List.of("ja")),
            new Voice("vv_hanamaru", "満別花丸（元気）", "VOICEVOX", "VOICEVOX:満別花丸", List.of("ja")),
            new Voice("vv_hau", "雨晴はう", "VOICEVOX", "VOICEVOX:雨晴はう", List.of("ja")),
            new Voice("en_dacey", "Dacey（英語ネイティブ）", "BYTEPLUS", null, List.of("en")),
            new Voice("en_skye", "Skye（英語ネイティブ）", "BYTEPLUS", null, List.of("en")),
            new Voice("en_stokie", "Stokie（英語ネイティブ）", "BYTEPLUS", null, List.of("en")),
            new Voice("en_nadia", "Nadia（英語ネイティブ）", "BYTEPLUS", null, List.of("en")));

    /** 下拉の 1 項目。BytePlus の 3 人は日本語・英語の両方に出る（同じ人が両方を話す） */
    public record OptionOut(String key, String lang, String labelJa, String engine, String credit) { }

    public record StateOut(String guideVoice, String slotVoice, String slotVoiceEn,
                           LocalDateTime updatedAt, String updatedBy) { }

    /** 端末へ。誰が変えたかは渡さない。credits は待機画面の右下に出す「VOICEVOX:キャラ名」（選んだ声に VOICEVOX が無ければ空） */
    public record AgentOut(String guideVoice, String slotVoice, String slotVoiceEn, List<String> credits) { }

    public record ChangeIn(String guideVoice, String slotVoice, String slotVoiceEn) { }

    private final CounterVoiceSetRepository repo;

    public CounterVoiceSetService(CounterVoiceSetRepository repo) {
        this.repo = repo;
    }

    public List<OptionOut> options() {
        List<OptionOut> out = new ArrayList<>();
        for (String lang : List.of("ja", "en")) {
            for (Voice v : VOICES) {
                if (v.langs().contains(lang)) {
                    out.add(new OptionOut(v.key(), lang, v.labelJa(), v.engine(), v.credit()));
                }
            }
        }
        return out;
    }

    public StateOut state() {
        return repo.find()
                .map(r -> new StateOut(known(r.guideVoice(), "ja", DEFAULT_GUIDE), known(r.slotVoice(), "ja", DEFAULT_SLOT),
                        known(r.slotVoiceEn(), "en", DEFAULT_SLOT_EN), r.updatedAt(), r.updatedBy()))
                .orElse(new StateOut(DEFAULT_GUIDE, DEFAULT_SLOT, DEFAULT_SLOT_EN, null, null));
    }

    public AgentOut forAgent() {
        StateOut s = state();
        return new AgentOut(s.guideVoice(), s.slotVoice(), s.slotVoiceEn(),
                creditsOf(List.of(s.guideVoice(), s.slotVoice(), s.slotVoiceEn())));
    }

    /** 選んだ声のうち規約が表記を求めるもの（VOICEVOX）の署名。同じ人は 1 回・案内→スロットの順 */
    static List<String> creditsOf(List<String> keys) {
        List<String> out = new ArrayList<>();
        for (String key : keys) {
            VOICES.stream().filter(v -> v.key().equals(key) && v.credit() != null).findFirst()
                    .map(Voice::credit).filter(c -> !out.contains(c)).ifPresent(out::add);
        }
        return out;
    }

    @Transactional
    public StateOut change(ChangeIn in, String by) {
        if (in == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "声の指定がありません");
        }
        StateOut cur = state();
        String guide = pick(in.guideVoice(), "ja", cur.guideVoice());
        String slot = pick(in.slotVoice(), "ja", cur.slotVoice());
        String slotEn = pick(in.slotVoiceEn(), "en", cur.slotVoiceEn());
        repo.upsert(guide, slot, slotEn, by, LocalDateTime.now(JstBusinessDate.ZONE));
        return state();
    }

    /** 送られた欄だけ変える。一覧に無い声・その言葉を話さない声は 400 */
    private static String pick(String requested, String lang, String current) {
        if (requested == null) {
            return current;
        }
        if (!speaks(requested, lang)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "選べない声です: " + lang);
        }
        return requested;
    }

    static boolean speaks(String key, String lang) {
        return VOICES.stream().anyMatch(v -> v.key().equals(key) && v.langs().contains(lang));
    }

    /** 一覧から外した声が表に残っていても、既定へ戻して渡す（端末が無い録音を探しに行かない） */
    private static String known(String key, String lang, String fallback) {
        return speaks(key, lang) ? key : fallback;
    }
}
