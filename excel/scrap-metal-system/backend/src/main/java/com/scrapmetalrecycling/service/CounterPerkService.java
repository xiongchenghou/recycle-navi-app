package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/**
 * 🔴 5 万以上の特典（大王 2026-10-25 問答卡・D 草稿 MreiqSQC51Cz1jxUbPMuZZ・通用「特典」へ範囲を広げた）。
 *
 * <ul>
 *   <li>品の開関は<b>全操作員</b>、増減・編集・並べ替え・分類・開場の動画は <b>ADMIN だけ</b>（呼び口の {@code @RequireRole} と
 *       {@code CurrentActorService.requireAdmin} で守る —— ここは権限を見ない）</li>
 *   <li>平板のトレイへ出すのは<b>開いている品の先頭 {@value #TRAY_MAX} 件</b>（後台の並び順）</li>
 *   <li>品を保存した取引の中で {@link PerkNameVoiceService#refreshAfterCommit} を呼ぶ（commit 後に名前の読み上げを作り直す）</li>
 * </ul>
 *
 * <p>名前の声の置き場 {@link PerkNameVoiceStore} もここが実装する（表の持ち主が 1 か所で書く）。</p>
 */
@Service
@RequiredArgsConstructor
public class CounterPerkService implements PerkNameVoiceStore {

    /** 平板のトレイの枚数（3×2・大王 10-25） */
    public static final int TRAY_MAX = 6;
    /** 写真の上限（前端が 1024px の JPEG へ縮めてから送る。縮め損ねた原寸を DB へ入れない） */
    static final int PHOTO_MAX_BYTES = 2 * 1024 * 1024;
    static final Set<String> PHOTO_TYPES = Set.of("image/jpeg", "image/png", "image/webp");
    /** 開場の動画。K＝看板娘（V225・大王 2026-11-21。盆が全部飲み物のときだけ・品が混じれば前端が B へ退く） */
    static final Set<String> VIDEOS = Set.of("A", "B", "C", "K");
    /** 特典の表示（V238・大王 2026-12-09 ⑬）: NEW＝新版／CLASSIC＝旧版／OFF＝出さない。読めなければ CLASSIC */
    static final Set<String> DISPLAY_MODES = Set.of("NEW", "CLASSIC", "OFF");
    static final String DISPLAY_MODE_FALLBACK = "CLASSIC";
    /** 特典を出す金額の下限（V185・大王 2026-10-28「做成后台可调」）。読めないときの値＝10 万円（大王 10-28 晚） */
    public static final int SPECIAL_MIN_FALLBACK = 100_000;
    /** 5,000 円未満はふだんの飲み物の段と重なって意味が無い。上は桁違いの打ち間違いを止める（V185 の CHECK と同じ） */
    static final int SPECIAL_MIN_LOW = 5_000;
    static final int SPECIAL_MIN_HIGH = 100_000_000;
    /** 盆を出しておく秒数（V226・大王 2026-11-23「要让我能自己设置跳转时间」・下拉）。読めないときの値＝10 秒（#1833 と同じ） */
    public static final int PICK_TIMEOUT_FALLBACK_SEC = 10;
    /** 管理頁の下拉に並ぶ秒数（大王 11-23 問答卡）。この外の値は断る */
    public static final List<Integer> PICK_TIMEOUT_CHOICES = List.of(10, 15, 20, 30, 45, 60);
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final PerkNameVoiceService nameVoices;

    public record Category(long id, String nameJa, String nameEn, boolean drink, int sortOrder, int perkCount) {}

    public record Perk(long id, long categoryId, String nameJa, String nameEn, boolean enabled, int sortOrder,
                       boolean hasPhoto, String photoVersion, String nameVoiceStatus) {}

    public record AdminState(List<Perk> perks, List<Category> categories, String openVideo, int trayMax, int specialMinYen,
                             int pickTimeoutSec, List<Integer> pickTimeoutChoices, String displayMode) {}

    /** 品の新規・編集。写真は base64（前端で縮めた JPEG）。{@code photoBase64} が null なら写真を変えない */
    public record PerkIn(Long categoryId, String nameJa, String nameEn, Boolean enabled,
                         String photoBase64, String photoContentType) {}

    public record CategoryIn(String nameJa, String nameEn, Boolean drink) {}

    /** 平板のトレイの 1 件。写真は data URL（受付は X-Counter-Key で叩くので img の src から直接は引けない） */
    public record TrayItem(long id, String nameJa, String nameEn, boolean drink, String photo) {}

