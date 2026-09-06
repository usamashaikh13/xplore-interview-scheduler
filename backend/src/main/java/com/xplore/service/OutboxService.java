package com.xplore.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.xplore.domain.OutboxEvent;
import com.xplore.repository.OutboxEventRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Records domain events in the same transaction as the business write.
 * {@link com.xplore.kafka.OutboxPublisher} drains them to Kafka afterwards,
 * so a broker outage can never roll back or lose a booking.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class OutboxService {

    private final OutboxEventRepository repository;
    private final ObjectMapper objectMapper;

    @Transactional(propagation = Propagation.MANDATORY)
    public void record(String topic, String eventType, String aggregateType, UUID aggregateId,
                       Map<String, Object> payload) {
        String json;
        try {
            json = objectMapper.writeValueAsString(payload);
        } catch (Exception e) {
            json = "{\"serializationError\":\"" + e.getMessage() + "\"}";
        }
        repository.save(OutboxEvent.builder()
                .topic(topic)
                .eventType(eventType)
                .aggregateType(aggregateType)
                .aggregateId(aggregateId)
                .payloadJson(json)
                .status(OutboxEvent.Status.PENDING)
                .attempts(0)
                .build());
    }

    @Transactional(readOnly = true)
    public List<OutboxEvent> recent(int limit) {
        return repository.findAllByOrderByCreatedAtDesc(PageRequest.of(0, limit));
    }

    @Transactional(readOnly = true)
    public Map<String, Long> counts() {
        return Map.of(
                "pending", repository.countByStatus(OutboxEvent.Status.PENDING),
                "sent", repository.countByStatus(OutboxEvent.Status.SENT),
                "failed", repository.countByStatus(OutboxEvent.Status.FAILED)
        );
    }
}
