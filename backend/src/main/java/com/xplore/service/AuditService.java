package com.xplore.service;

import com.xplore.domain.AuditLog;
import com.xplore.repository.AuditLogRepository;
import com.xplore.security.UserPrincipal;
import lombok.RequiredArgsConstructor;
import org.slf4j.MDC;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class AuditService {

    private final AuditLogRepository repository;

    @Transactional
    public void log(UserPrincipal actor, String action, String entityType, UUID entityId, String details) {
        repository.save(AuditLog.builder()
                .actorId(actor != null ? actor.getId() : null)
                .actorEmail(actor != null ? actor.getEmail() : "system")
                .action(action)
                .entityType(entityType)
                .entityId(entityId)
                .details(details)
                .correlationId(MDC.get("correlationId"))
                .build());
    }

    @Transactional(readOnly = true)
    public List<AuditLog> recent(int limit) {
        return repository.findAllByOrderByCreatedAtDesc(PageRequest.of(0, limit));
    }

    @Transactional(readOnly = true)
    public List<AuditLog> forEntity(String entityType, UUID entityId) {
        return repository.findByEntityTypeAndEntityIdOrderByCreatedAtDesc(entityType, entityId);
    }
}