    /** {@code specialMinYen} は特典を出す下限（平板はこの値で「特典か・ふだんの飲み物か」を決める）。{@code pickTimeoutSec} は盆を出しておく秒数（V226） */
    public record Tray(List<TrayItem> items, boolean allDrink, String openVideo, int specialMinYen, int pickTimeoutSec,
                       String displayMode) {}

    /** 受付へ写す、客が選んだ品の控え（名前は選んだ時点の写し） */
    public record ChosenPerk(long id, String nameJa, String nameEn, boolean drink) {}

    // ---------------------------------------------------------------- 後台

    @Transactional(readOnly = true)
    public AdminState adminState() {
        return new AdminState(perks(), categories(), openVideo(), TRAY_MAX, specialMinYen(), pickTimeoutSec(), PICK_TIMEOUT_CHOICES,
                displayMode());
    }

    @Transactional
    public Perk create(PerkIn in, String actor) {
        long category = requireCategory(in.categoryId());
        String nameJa = requireName(in.nameJa());
        int next = jdbc.queryForObject("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM counter_perks", Integer.class);
        LocalDateTime now = LocalDateTime.now(JST);
        Long id = jdbc.queryForObject("INSERT INTO counter_perks (category_id, name_ja, name_en, enabled, sort_order, "
                        + "created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
                Long.class, category, nameJa, blankToNull(in.nameEn()), in.enabled() == null || in.enabled(),
                next, now, actor, now, actor);
        if (in.photoBase64() != null) writePhoto(id, in.photoBase64(), in.photoContentType(), now);
        nameVoices.refreshAfterCommit(id);
        return perk(id);
    }

    @Transactional
    public Perk update(long id, PerkIn in, String actor) {
        Perk before = perk(id);
        long category = in.categoryId() == null ? before.categoryId() : requireCategory(in.categoryId());
        String nameJa = in.nameJa() == null ? before.nameJa() : requireName(in.nameJa());
        String nameEn = in.nameEn() == null ? before.nameEn() : blankToNull(in.nameEn());
        boolean enabled = in.enabled() == null ? before.enabled() : in.enabled();
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("UPDATE counter_perks SET category_id = ?, name_ja = ?, name_en = ?, enabled = ?, updated_at = ?, updated_by = ? "
                + "WHERE id = ?", category, nameJa, nameEn, enabled, now, actor, id);
        if (in.photoBase64() != null) writePhoto(id, in.photoBase64(), in.photoContentType(), now);
        // 読み上げるのは日本語名だけ —— 名前が変わったときだけ作り直す（写真・分類・開関では作らない）
        if (!nameJa.equals(before.nameJa())) nameVoices.refreshAfterCommit(id);
        return perk(id);
    }

    /** 開関（全操作員）。名前・写真には触れない */
    @Transactional
    public Perk setEnabled(long id, boolean enabled, String actor) {
        perk(id);
        jdbc.update("UPDATE counter_perks SET enabled = ?, updated_at = ?, updated_by = ? WHERE id = ?",
                enabled, LocalDateTime.now(JST), actor, id);
        return perk(id);
    }

    @Transactional
    public void delete(long id) {
        if (jdbc.update("DELETE FROM counter_perks WHERE id = ?", id) == 0)
            throw new ResourceNotFoundException("特典が見つかりません");
    }

    /** 並べ替え（放した瞬間に保存）。送られた順に 1..n を振る。全件そろっていなければ断る（古い画面の送信で順が崩れない） */
    @Transactional
    public List<Perk> reorder(List<Long> ids, String actor) {
        List<Long> current = jdbc.queryForList("SELECT id FROM counter_perks ORDER BY id FOR UPDATE", Long.class);
        if (ids == null || ids.size() != current.size() || !Set.copyOf(ids).equals(Set.copyOf(current)))
            throw new IllegalStateException("特典の一覧が変わりました。画面を読み直してください");
        LocalDateTime now = LocalDateTime.now(JST);
        for (int i = 0; i < ids.size(); i++)
            jdbc.update("UPDATE counter_perks SET sort_order = ?, updated_at = ?, updated_by = ? WHERE id = ?",
                    i + 1, now, actor, ids.get(i));
        return perks();
    }

    @Transactional
    public Category createCategory(CategoryIn in, String actor) {
        String nameJa = requireName(in.nameJa());
        requireUniqueCategory(nameJa, null);
        int next = jdbc.queryForObject("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM counter_perk_categories", Integer.class);
        LocalDateTime now = LocalDateTime.now(JST);
        Long id = jdbc.queryForObject("INSERT INTO counter_perk_categories (name_ja, name_en, is_drink, sort_order, "
                        + "created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
                Long.class, nameJa, blankToNull(in.nameEn()), Boolean.TRUE.equals(in.drink()), next, now, now, actor);
        return category(id);
    }

