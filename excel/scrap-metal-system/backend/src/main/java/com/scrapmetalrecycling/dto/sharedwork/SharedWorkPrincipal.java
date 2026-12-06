package com.scrapmetalrecycling.dto.sharedwork;

import java.util.UUID;

/** Verified identity; FIELD UUIDs never pass through a Long/JavaScript Number. */
public record SharedWorkPrincipal(String kind, String id, String deviceKey,
                                  UUID qualificationId, UUID shiftId, String mode) {
    public SharedWorkPrincipal {
        if (!"STAFF".equals(kind) && !"FIELD_TERMINAL".equals(kind)) throw new IllegalArgumentException("kind");
        if ("FIELD_TERMINAL".equals(kind) && !UUID.fromString(id).toString().equals(id)) throw new IllegalArgumentException("id");
        if ("STAFF".equals(kind) && !Long.toString(Long.parseLong(id)).equals(id)) throw new IllegalArgumentException("id");
        if (deviceKey == null || shiftId == null || !java.util.Set.of("LIVE","TEST").contains(mode)) throw new IllegalArgumentException("scope");
    }
}
