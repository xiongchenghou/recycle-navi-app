package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.SlipPhotoService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.List;

/**
 * 伝票そのものの写真。
 *
 * <p>{@code SlipController} に相乗りしないのは、あちらが {@code CurrentActorService} を
 * 依存に持たないから。34 端点ぶんの構築子を触らずに済ませる。
 * リテラルの {@code /slips/photo-thumbs} はテンプレートの {@code /slips/{id}} より
 * 優先されるので衝突しない（既存の {@code /slips/search} と同じ）。</p>
 *
 * <h2>権限</h2>
 * <ul>
 *   <li>閲覧・追加 = ログインしていれば誰でも。現場で撮るのが仕事なので締め出さない</li>
 *   <li><b>削除 = ADMIN のみ。</b> 物証を消すのは不可逆なので、伝票の物理削除
 *       （{@code DELETE /slips/{id}/permanent}）と同じ段に置く</li>
 * </ul>
 */
@RestController
@RequestMapping("/slips")
@RequiredArgsConstructor
public class SlipPhotoController {

    private final SlipPhotoService slipPhotoService;
    private final CurrentActorService currentActorService;

    /**
     * 一覧用の一括サムネ取得。<b>写真を持つ伝票の行だけ</b>返る（持たない伝票は現れない）。
     * 大半の伝票は写真を持たないので、実際の応答はほぼ空配列になる。
     */
    @GetMapping("/photo-thumbs")
    public List<SlipPhotoService.ThumbRow> photoThumbs(@RequestParam("slipIds") String slipIds) {
        return slipPhotoService.thumbs(parseIds(slipIds));
    }

    /** 詳細用のメタ一覧（バイトは 1 つも運ばない）。 */
    @GetMapping("/{id}/photos")
    public List<SlipPhotoService.PhotoMeta> listPhotos(@PathVariable Long id) {
        return slipPhotoService.list(id);
    }

    /** 拡大表示用に 1 枚だけ原図を返す。 */
    @GetMapping("/{id}/photos/{photoId}")
    public SlipPhotoService.StoredPhoto getPhoto(@PathVariable Long id, @PathVariable Long photoId) {
        return slipPhotoService.get(id, photoId);
    }

    /**
     * 写真を 1 枚足す。multipart ではなく JSON base64 — このリポジトリの画像は一律この形で、
     * かつ {@code spring.servlet.multipart.max-file-size} が未設定（既定 1MB）。
     */
    @PostMapping("/{id}/photos")
    public SlipPhotoService.SaveResult addPhoto(@PathVariable Long id,
                                                @RequestBody(required = false) SlipPhotoRequest body,
                                                HttpServletRequest request) {
        if (body == null) throw new IllegalArgumentException("写真データがありません");
        CurrentActor actor = requireActor(request);
        return slipPhotoService.add(id, body.mime(), body.imageBase64(),
                body.thumbMime(), body.thumbBase64(), actor);
    }

    /** 写真を 1 枚消す。ADMIN のみ（service 側でも DB の事実で問い直している）。 */
    @DeleteMapping("/{id}/photos/{photoId}")
    @RequireRole("ADMIN")
    public ResponseEntity<Void> deletePhoto(@PathVariable Long id, @PathVariable Long photoId,
                                            HttpServletRequest request) {
        slipPhotoService.delete(id, photoId, requireActor(request));
        return ResponseEntity.noContent().build();
    }

    /**
     * 操作者は JWT subject から引き直す。<b>body の operator フィールドは受け取らない</b>
     * （{@code SlipController.delete} が今も受けているのは歴史的経緯。新端点では写さない）。
     */
    /** 判定は {@link CurrentActorService#requireActor} が唯一の出どころ（身分証側と同じ） */
    private CurrentActor requireActor(HttpServletRequest request) {
        return currentActorService.requireActor(request);
    }

    private static List<Long> parseIds(String raw) {
        List<Long> ids = new ArrayList<>();
        if (raw == null || raw.isBlank()) return ids;
        for (String part : raw.split(",")) {
            String trimmed = part.trim();
            if (trimmed.isEmpty()) continue;
            try {
                ids.add(Long.parseLong(trimmed));
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException("伝票IDの指定が不正です: " + trimmed);
            }
        }
        return ids;
    }

    /** 原図とサムネを一度に受け取る。サムネは前端が生成する（後端に画像処理依存を入れない） */
    public record SlipPhotoRequest(String mime, String imageBase64,
                                   String thumbMime, String thumbBase64) {
    }
}
