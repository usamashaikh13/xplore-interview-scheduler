package com.xplore.kafka;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.UUID;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class DomainEvent {
    private String eventType;
    private String aggregateType;
    private UUID aggregateId;
    private Instant occurredAt;
    private Object payload;
}
