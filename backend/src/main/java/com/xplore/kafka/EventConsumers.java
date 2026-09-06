package com.xplore.kafka;

import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
@Slf4j
@ConditionalOnProperty(name = "xplore.kafka.enabled", havingValue = "true", matchIfMissing = true)
public class EventConsumers {

    @KafkaListener(topics = "${xplore.kafka.topics.slot-events}", groupId = "xplore-slot-handlers")
    public void onSlotEvent(DomainEvent event) {
        log.info("[SlotConsumer] type={} aggregateId={} payload={}",
                event.getEventType(), event.getAggregateId(), event.getPayload());
    }

    @KafkaListener(topics = "${xplore.kafka.topics.interview-events}", groupId = "xplore-interview-handlers")
    public void onInterviewEvent(DomainEvent event) {
        log.info("[InterviewConsumer] type={} aggregateId={} payload={}",
                event.getEventType(), event.getAggregateId(), event.getPayload());
    }

    @KafkaListener(topics = "${xplore.kafka.topics.notification-events}", groupId = "xplore-notification-handlers")
    public void onNotificationEvent(DomainEvent event) {
        log.info("[NotificationConsumer] Would notify stakeholders for interview {} — event={}",
                event.getAggregateId(), event.getEventType());
    }

    @KafkaListener(topics = "${xplore.kafka.topics.feedback-events}", groupId = "xplore-feedback-handlers")
    public void onFeedbackEvent(DomainEvent event) {
        log.info("[FeedbackConsumer] type={} aggregateId={}", event.getEventType(), event.getAggregateId());
    }

    @KafkaListener(topics = "${xplore.kafka.topics.analytics-events}", groupId = "xplore-analytics-handlers")
    public void onAnalyticsEvent(DomainEvent event) {
        log.info("[AnalyticsConsumer] projecting {} for {}", event.getEventType(), event.getAggregateId());
    }
}
