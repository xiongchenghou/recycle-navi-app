package com.scrapmetalrecycling.service;

import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Error envelopes follow the exact route profile; successful decoders remain unchanged. */
public final class FieldErrorProtocol {
    private FieldErrorProtocol() {}
    private static final Set<String> KERNEL_PATHS=Stream.of("/shared-work/","/field-agent/shared-work/","/field/shared-work/")
        .flatMap(prefix->Stream.of("create","line","lease","query","snapshot","events","list").map(route->prefix+route)).collect(Collectors.toUnmodifiableSet());
    /** 外場上線前の口（FieldLaunchController）。成功の返事と同じ {@code field-launch/1} で誤りも返す */
    private static final Set<String> LAUNCH_PATHS=Set.of(
        "/field-agent/shared-work/remark","/field-agent/shared-work/extras","/field-agent/shared-work/history",
        "/shared-work/extras","/shared-work/return-to-field","/shared-work/cancel-return","/shared-work/mark-printed","/shared-work/handover-from-pc","/shared-work/pc-edit");
    /** 固定端末の入場（FieldEntryService・V164）。成功の返事と同じ {@code field-enter/1} で誤りも返す */
    private static final Set<String> ENTRY_PATHS=Set.of("/field-agent/enter","/field-agent/code","/field-agent/enroll");
    public static String version(String applicationPath) {
        if(ENTRY_PATHS.contains(applicationPath))return FieldEntryService.WIRE;
        if(KERNEL_PATHS.contains(applicationPath))return "sw-wire/1";
        if(LAUNCH_PATHS.contains(applicationPath))return FieldLaunchService.PROFILE;
        return "field-producer/1";
    }
}
