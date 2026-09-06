package com.xplore.kafka;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

@Component
@RequiredArgsConstructor
@Slf4j
@ConditionalOnProperty(name = "xplore.kafka.enabled", havingValue = "true", matchIfMissing = true)
public class KafkaEventPublisher implements EventPublisher {

    private final KafkaTemplate<String, DomainEvent> kafkaTemplate;

    @Value("${xplore.kafka.topics.slot-events}")
    private String slotTopic;

    @Value("${xplore.kafka.topics.interview-events}")
    private String interviewTopic;

    @Value("${xplore.kafka.topics.notification-events}")
    private String notificationTopic;

    @Override
    public void publishSlotEvent(String type, UUID slotId, Map<String, Object> payload) {
        send(slotTopic, type, "InterviewSlot", slotId, payload);
    }

    @Override
    public void publishInterviewEvent(String type, UUID interviewId, Map<String, Object> payload) {
        send(interviewTopic, type, "Interview", interviewId, payload);
        send(notificationTopic, "NOTIFICATION_REQUESTED", "Interview", interviewId, payload);
    }

    @Override
    public void publishRaw(String topic, String eventType, String aggregateType, UUID aggregateId, String payloadJson) {
        send(topic, eventType, aggregateType, aggregateId, payloadJson);
    }

    /**
     * Blocks briefly on the broker ack so the outbox can distinguish a real
     * delivery from a silent failure and retry the row.
     */
    private void send(String topic, String type, String aggregateType, UUID id, Object payload) {
        DomainEvent event = DomainEvent.builder()
                .eventType(type)
                .aggregateType(aggregateType)
                .aggregateId(id)
                .occurredAt(Instant.now())
                .payload(payload)
                .build();
        try {
            kafkaTemplate.send(topic, id.toString(), event).get(5, TimeUnit.SECONDS);
            log.debug("Published {} to {}", type, topic);
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted publishing " + type, ie);
        } catch (Exception ex) {
            throw new IllegalStateException("Kafka publish failed for " + type + ": " + ex.getMessage(), ex);
        }
    }
}
