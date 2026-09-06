package com.xplore.kafka;

import com.xplore.domain.OutboxEvent;
import com.xplore.repository.OutboxEventRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;

/**
 * Drains the transactional outbox to Kafka. Runs on every instance; the row
 * lock plus status transition keeps duplicate publishing bounded, and Kafka
 * consumers are idempotent by aggregate id.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class OutboxPublisher {

    private static final int BATCH_SIZE = 100;
    private static final int MAX_ATTEMPTS = 5;

    private final OutboxEventRepository repository;
    private final EventPublisher eventPublisher;

    @Scheduled(fixedDelayString = "${xplore.outbox.poll-interval-ms:2000}")
    @Transactional
    public void drain() {
        List<OutboxEvent> batch = repository.findByStatusOrderByCreatedAtAsc(
                OutboxEvent.Status.PENDING, PageRequest.of(0, BATCH_SIZE));
        if (batch.isEmpty()) {
            return;
        }
        for (OutboxEvent event : batch) {
            try {
                eventPublisher.publishRaw(event.getTopic(), event.getEventType(),
                        event.getAggregateType(), event.getAggregateId(), event.getPayloadJson());
                event.setStatus(OutboxEvent.Status.SENT);
                event.setPublishedAt(Instant.now());
            } catch (Exception ex) {
                event.setAttempts(event.getAttempts() + 1);
                event.setLastError(truncate(ex.getMessage()));
                if (event.getAttempts() >= MAX_ATTEMPTS) {
                    event.setStatus(OutboxEvent.Status.FAILED);
                    log.error("Outbox event {} moved to FAILED after {} attempts",
                            event.getId(), event.getAttempts());
                }
            }
        }
        repository.saveAll(batch);
    }

    private static String truncate(String message) {
        if (message == null) {
            return null;
        }
        return message.length() > 480 ? message.substring(0, 480) : message;
    }
}
