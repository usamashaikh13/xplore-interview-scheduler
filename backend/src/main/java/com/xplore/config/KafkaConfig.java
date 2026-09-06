package com.xplore.config;

import com.xplore.kafka.DomainEvent;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.common.serialization.StringSerializer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.config.TopicBuilder;
import org.springframework.kafka.core.DefaultKafkaProducerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.core.ProducerFactory;
import org.springframework.kafka.support.serializer.JsonSerializer;

import java.util.HashMap;
import java.util.Map;

@Configuration
@ConditionalOnProperty(name = "xplore.kafka.enabled", havingValue = "true", matchIfMissing = true)
public class KafkaConfig {

    @Value("${spring.kafka.bootstrap-servers}")
    private String bootstrapServers;

    @Value("${xplore.kafka.topics.slot-events}")
    private String slotTopic;

    @Value("${xplore.kafka.topics.interview-events}")
    private String interviewTopic;

    @Value("${xplore.kafka.topics.notification-events}")
    private String notificationTopic;

    @Value("${xplore.kafka.topics.feedback-events}")
    private String feedbackTopic;

    @Value("${xplore.kafka.topics.analytics-events}")
    private String analyticsTopic;

    @Bean
    public NewTopic slotEventsTopic() {
        return TopicBuilder.name(slotTopic).partitions(3).replicas(1).build();
    }

    @Bean
    public NewTopic interviewEventsTopic() {
        return TopicBuilder.name(interviewTopic).partitions(3).replicas(1).build();
    }

    @Bean
    public NewTopic notificationEventsTopic() {
        return TopicBuilder.name(notificationTopic).partitions(3).replicas(1).build();
    }

    @Bean
    public NewTopic feedbackEventsTopic() {
        return TopicBuilder.name(feedbackTopic).partitions(3).replicas(1).build();
    }

    @Bean
    public NewTopic analyticsEventsTopic() {
        return TopicBuilder.name(analyticsTopic).partitions(3).replicas(1).build();
    }

    @Bean
    public ProducerFactory<String, DomainEvent> domainEventProducerFactory() {
        Map<String, Object> config = new HashMap<>();
        config.put(ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrapServers);
        config.put(ProducerConfig.KEY_SERIALIZER_CLASS_CONFIG, StringSerializer.class);
        config.put(ProducerConfig.VALUE_SERIALIZER_CLASS_CONFIG, JsonSerializer.class);
        config.put(ProducerConfig.ACKS_CONFIG, "all");
        config.put(ProducerConfig.RETRIES_CONFIG, 3);
        config.put(JsonSerializer.ADD_TYPE_INFO_HEADERS, false);
        return new DefaultKafkaProducerFactory<>(config);
    }

    @Bean
    public KafkaTemplate<String, DomainEvent> domainEventKafkaTemplate() {
        return new KafkaTemplate<>(domainEventProducerFactory());
    }
}
