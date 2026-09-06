package com.xplore.config;

import lombok.Getter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Single place topic names are resolved from configuration. */
@Component
@Getter
public class XploreTopics {

    @Value("${xplore.kafka.topics.slot-events}")
    private String slotEvents;

    @Value("${xplore.kafka.topics.interview-events}")
    private String interviewEvents;

    @Value("${xplore.kafka.topics.notification-events}")
    private String notificationEvents;

    @Value("${xplore.kafka.topics.feedback-events}")
    private String feedbackEvents;

    @Value("${xplore.kafka.topics.analytics-events}")
    private String analyticsEvents;
}
