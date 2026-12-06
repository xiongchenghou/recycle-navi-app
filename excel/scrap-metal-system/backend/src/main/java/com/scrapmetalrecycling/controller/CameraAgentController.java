package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.scrapmetalrecycling.service.CameraRelayQueue;
import com.scrapmetalrecycling.service.YardLookFrameKeeper;
import com.scrapmetalrecycling.service.YardPlateLookService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.UUID;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.PAYLOAD_TOO_LARGE;

/**
 * 店内の camera-agent（事務所 Windows）向け。代理が<b>外へ繋いで</b>命令を取りに来る（大王 11-11 問答卡）。
 *
 * <h2>認証</h2>
 * <p>{@code X-Camera-Key}（{@code JwtAuthFilter} が検証・鍵が未設定なら通路ごと 403）。JWT は持たない。
 * 対象は<b>この 5 本の完全一致だけ</b>（{@code JwtAuthFilter.CAMERA_AGENT_PATHS}）。端点を足すときはあちらにフルパスを 1 行足す。</p>
 *
 * <p>画像は {@link CameraRelayQueue} のメモリにだけ置く（中継するだけ・保存しない）。例外は「看车牌」の全景を
 * 開発のためだけに数日残す {@link YardLookFrameKeeper}（既定は切）。</p>
 */
@RestController
@RequestMapping("/camera-agent")
@AgentChannelOnly("cameraAgentChannel")
public class CameraAgentController {
    private final CameraRelayQueue relay;
    private final YardPlateLookService looks;
    private final YardLookFrameKeeper keeper;

    public CameraAgentController(CameraRelayQueue relay, YardPlateLookService looks, YardLookFrameKeeper keeper) {
        this.relay = relay;
        this.looks = looks;
        this.keeper = keeper;
    }

    @PostMapping("/commands")
    public DeferredResult<ResponseEntity<CameraRelayQueue.AgentWork>> commands() {
        return relay.awaitWork();
    }

    public record CommandResultRequest(UUID id, Boolean ok, String detail) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record CommandResultResponse(boolean accepted) {}

    /** 画像の無い結果（GOTO_PRESET・PTZ_MOVE・SET_PRESET・READ_CONFIG・PING・失敗した SNAPSHOT） */
    @PostMapping("/command-result")
    public CommandResultResponse commandResult(@RequestBody CommandResultRequest req) {
        if (req == null || req.id() == null || req.ok() == null) {
            throw new ResponseStatusException(BAD_REQUEST, "id / ok が必要です");
        }
        return new CommandResultResponse(relay.complete(req.id(), req.ok(), req.detail(), null));
    }

    /** SNAPSHOT の成功。本文は JPEG そのもの。上限を超える本文は読み切る前に 413 */
    @PostMapping("/command-image")
    public CommandResultResponse commandImage(@RequestParam("id") UUID id, HttpServletRequest http) throws IOException {
        long declared = http.getContentLengthLong();
        if (declared > CameraRelayQueue.MAX_IMAGE_BYTES) throw new ResponseStatusException(PAYLOAD_TOO_LARGE, "画像が大きすぎます");
        byte[] body = readAtMost(http.getInputStream(), CameraRelayQueue.MAX_IMAGE_BYTES);
        if (body == null) throw new ResponseStatusException(PAYLOAD_TOO_LARGE, "画像が大きすぎます");
        if (body.length == 0) throw new ResponseStatusException(BAD_REQUEST, "画像がありません");
        return new CommandResultResponse(relay.complete(id, true, body.length + " bytes", body));
    }

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record LookFrameResponse(boolean more) {}

    /** 「看车牌」の 1 枚。本文は JPEG そのもの。{@code more=false} なら代理はその通道を止める */
    @PostMapping("/look-frame")
    public LookFrameResponse lookFrame(@RequestParam("id") UUID id, @RequestParam("channel") int channel,
                                       HttpServletRequest http) throws IOException {
        if (http.getContentLengthLong() > YardPlateLookService.MAX_FRAME_BYTES) {
            throw new ResponseStatusException(PAYLOAD_TOO_LARGE, "画像が大きすぎます");
        }
        byte[] body = readAtMost(http.getInputStream(), YardPlateLookService.MAX_FRAME_BYTES);
        if (body == null) throw new ResponseStatusException(PAYLOAD_TOO_LARGE, "画像が大きすぎます");
        // 開発のために全景を数日だけ残す（既定は切・大王 12-04）。読み取りより先に、失敗しても止めない
        keeper.keep(id, channel, body);
        return new LookFrameResponse(looks.frame(id, channel, body));
    }

    public record LookEndRequest(UUID id, Integer channel, String error) {}

    /** 「看车牌」の 1 通道が撮り終えた（撮れなかったときは {@code error}） */
    @PostMapping("/look-end")
    public CommandResultResponse lookEnd(@RequestBody LookEndRequest req) {
        if (req == null || req.id() == null || req.channel() == null) {
            throw new ResponseStatusException(BAD_REQUEST, "id / channel が必要です");
        }
        return new CommandResultResponse(looks.end(req.id(), req.channel(), req.error()));
    }

    /** {@code max} を超えたら null（Content-Length を偽った本文もここで止まる） */
    static byte[] readAtMost(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) != -1) {
            if (out.size() + n > max) return null;
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }
}
