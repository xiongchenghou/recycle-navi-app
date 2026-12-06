package com.scrapmetalrecycling.dto.sharedwork;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkSnapshot.Recorded;
/** payloadを任意Objectにしない。 */
public sealed interface SharedWorkEvent permits SharedWorkEvent.InputChanged,SharedWorkEvent.ReadingCommitted,SharedWorkEvent.ReadingRemoved,SharedWorkEvent.LineRemoved,SharedWorkEvent.LeaseChanged,SharedWorkEvent.LifecycleChanged {
 String workId(); long epoch(); long seq();
 record InputChanged(String workId,long epoch,long seq,String lineId,long version,String readingId,String field,String value) implements SharedWorkEvent {}
 record ReadingCommitted(String workId,long epoch,long seq,String lineId,long version,String readingId,Recorded recorded) implements SharedWorkEvent {}
 record ReadingRemoved(String workId,long epoch,long seq,String lineId,long version,String readingId) implements SharedWorkEvent {}
 record LineRemoved(String workId,long epoch,long seq,String lineId,long version) implements SharedWorkEvent {}
 record LeaseChanged(String workId,long epoch,long seq,String lineId,long version,long fence) implements SharedWorkEvent {}
 record LifecycleChanged(String workId,long epoch,long seq,String lifecycle) implements SharedWorkEvent {}
}
