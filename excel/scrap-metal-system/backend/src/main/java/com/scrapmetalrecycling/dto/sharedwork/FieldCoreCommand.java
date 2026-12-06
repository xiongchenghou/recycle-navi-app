package com.scrapmetalrecycling.dto.sharedwork;

import java.util.List;
import java.util.UUID;

/** Pure STAFF bridge contract. No controller, writer or core-service adapter is registered. */
public sealed interface FieldCoreCommand permits FieldCoreCommand.Bind, FieldCoreCommand.Adopt, FieldCoreCommand.Review {
    Common common();
    default String kind() {
        return switch (this) { case Bind ignored -> "bind"; case Adopt ignored -> "adopt"; case Review ignored -> "review"; };
    }
    record Common(String deviceKey, String clientSessionKey, String requestId, UUID workId, long epoch) {}
    record Cursor(long epoch, long seq) {}
    record Binding(UUID bindingId, long bindingVersion) {}
    record PendingLine(String lineId, FieldBusinessCommand.Pending context) {}
    record Source(String lineId, String readingId, long sourceVersion, long expectedLineVersion) {}
    // Business IDs remain decimal strings, even when they exceed JavaScript's safe integer range.
    record CoreTarget(String slipId, Integer version) {}
    record Item(Source source, String unitPrice, String priceTaxMode,
                String taxMaterialClassification, String taxMaterialOverrideReason) {}
    record StaffDraft(String transactionDate, String transactionDateTime, String slipType, String taxRate,
                      String paymentMethod, String payLaterDueDate, String remarks,
                      Boolean applyTransitionalDeduction, String notProvidedReason, String notProvidedNote,
                      List<Item> items) {
        public StaffDraft { items = List.copyOf(items); }
    }
    record Segment(long segmentIndex, CoreTarget coreTarget, List<Source> sources, StaffDraft staffDraft) {
        public Segment { sources = List.copyOf(sources); }
    }
    record Bind(Common common, long expectedWorkSeq, String pcTabKey, UUID counterSessionId,
                Binding expectedBinding) implements FieldCoreCommand {}
    record Adopt(Common common, Cursor sourceCursor, Binding expectedBinding,
                 List<PendingLine> pendingByLine, List<Segment> targetSegments) implements FieldCoreCommand {
        public Adopt { pendingByLine = List.copyOf(pendingByLine); targetSegments = List.copyOf(targetSegments); }
    }
    record Review(Common common, long expectedWorkSeq, UUID bindingId, long bindingVersion,
                  UUID counterSessionId, Cursor sourceCursor, String detailsRev, String action,
                  List<PendingLine> pendingByLine) implements FieldCoreCommand {
        public Review { pendingByLine = List.copyOf(pendingByLine); }
    }
    record Query(String deviceKey, String clientSessionKey, String requestId, UUID workId, String requestKind) {}
    record Snapshot(String deviceKey, String clientSessionKey, UUID workId, Cursor minCursor) {}
}
