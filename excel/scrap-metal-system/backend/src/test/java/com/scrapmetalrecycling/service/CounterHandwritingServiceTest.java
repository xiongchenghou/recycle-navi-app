package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CounterHandwritingServiceTest {
    private JdbcTemplate jdbc;
    private GoogleVisionIdDocumentOcrClient google;
    private CounterHandwritingService service;
    private final UUID session = UUID.randomUUID(), device = UUID.randomUUID();

    @BeforeEach void setup() {
        jdbc = mock(JdbcTemplate.class);
        google = mock(GoogleVisionIdDocumentOcrClient.class);
        service = new CounterHandwritingService(jdbc, google);
    }

    private void editable() {
        when(jdbc.queryForList(anyString(), any(Object[].class)))
                .thenReturn(List.of(Map.of("step", "PROFILE", "reception_mode", "STANDARD")));
    }

    static String png(boolean ink, int width, int height) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        var g = image.createGraphics();
        g.setColor(Color.WHITE); g.fillRect(0, 0, width, height);
        if (ink) { g.setColor(Color.BLACK); g.fillRect(1, 1, 8, 8); }
        g.dispose();
        var out = new ByteArrayOutputStream(); ImageIO.write(image, "png", out);
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(out.toByteArray());
    }

    private static void status(int code, org.assertj.core.api.ThrowableAssert.ThrowingCallable action) {
        assertThatThrownBy(action).isInstanceOfSatisfying(ResponseStatusException.class,
                e -> assertThat(e.getStatusCode().value()).isEqualTo(code));
    }

    @Test void readsOnceWithoutSavingImagesOrNames() throws Exception {
        editable(); when(google.isConfigured()).thenReturn(true);
        when(google.extractHandwrittenName(any())).thenReturn(Optional.of("山田 JOHN"));
        assertThat(service.recognize(session, device, UUID.randomUUID(), png(true, 200, 80))).isEqualTo("山田 JOHN");
        verify(google, times(1)).extractHandwrittenName(any());
        var sql = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(jdbc, times(2)).queryForList(sql.capture(), any(Object[].class));
        assertThat(sql.getAllValues()).allSatisfy(s -> assertThat(s)
                .contains("device_id=?", "status='IN_PROGRESS'", "expires_at>?").startsWith("SELECT"));
        verifyNoMoreInteractions(jdbc);
    }

    @Test void missingSessionDoesNotCallPaidProvider() throws Exception {
        when(jdbc.queryForList(anyString(), any(Object[].class))).thenReturn(List.of());
        status(404, () -> service.recognize(session, device, UUID.randomUUID(), png(true, 200, 80)));
        verifyNoInteractions(google);
    }

    @Test void signatureAndQuickSessionsCannotRequestNameRecognition() throws Exception {
        for (Map<String, Object> row : List.of(
                Map.<String, Object>of("step", "SIGNATURE", "reception_mode", "STANDARD"),
                Map.<String, Object>of("step", "PROFILE", "reception_mode", "CORPORATE_QUICK"))) {
            when(jdbc.queryForList(anyString(), any(Object[].class))).thenReturn(List.of(row));
            status(409, () -> service.recognize(session, device, UUID.randomUUID(), png(true, 200, 80)));
        }
        verifyNoInteractions(google);
    }

    @Test void cancelledWhileReadingCannotReturnNameToAnotherReceipt() throws Exception {
        when(jdbc.queryForList(anyString(), any(Object[].class)))
                .thenReturn(List.of(Map.of("step", "PROFILE", "reception_mode", "STANDARD")), List.of());
        when(google.isConfigured()).thenReturn(true);
        when(google.extractHandwrittenName(any())).thenReturn(Optional.of("TEST PERSON"));
        status(404, () -> service.recognize(session, device, UUID.randomUUID(), png(true, 200, 80)));
        verify(google, times(1)).extractHandwrittenName(any());
    }

    @Test void blankCorruptWrongFormatAndHugeDimensionsRejectBeforeCloud() throws Exception {
        editable();
        for (String invalid : List.of(png(false, 100, 50), "data:image/png;base64,xxx", "data:image/jpeg;base64,AAAA",
                png(true, 4097, 5), "data:image/png;base64," + "A".repeat(1_398_105))) {
            status(400, () -> service.recognize(session, device, UUID.randomUUID(), invalid));
        }
        verifyNoInteractions(google);
    }

    @Test void unavailableOrUnreadableHasExplicitFallbackAndNoAutomaticRetry() throws Exception {
        editable();
        status(503, () -> service.recognize(session, device, UUID.randomUUID(), png(true, 200, 80)));
        when(google.isConfigured()).thenReturn(true);
        when(google.extractHandwrittenName(any())).thenReturn(Optional.empty());
        status(422, () -> service.recognize(session, device, UUID.randomUUID(), png(true, 200, 80)));
        verify(google, times(1)).extractHandwrittenName(any());
        // 失敗後にも再入力・再読取りできる。
        when(google.extractHandwrittenName(any())).thenReturn(Optional.of("TEST NAME"));
        assertThat(service.recognize(session, device, UUID.randomUUID(), png(true, 200, 80))).isEqualTo("TEST NAME");
    }

    @Test void repeatedClicksDoNotRunTwoPaidRequestsAtOnce() throws Exception {
        editable(); when(google.isConfigured()).thenReturn(true);
        var entered = new CountDownLatch(1); var finish = new CountDownLatch(1);
        when(google.extractHandwrittenName(any())).thenAnswer(inv -> {
            entered.countDown(); assertThat(finish.await(5, TimeUnit.SECONDS)).isTrue();
            return Optional.of("TEST NAME");
        });
        String image = png(true, 200, 80);
        try (var executor = Executors.newSingleThreadExecutor()) {
            var first = executor.submit(() -> service.recognize(session, device, UUID.randomUUID(), image));
            try {
                assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
                status(429, () -> service.recognize(session, device, UUID.randomUUID(), image));
            } finally { finish.countDown(); }
            assertThat(first.get(5, TimeUnit.SECONDS)).isEqualTo("TEST NAME");
        }
        verify(google, times(1)).extractHandwrittenName(any());
    }

    @Test void sequentialRetryReusesResultAndRejectsChangedImageWithSameRequestId() throws Exception {
        editable(); when(google.isConfigured()).thenReturn(true);
        when(google.extractHandwrittenName(any())).thenReturn(Optional.of("TEST NAME"));
        var request = UUID.randomUUID(); String image = png(true, 200, 80);
        assertThat(service.recognize(session, device, request, image)).isEqualTo("TEST NAME");
        assertThat(service.recognize(session, device, request, image)).isEqualTo("TEST NAME");
        status(409, () -> service.recognize(session, device, request, png(true, 201, 80)));
        verify(google, times(1)).extractHandwrittenName(any());
    }

    @Test void failedRequestCannotBeChargedAgainUntilUserExplicitlyStartsANewRequest() throws Exception {
        editable(); when(google.isConfigured()).thenReturn(true);
        when(google.extractHandwrittenName(any())).thenReturn(Optional.empty());
        var request = UUID.randomUUID(); String image = png(true, 200, 80);
        status(422, () -> service.recognize(session, device, request, image));
        status(422, () -> service.recognize(session, device, request, image));
        verify(google, times(1)).extractHandwrittenName(any());
    }

    @Test void stripsNonPixelTrailingContentBeforeSendingToCloud() throws Exception {
        String image = png(true, 200, 80);
        byte[] original = Base64.getDecoder().decode(image.substring(image.indexOf(',') + 1));
        var modified = new ByteArrayOutputStream(); modified.write(original); modified.write("non-pixel-private-metadata".getBytes());
        byte[] clean = CounterHandwritingService.decodeHandwriting("data:image/png;base64," + Base64.getEncoder().encodeToString(modified.toByteArray()));
        assertThat(new String(clean, java.nio.charset.StandardCharsets.ISO_8859_1)).doesNotContain("non-pixel-private-metadata");
        assertThat(ImageIO.read(new java.io.ByteArrayInputStream(clean)).getWidth()).isEqualTo(200);
    }
}
