package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import java.time.LocalDateTime;

/** Frozen print metadata only; no customer identity, signature bytes or author details. */
public record SlipPrintSnapshotVersionDTO(Integer version,
        @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss") LocalDateTime createdAt,
        String source, String slipType) {}
