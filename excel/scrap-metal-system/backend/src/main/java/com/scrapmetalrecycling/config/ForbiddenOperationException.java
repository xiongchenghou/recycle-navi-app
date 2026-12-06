package com.scrapmetalrecycling.config;

/**
 * 権限不足 (403) を表す業務例外。GlobalExceptionHandler で 403 にマッピングされる。
 *
 * <p>{@link RequireRole} はエンドポイント単位でしか効かない。ひとつのエンドポイントの中に
 * 権限の異なる操作が同居する場合（例: PUT /products/{id} — 単価変更は現場の日常業務、
 * 名称変更は過去伝票との紐付けを切る管理操作）は、サービス層でこの例外を投げて分ける。</p>
 */
public class ForbiddenOperationException extends RuntimeException {
    public ForbiddenOperationException(String message) {
        super(message);
    }
}
