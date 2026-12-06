package com.scrapmetalrecycling.config;

/**
 * リソース未検出 (404) を表す業務例外。
 * GlobalExceptionHandler で 404 にマッピングされる。
 */
public class ResourceNotFoundException extends RuntimeException {
    public ResourceNotFoundException(String message) {
        super(message);
    }
}
