package com.xplore.web;

import com.xplore.domain.AuditLog;
import com.xplore.domain.OutboxEvent;
import com.xplore.dto.AnalyticsDtos.DashboardResponse;
import com.xplore.service.AnalyticsService;
import com.xplore.service.AuditService;
import com.xplore.service.OutboxService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/analytics")
@RequiredArgsConstructor
@Tag(name = "Analytics & Observability")
public class AnalyticsController {

    private final AnalyticsService analyticsService;
    private final OutboxService outboxService;
    private final AuditService auditService;

    @GetMapping("/dashboard")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Funnel, utilization, interviewer load and skill-gap metrics")
    public DashboardResponse dashboard() {
        return analyticsService.dashboard();
    }

    @GetMapping("/events")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Recent Kafka domain events from the transactional outbox")
    public List<Map<String, Object>> events(@RequestParam(defaultValue = "25") int limit) {
        return outboxService.recent(Math.min(Math.max(limit, 1), 200)).stream()
                .map(AnalyticsController::toView)
                .toList();
    }

    @GetMapping("/audit")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Append-only audit trail")
    public List<Map<String, Object>> audit(@RequestParam(defaultValue = "50") int limit) {
        return auditService.recent(Math.min(Math.max(limit, 1), 200)).stream()
                .map(AnalyticsController::toView)
                .toList();
    }

    private static Map<String, Object> toView(OutboxEvent e) {
        Map<String, Object> m = new java.util.LinkedHashMap<>();
        m.put("id", e.getId());
        m.put("topic", e.getTopic());
        m.put("eventType", e.getEventType());
        m.put("aggregateType", e.getAggregateType());
        m.put("aggregateId", e.getAggregateId());
        m.put("status", e.getStatus());
        m.put("attempts", e.getAttempts());
        m.put("createdAt", e.getCreatedAt());
        m.put("publishedAt", e.getPublishedAt());
        return m;
    }

    private static Map<String, Object> toView(AuditLog a) {
        Map<String, Object> m = new java.util.LinkedHashMap<>();
        m.put("id", a.getId());
        m.put("actorEmail", a.getActorEmail());
        m.put("action", a.getAction());
        m.put("entityType", a.getEntityType());
        m.put("entityId", a.getEntityId());
        m.put("details", a.getDetails());
        m.put("createdAt", a.getCreatedAt());
        return m;
    }
}
