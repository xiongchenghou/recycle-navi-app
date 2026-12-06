package com.scrapmetalrecycling.service.face;

/**
 * 顔の照合エンジン（受付 iPad 前面カメラ・V216）。実装は AWS Rekognition の 1:1 だけ。
 *
 * <p>🔴 <b>A は顔を外に預けない</b>: このエンジンはコレクション（IndexFaces）を使わない。毎回 2 枚を渡して比べるだけ。
 * 顔を預けるのは C（顔で客を探す・V217〔仮番〕・大王 2026-11-18 が裁定 271 の「顔庫を作らない」を改めた）の {@link FaceCollection} だけで、
 * C の開関と C 用の告示が別に要る。</p>
 */
public interface FaceMatcher {

    /** 使える状態か（エンジン off・SDK 初期化失敗なら false。呼ぶ側は「未照合 ENGINE_OFF」にする） */
    boolean isConfigured();

    /** 写っている顔の数（0・1・2 以上）。失敗は {@link FaceEngineException} */
    int countFaces(byte[] jpeg);

    /**
     * probe の中の顔と reference の中の顔の似ている度合い（0〜100）。
     * 顔が見つからなければ 0。失敗は {@link FaceEngineException}
     */
    double similarity(byte[] probe, byte[] reference);

    /** エンジン側の失敗（通信・権限・料金）。理由は画面に出さず「未照合 ENGINE_ERROR」に畳む */
    class FaceEngineException extends RuntimeException {
        public FaceEngineException(String message, Throwable cause) { super(message, cause); }
    }
}
