package com.scrapmetalrecycling.service;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.Set;
import java.util.HexFormat;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/** 手書き氏名の一時読取り。画像・読取り結果はDBにもログにも残さない。 */
@Service
public class CounterHandwritingService {
    private static final String PREFIX = "data:image/png;base64,";
    private static final int MAX_BYTES = 1_048_576;
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    private final GoogleVisionIdDocumentOcrClient google;
    private final Set<UUID> reading = ConcurrentHashMap.newKeySet();
    private record RequestKey(UUID deviceId, UUID sessionId, UUID requestId) {}
    private record Reading(String hash, String text, long expiresAt) {}
    // 通信断の同じ依頼を5分だけ復元する。筆跡は保管しない。失敗した依頼も再課金しない。
    private final Map<RequestKey, Reading> recent = new HashMap<>();

    public CounterHandwritingService(JdbcTemplate jdbc, GoogleVisionIdDocumentOcrClient google) {
        this.jdbc = jdbc;
        this.google = google;
    }

    public String recognize(UUID sessionId, UUID deviceId, UUID requestId, String imageDataUrl) {
        requireEditable(sessionId, deviceId);
        if (requestId == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "読取り依頼が見つかりません");
        byte[] png = decodeHandwriting(imageDataUrl);
        String hash;
        try { hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(png)); }
        catch (Exception e) { throw new IllegalStateException("SHA-256 unavailable", e); }
        var key = new RequestKey(deviceId, sessionId, requestId);
        synchronized (recent) {
            recent.entrySet().removeIf(e -> e.getValue().expiresAt() < System.currentTimeMillis());
            var cached = recent.get(key);
            if (cached != null) {
                if (!cached.hash().equals(hash)) throw new ResponseStatusException(HttpStatus.CONFLICT, "同じ依頼で筆跡を変更できません");
                if (reading.contains(deviceId)) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "読取り中です。しばらくお待ちください");
                if (cached.text() == null) throw unreadable();
                return cached.text();
            }
            if (recent.size() >= 256) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "しばらくお待ちください");
            if (!google.isConfigured()) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "手書き読取りを利用できません。キーボードで修正できます");
            }
            if (!reading.add(deviceId)) {
                throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "読取り中です。しばらくお待ちください");
            }
            recent.put(key, new Reading(hash, null, System.currentTimeMillis() + 300_000));
        }
        try {
            String text = google.extractHandwrittenName(png).orElseThrow(CounterHandwritingService::unreadable);
            // 通信中に取り消された受付の氏名を返さない。
            requireEditable(sessionId, deviceId);
            synchronized (recent) { recent.put(key, new Reading(hash, text, System.currentTimeMillis() + 300_000)); }
            return text;
        } finally {
            synchronized (recent) { reading.remove(deviceId); }
        }
    }

    private void requireEditable(UUID sessionId, UUID deviceId) {
        if (sessionId == null || deviceId == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "接客中の受付が見つかりません");
        }
        var rows = jdbc.queryForList("SELECT step, reception_mode FROM counter_sessions "
                        + "WHERE id=? AND device_id=? AND status='IN_PROGRESS' AND expires_at>?",
                sessionId, deviceId, LocalDateTime.now(JST));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "接客中の受付が見つかりません");
        var row = rows.getFirst();
        if (!"PROFILE".equals(row.get("step")) || !"STANDARD".equals(row.get("reception_mode"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "この受付では氏名を修正できません");
        }
    }

    static byte[] decodeHandwriting(String value) {
        if (value == null || !value.startsWith(PREFIX) || value.length() > PREFIX.length() + ((MAX_BYTES + 2) / 3) * 4) {
            throw badImage();
        }
        try {
            byte[] bytes = Base64.getDecoder().decode(value.substring(PREFIX.length()));
            if (bytes.length == 0 || bytes.length > MAX_BYTES) throw badImage();
            try (var input = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
                var readers = ImageIO.getImageReaders(input);
                if (!readers.hasNext()) throw badImage();
                ImageReader reader = readers.next();
                try {
                    reader.setInput(input, true, true);
                    int width = reader.getWidth(0), height = reader.getHeight(0);
                    if (!"png".equalsIgnoreCase(reader.getFormatName()) || width < 1 || height < 1
                            || width > 4096 || height > 2048 || (long) width * height > 4_194_304) throw badImage();
                    var image = reader.read(0);
                    int ink = 0;
                    for (int y = 0; y < height; y++) {
                        for (int x = 0; x < width; x++) {
                            int p = image.getRGB(x, y);
                            if ((p >>> 24) > 100 && ((p >> 16) & 255) + ((p >> 8) & 255) + (p & 255) < 600 && ++ink >= 4) {
                                var clean = new ByteArrayOutputStream();
                                ImageIO.write(image, "png", clean);
                                if (clean.size() > MAX_BYTES) throw badImage();
                                return clean.toByteArray();
                            }
                        }
                    }
                    throw badImage();
                } finally {
                    reader.dispose();
                }
            }
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            throw badImage();
        }
    }

    private static ResponseStatusException badImage() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "氏名を手書きしてください（PNG・1MB以内）");
    }

    private static ResponseStatusException unreadable() {
        return new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "読み取れませんでした。書き直すかキーボードで修正してください");
    }
}