    @Transactional
    public Category updateCategory(long id, CategoryIn in, String actor) {
        Category before = category(id);
        String nameJa = in.nameJa() == null ? before.nameJa() : requireName(in.nameJa());
        requireUniqueCategory(nameJa, id);
        jdbc.update("UPDATE counter_perk_categories SET name_ja = ?, name_en = ?, is_drink = ?, updated_at = ?, updated_by = ? "
                        + "WHERE id = ?", nameJa, in.nameEn() == null ? before.nameEn() : blankToNull(in.nameEn()),
                in.drink() == null ? before.drink() : in.drink(), LocalDateTime.now(JST), actor, id);
        return category(id);
    }

    /** 分類を消す。品が残っていれば断る（品の分類を勝手に付け替えない） */
    @Transactional
    public void deleteCategory(long id) {
        Category c = category(id);
        if (c.perkCount() > 0) throw new IllegalStateException("この分類には特典が " + c.perkCount() + " 件あります。先に移すか消してください");
        jdbc.update("DELETE FROM counter_perk_categories WHERE id = ?", id);
    }

    @Transactional
    public String setOpenVideo(String video, String actor) {
        String v = video == null ? "" : video.trim().toUpperCase();
        if (!VIDEOS.contains(v)) throw new IllegalArgumentException("動画は A・B・C・看板娘（K）のどれかです");
        jdbc.update("UPDATE counter_perk_settings SET open_video = ?, updated_at = ?, updated_by = ? WHERE id = 1",
                v, LocalDateTime.now(JST), actor);
        return v;
    }

    /** 特典の表示を変える（ADMIN・V238）。NEW／CLASSIC／OFF のどれか（小文字も受ける） */
    @Transactional
    public String setDisplayMode(String mode, String actor) {
        String m = mode == null ? "" : mode.trim().toUpperCase();
        if (!DISPLAY_MODES.contains(m)) throw new IllegalArgumentException("表示は 新版（NEW）・旧版（CLASSIC）・出さない（OFF）のどれかです");
        jdbc.update("UPDATE counter_perk_settings SET display_mode = ?, updated_at = ?, updated_by = ? WHERE id = 1",
                m, LocalDateTime.now(JST), actor);
        return m;
    }

    /** 特典を出す金額の下限を変える（ADMIN）。5,000 円〜1 億円の整数 */
    @Transactional
    public int setSpecialMinYen(Integer yen, String actor) {
        if (yen == null || yen < SPECIAL_MIN_LOW || yen > SPECIAL_MIN_HIGH) {
            throw new IllegalArgumentException("金額は 5,000 円〜100,000,000 円で入れてください");
        }
        jdbc.update("UPDATE counter_perk_settings SET special_min_yen = ?, updated_at = ?, updated_by = ? WHERE id = 1",
                yen, LocalDateTime.now(JST), actor);
        return yen;
    }

    /** 盆を出しておく秒数を変える（ADMIN）。下拉の {@link #PICK_TIMEOUT_CHOICES} のどれか */
    @Transactional
    public int setPickTimeoutSec(Integer sec, String actor) {
        if (sec == null || !PICK_TIMEOUT_CHOICES.contains(sec)) {
            throw new IllegalArgumentException("待つ秒数は " + PICK_TIMEOUT_CHOICES + " 秒のどれかで選んでください");
        }
        jdbc.update("UPDATE counter_perk_settings SET pick_timeout_sec = ?, updated_at = ?, updated_by = ? WHERE id = 1",
                sec, LocalDateTime.now(JST), actor);
        return sec;
    }

    /** 写真の生バイト（PC の後台が見る） */
    @Transactional(readOnly = true)
    public Optional<Photo> photo(long id) {
        var rows = jdbc.queryForList("SELECT photo, photo_content_type FROM counter_perks WHERE id = ? AND photo IS NOT NULL", id);
        if (rows.isEmpty()) return Optional.empty();
        return Optional.of(new Photo((byte[]) rows.getFirst().get("photo"), (String) rows.getFirst().get("photo_content_type")));
    }

    public record Photo(byte[] bytes, String contentType) {}

    // ---------------------------------------------------------------- 平板・受付

