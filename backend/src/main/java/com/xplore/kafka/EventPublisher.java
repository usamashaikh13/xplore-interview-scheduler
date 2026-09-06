package com.xplore.kafka;

import java.util.Map;
import java.util.UUID;

public interface EventPublisher {

    void publishSlotEvent(String type, UUID slotId, Map<String, Object> payload);

    void publishInterviewEvent(String type, UUID interviewId, Map<String, Object> payload);

    /** Used by the outbox drainer, which already holds a serialized payload. */
    void publishRaw(String topic, String eventType, String aggregateType, UUID aggregateId, String payloadJson);
}
