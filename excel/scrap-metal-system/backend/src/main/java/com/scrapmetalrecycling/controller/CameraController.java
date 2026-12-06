package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CameraRelayQueue;
import com.scrapmetalrecycling.service.CameraViewTokenService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

/**
 * 監視カメラの写真を画面で見るための入口（NVR 方案 第 2 期）。
 *
 * <p>誰が見てよいか＝<b>ログインした職員は全員</b>（大王 11-10 問答卡 ⑤）。削除は管理員だけ（トークンに "del" を付けるのは今の操作員が ADMIN のときだけ）。
 * 写真そのものは店内の camera-agent にしか無く、ここは<b>短命トークンと代理の場所を渡すだけ</b>。</p>
 */
@RestController
@RequestMapping("/camera")
public class CameraController {
    private final CameraViewTokenService tokens;
    private final CurrentActorService actors;
    private final String agentUrl;
    private final CameraRelayQueue relay;

    public CameraController(CameraViewTokenService tokens, CurrentActorService actors,
                            @Value("${app.camera.agent-url:}") String agentUrl, CameraRelayQueue relay) {
        this.tokens = tokens;
        this.actors = actors;
        this.relay = relay;
        this.agentUrl = agentUrl == null ? "" : agentUrl.trim();
    }

    /**
     * {@code configured=false} のとき画面は「監視カメラ未接続」と言う（伝票の操作は何も止めない）。
     * 店外から開いた画面は代理に届かないので、届かなければ画面が「店内のみ表示」と言う（裁定③）。
     */
    public record ViewToken(boolean configured, String token, long expiresAt, String agentUrl, boolean canDelete) {}

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/view-token")
    public ViewToken viewToken(@RequestParam("ref") List<String> refs, HttpServletRequest request) {
        LinkedHashSet<String> uniq = new LinkedHashSet<>(refs);
        if (uniq.isEmpty() || uniq.size() > CameraViewTokenService.MAX_REFS
                || !uniq.stream().allMatch(r -> CameraViewTokenService.REF.matcher(r).matches())) {
            throw new ResponseStatusException(BAD_REQUEST, "ref が正しくありません");
        }
        if (!tokens.isConfigured() || agentUrl.isEmpty()) {
            return new ViewToken(false, null, 0, null, false);
        }
        // 削除の権限は JWT のクレームでなく「今」の操作員で見る（降格された人に消させない）
        boolean admin = actors.resolve(request).map(a -> a.isAdmin()).orElse(false);
        CameraViewTokenService.Issued issued = tokens.issue(List.copyOf(uniq), admin);
        return new ViewToken(true, issued.token(), issued.expiresAt(), agentUrl, admin);
    }

    // ------------------------------------------------------------------
    // 店外から店内の camera-agent を動かす中継（大王 11-11 問答卡「自家の程序が外へ繋ぐ」「中转但不存」）。
    // 管理員だけ。画像は CameraRelayQueue のメモリに 5 分だけ在り、どこにも保存しない。
    // ------------------------------------------------------------------

    public record RelayRequest(String command, Integer channel, String arg) {}

    @RequireRole({"ADMIN"})
    @PostMapping("/relay")
    public CameraRelayQueue.Command relay(HttpServletRequest http, @RequestBody RelayRequest req) {
        if (req == null) throw new ResponseStatusException(BAD_REQUEST, "command が必要です");
        try {
            CameraRelayQueue.validate(req.command(), req.channel(), req.arg());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(BAD_REQUEST, "command / channel / arg が正しくありません（" + e.getMessage() + "）");
        }
        CurrentActor a = actors.requireAdmin(http);
        try {
            return relay.issue(req.command(), req.channel(), req.arg(), a.name());
        } catch (CameraRelayQueue.BusyException e) {
            throw new ResponseStatusException(CONFLICT, "BUSY");
        }
    }

    @RequireRole({"ADMIN"})
    @GetMapping("/relay/{id}")
    public CameraRelayQueue.Command relayStatus(@PathVariable UUID id) {
        return relay.status(id).orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "命令が見つかりません"));
    }

    @RequireRole({"ADMIN"})
    @GetMapping("/relay/{id}/image")
    public ResponseEntity<byte[]> relayImage(@PathVariable UUID id) {
        byte[] img = relay.image(id).orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "画像がありません"));
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore()).body(img);
    }

    /** 代理が最後に命令を取りに来た時刻（null＝一度も来ていない）。代理は 20 秒ごとに繋ぎ直す */
    public record RelayAgent(Instant lastSeenAt) {}

    @RequireRole({"ADMIN"})
    @GetMapping("/relay-agent")
    public RelayAgent relayAgent() {
        return new RelayAgent(relay.agentSeenAt());
    }
}