    /**
     * 平板のトレイ（開いている品の先頭 {@value #TRAY_MAX} 件・後台の順）。0 件なら空 —— 平板は #1103 の底の帯へ戻る。
     * {@code allDrink} はトレイに<b>実際に出る</b>品が全部飲み物か（開場の言い回しを決める）。
     */
    @Transactional(readOnly = true)
    public Tray tray() {
        var rows = jdbc.queryForList("SELECT p.id, p.name_ja, p.name_en, c.is_drink, p.photo, p.photo_content_type "
                + "FROM counter_perks p JOIN counter_perk_categories c ON c.id = p.category_id "
                + "WHERE p.enabled ORDER BY p.sort_order, p.id LIMIT " + TRAY_MAX);
        List<TrayItem> items = new ArrayList<>();
        for (var r : rows) {
            byte[] bytes = (byte[]) r.get("photo");
            String photo = bytes == null ? null
                    : "data:" + r.get("photo_content_type") + ";base64," + Base64.getEncoder().encodeToString(bytes);
            items.add(new TrayItem(((Number) r.get("id")).longValue(), (String) r.get("name_ja"), (String) r.get("name_en"),
                    Boolean.TRUE.equals(r.get("is_drink")), photo));
        }
        return new Tray(items, !items.isEmpty() && items.stream().allMatch(TrayItem::drink), openVideo(), specialMinYen(), pickTimeoutSec(),
                displayMode());
    }

    /** 客が選んだ品（受付へ写す控え）。消された・閉じられた品は選べない */
    @Transactional(readOnly = true)
    public ChosenPerk chosen(long id) {
        var rows = jdbc.queryForList("SELECT p.id, p.name_ja, p.name_en, c.is_drink FROM counter_perks p "
                + "JOIN counter_perk_categories c ON c.id = p.category_id WHERE p.id = ? AND p.enabled", id);
        if (rows.isEmpty()) throw new IllegalStateException("この特典は今は選べません");
        var r = rows.getFirst();
        return new ChosenPerk(id, (String) r.get("name_ja"), (String) r.get("name_en"), Boolean.TRUE.equals(r.get("is_drink")));
    }

    // ---------------------------------------------------------------- PerkNameVoiceStore

    @Override
    public Optional<String> findJaName(long perkId) {
        return jdbc.queryForList("SELECT name_ja FROM counter_perks WHERE id = ?", String.class, perkId).stream().findFirst();
    }

    @Override
    public Optional<String> findNameVoiceText(long perkId) {
        return jdbc.queryForList("SELECT name_voice_text FROM counter_perks WHERE id = ?", String.class, perkId).stream()
                .filter(Objects::nonNull).findFirst();
    }

    /**
     * READY は「いまの名前から作る一文」と {@code text} が一致するときだけ書く —— 作っている間に名前が変わっていたら、
     * 遅れて届いた旧名の声を新しい名前へ付けない（新しい名前の作り直しが別に走っている）。
     * それ以外の状態は声と文を空にする（古い声を残さない）。
     */
    @Override
    public void saveNameVoice(long perkId, byte[] mp3, String text, Status status, String error) {
        String e = error == null ? null : error.length() > 500 ? error.substring(0, 500) : error;
        if (status == Status.READY) {
            Optional<String> name = findJaName(perkId);
            if (name.isEmpty() || mp3 == null || !PerkNameVoiceService.phraseFor(name.get()).equals(text)) return;
            jdbc.update("UPDATE counter_perks SET name_voice_status = 'READY', name_voice = ?, name_voice_text = ?, name_voice_error = NULL "
                    + "WHERE id = ? AND name_ja = ?", mp3, text, perkId, name.get());
            return;
        }
        jdbc.update("UPDATE counter_perks SET name_voice_status = ?, name_voice = NULL, name_voice_text = NULL, name_voice_error = ? "
                + "WHERE id = ?", status.name(), status == Status.FAILED ? e : null, perkId);
    }

    /** 出来上がった声（READY で、いまの名前から作った物だけ）。PC の「お客様が、○○をお選びです。」 */
    public Optional<byte[]> readyVoice(long perkId) {
        var rows = jdbc.queryForList("SELECT name_ja, name_voice, name_voice_text FROM counter_perks WHERE id = ? "
                + "AND name_voice_status = 'READY' AND name_voice IS NOT NULL", perkId);
        if (rows.isEmpty()) return Optional.empty();
        var r = rows.getFirst();
        boolean current = PerkNameVoiceService.phraseFor((String) r.get("name_ja")).equals(r.get("name_voice_text"));
        return current ? Optional.of((byte[]) r.get("name_voice")) : Optional.empty();
    }

    /** PC の札が「名前の声がある」を知る（無ければ pc_perk_generic）。名前が変わった後の古い声は数えない */
    public boolean nameVoiceReady(long perkId) {
        return readyVoice(perkId).isPresent();
    }

