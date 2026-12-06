package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * 特典の名前の声を作る（大王 2026-10-25: 後台で特典を足したら PC が「お客様が、○○をお選びです。」と言う）。
 *
 * <ul>
 *   <li>特典を足す・名前を変えたら、保存の取引が commit した後に {@link #refreshAfterCommit(long)} を呼ぶ。
 *       保存は待たせない（合成は別の糸で 1 本ずつ）</li>
 *   <li>同じ文で既に作ってあれば作り直さない（名前が変わったときだけ課金される）</li>
 *   <li>鍵が無い・名前が空 → NONE（PC は汎用の「特典をお選びです」で言う）。失敗 → FAILED と短い理由。再試行はしない
 *       （名前を直して保存し直せば作り直す）</li>
 * </ul>
 *
 * <p>置き場は {@link PerkNameVoiceStore}（表の持ち主が実装）。実装がまだ無い間は何もしない。</p>
 */
@Service
@Slf4j
public class PerkNameVoiceService {

    private final BytePlusTtsClient tts;
    private final ObjectProvider<PerkNameVoiceStore> store;
    private final Executor executor;

    public PerkNameVoiceService(BytePlusTtsClient tts, ObjectProvider<PerkNameVoiceStore> store) {
        this.tts = tts;
        this.store = store;
        this.executor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "perk-name-voice");
            t.setDaemon(true);
            return t;
        });
    }

    /** PC で言う一文。名前は前後の空白だけ落とす */
    public static String phraseFor(String jaName) {
        return "お客様が、" + jaName.strip() + "をお選びです。";
    }

    /** 取引の中なら commit 後に、外ならすぐ、別の糸で作る */
    public void refreshAfterCommit(long perkId) {
        Runnable job = () -> executor.execute(() -> refreshNow(perkId));
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    job.run();
                }
            });
        } else {
            job.run();
        }
    }

    /** その場で作る（試験と糸の中から呼ぶ）。例外は外へ出さない */
    public void refreshNow(long perkId) {
        PerkNameVoiceStore s = store.getIfAvailable();
        if (s == null) return;
        try {
            Optional<String> name = s.findJaName(perkId);
            if (name.isEmpty()) return;
            if (name.get().isBlank()) {
                s.saveNameVoice(perkId, null, null, PerkNameVoiceStore.Status.NONE, null);
                return;
            }
            String text = phraseFor(name.get());
            if (Objects.equals(s.findNameVoiceText(perkId).orElse(null), text)) return;
            if (!tts.isConfigured()) {
                s.saveNameVoice(perkId, null, null, PerkNameVoiceStore.Status.NONE, null);
                return;
            }
            s.saveNameVoice(perkId, null, null, PerkNameVoiceStore.Status.PENDING, null);
            byte[] mp3 = tts.synthesizeJaMp3(text);
            s.saveNameVoice(perkId, mp3, text, PerkNameVoiceStore.Status.READY, null);
        } catch (BytePlusTtsClient.TtsException e) {
            log.warn("特典 {} の名前の声を作れなかった: {}", perkId, e.getMessage());
            saveFailed(s, perkId, e.getMessage());
        } catch (RuntimeException e) {
            log.warn("特典 {} の名前の声を作れなかった（{}）", perkId, e.getClass().getSimpleName());
            saveFailed(s, perkId, "作成中の異常（" + e.getClass().getSimpleName() + "）");
        }
    }

    private static void saveFailed(PerkNameVoiceStore s, long perkId, String reason) {
        try {
            s.saveNameVoice(perkId, null, null, PerkNameVoiceStore.Status.FAILED, reason);
        } catch (RuntimeException ignored) {
            // 書けなければ PENDING のまま。PC は汎用の声で言うので営業は止まらない
        }
    }
}
