package com.scrapmetalrecycling.service;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

/**
 * 会社しらべの端末認証（V98）の置き場。
 *
 * <p>判断（コードの形・ハッシュ・失効・回数制限）は {@link LookupDeviceService} が持ち、
 * ここは <b>行を読む・書くだけ</b>。本物は {@link JdbcLookupDeviceRepository}、
 * 単体テストは DB を使わない偽物を差す。SQL の正しさは実 PostgreSQL で別に確かめる
 * （memory: sql-guard-tests-never-execute-sql）。</p>
 *
 * <p>どのメソッドもコード・令牌の<b>ハッシュ</b>しか受け取らない。原文はこの境界を越えない。</p>
 */
public interface LookupDeviceRepository {

    /** {@code lookup_activation_codes} の 1 行 */
    record CodeRow(long id, String codeHash, String deviceLabel, String issuedBy,
                   LocalDateTime issuedAt, LocalDateTime expiresAt,
                   LocalDateTime usedAt, Long usedDeviceId) {
    }

    /** {@code lookup_devices} の 1 行 */
    record DeviceRow(long id, String label, String tokenHash, LocalDateTime activatedAt, String activatedIp,
                     LocalDateTime lastSeenAt, long requestCount,
                     LocalDateTime revokedAt, String revokedBy,
                     String activatedUserAgent, String lastSeenIp, String issuedBy) {
    }

    /** {@code lookup_device_events} の 1 行（履歴。端末を消しても残る） */
    record EventRow(long id, Long deviceId, String deviceLabel, String kind,
                    LocalDateTime at, String ip, String detail) {
    }

    long insertCode(String codeHash, String label, String issuedBy, LocalDateTime issuedAt, LocalDateTime expiresAt);

    Optional<CodeRow> findCodeByHash(String codeHash);

    long insertDevice(String label, String tokenHash, LocalDateTime activatedAt, String ip,
                      String userAgent, String issuedBy);

    /** 未使用のときだけ使用済みにする。競合して既に使われていれば false（＝2 台目を作らせない） */
    boolean markCodeUsed(long codeId, long deviceId, LocalDateTime usedAt);

    /** 吊销済みは返さない */
    Optional<DeviceRow> findActiveDeviceByTokenHash(String tokenHash);

    /** 最終使用・回数・最後に使った IP を進める */
    void touch(long deviceId, LocalDateTime at, String ip);

    List<DeviceRow> listDevices();

    /** 未使用かつ未失効 */
    List<CodeRow> listPendingCodes(LocalDateTime now);

    /** 生きている端末だけ吊销できる。既に吊销済み・無い id は false */
    boolean revoke(long deviceId, String by, LocalDateTime at);

    /** 停止を解く。<b>同じ令牌のまま戻る</b>ので、その端末は新しいコードなしで再び使える */
    boolean resume(long deviceId);

    /** 行ごと消す。令牌のハッシュも消えるので<b>元に戻せない</b>（使っていた端末は新しいコードが要る） */
    boolean delete(long deviceId);

    /** 履歴を 1 行足す。端末の名前は控えを持つ（端末を消しても何をしていたか残す） */
    void insertEvent(Long deviceId, String deviceLabel, String kind, LocalDateTime at, String ip, String detail);

    /** ある端末の履歴を新しい順に。{@code deviceId} が null なら全部 */
    List<EventRow> listEvents(Long deviceId, int limit);
}
