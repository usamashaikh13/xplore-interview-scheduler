package com.xplore.kafka;

import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.UUID;

/** Stand-in used when Kafka is switched off (local profile / laptop demos). */
@Component
@Slf4j
@ConditionalOnProperty(name = "xplore.kafka.enabled", havingValue = "false")
public class LoggingEventPublisher implements EventPublisher {

    @Override
    public void publishSlotEvent(String type, UUID slotId, Map<String, Object> payload) {
        log.info("[kafka-off] slot {} id={} payload={}", type, slotId, payload);
    }

    @Override
    public void publishInterviewEvent(String type, UUID interviewId, Map<String, Object> payload) {
        log.info("[kafka-off] interview {} id={} payload={}", type, interviewId, payload);
    }

    @Override
    public void publishRaw(String topic, String eventType, String aggregateType, UUID aggregateId, String payloadJson) {
        log.info("[kafka-off] {} -> {} id={} payload={}", eventType, topic, aggregateId, payloadJson);
    }
}