    // ---------------------------------------------------------------- 内部

    private List<Perk> perks() {
        return jdbc.query("SELECT id, category_id, name_ja, name_en, enabled, sort_order, photo IS NOT NULL AS has_photo, "
                        + "photo_updated_at, name_voice_status FROM counter_perks ORDER BY sort_order, id",
                (rs, n) -> new Perk(rs.getLong("id"), rs.getLong("category_id"), rs.getString("name_ja"), rs.getString("name_en"),
                        rs.getBoolean("enabled"), rs.getInt("sort_order"), rs.getBoolean("has_photo"),
                        version(rs.getObject("photo_updated_at", LocalDateTime.class)), rs.getString("name_voice_status")));
    }

    private Perk perk(long id) {
        return perks().stream().filter(p -> p.id() == id).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("特典が見つかりません"));
    }

    private List<Category> categories() {
        return jdbc.query("SELECT c.id, c.name_ja, c.name_en, c.is_drink, c.sort_order, "
                        + "(SELECT COUNT(*) FROM counter_perks p WHERE p.category_id = c.id) AS perk_count "
                        + "FROM counter_perk_categories c ORDER BY c.sort_order, c.id",
                (rs, n) -> new Category(rs.getLong("id"), rs.getString("name_ja"), rs.getString("name_en"),
                        rs.getBoolean("is_drink"), rs.getInt("sort_order"), rs.getInt("perk_count")));
    }

    private Category category(long id) {
        return categories().stream().filter(c -> c.id() == id).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("分類が見つかりません"));
    }

    private long requireCategory(Long id) {
        if (id == null) throw new IllegalArgumentException("分類を選んでください");
        return category(id).id();
    }

    private void requireUniqueCategory(String nameJa, Long self) {
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM counter_perk_categories WHERE btrim(name_ja) = ? AND id <> ?",
                Integer.class, nameJa, self == null ? -1L : self);
        if (n != null && n > 0) throw new IllegalStateException("同じ名前の分類があります");
    }

    private String openVideo() {
        return jdbc.queryForList("SELECT open_video FROM counter_perk_settings WHERE id = 1", String.class)
                .stream().findFirst().map(String::trim).orElse("B");
    }

    /** 後台の表示（V238）: NEW／CLASSIC／OFF。読めなければ旧版 */
    public String displayMode() {
        return jdbc.queryForList("SELECT display_mode FROM counter_perk_settings WHERE id = 1", String.class)
                .stream().findFirst().map(String::trim).filter(DISPLAY_MODES::contains).orElse(DISPLAY_MODE_FALLBACK);
    }

    private int specialMinYen() {
        return jdbc.queryForList("SELECT special_min_yen FROM counter_perk_settings WHERE id = 1", Integer.class)
                .stream().findFirst().orElse(SPECIAL_MIN_FALLBACK);
    }

    private int pickTimeoutSec() {
        return jdbc.queryForList("SELECT pick_timeout_sec FROM counter_perk_settings WHERE id = 1", Integer.class)
                .stream().findFirst().orElse(PICK_TIMEOUT_FALLBACK_SEC);
    }

    private void writePhoto(long id, String base64, String contentType, LocalDateTime now) {
        String type = contentType == null ? "" : contentType.trim().toLowerCase();
        if (!PHOTO_TYPES.contains(type)) throw new IllegalArgumentException("写真は JPEG・PNG・WebP です");
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(stripDataUrl(base64));
        } catch (IllegalArgumentException broken) {
            throw new IllegalArgumentException("写真を読めませんでした");
        }
        if (bytes.length == 0) throw new IllegalArgumentException("写真が空です");
        if (bytes.length > PHOTO_MAX_BYTES) throw new IllegalArgumentException("写真が大きすぎます（2MB まで）");
        jdbc.update("UPDATE counter_perks SET photo = ?, photo_content_type = ?, photo_updated_at = ? WHERE id = ?",
                bytes, type, now, id);
    }

    static String stripDataUrl(String base64) {
        int comma = base64.indexOf(',');
        return base64.startsWith("data:") && comma > 0 ? base64.substring(comma + 1) : base64;
    }

    private static String requireName(String name) {
        String n = name == null ? "" : name.trim();
        if (n.isEmpty()) throw new IllegalArgumentException("名前（日本語）を入れてください");
        if (n.length() > 60) throw new IllegalArgumentException("名前は 60 字までです");
        return n;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    private static String version(LocalDateTime at) {
        return at == null ? null : Long.toString(at.atZone(JST).toInstant().toEpochMilli());
    }
}
