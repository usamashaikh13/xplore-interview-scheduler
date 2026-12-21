package com.xplore.service;

import com.xplore.config.XploreTopics;
import com.xplore.domain.Candidate;
import com.xplore.domain.CandidateStatus;
import com.xplore.domain.WaitlistEntry;
import com.xplore.dto.WaitlistDtos.*;
import com.xplore.exception.BusinessRuleException;
import com.xplore.exception.ResourceNotFoundException;
import com.xplore.repository.InterviewSlotRepository;
import com.xplore.repository.WaitlistEntryRepository;
import com.xplore.security.UserPrincipal;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class WaitlistService {

    private final WaitlistEntryRepository repository;
    private final InterviewSlotRepository slotRepository;
    private final CandidateService candidateService;
    private final OutboxService outbox;
    private final XploreTopics topics;
    private final AuditService audit;
    private final Mapper mapper;

    @Transactional
    public WaitlistResponse add(UserPrincipal principal, AddWaitlistRequest request) {
        Candidate candidate = candidateService.getEntity(request.getCandidateId());
        if (candidate.getStatus() != CandidateStatus.ACTIVE) {
            throw new BusinessRuleException("Only active candidates can be added to the waitlist");
        }
        if (!request.getWindowEnd().isAfter(request.getWindowStart())) {
            throw new IllegalArgumentException("windowEnd must be after windowStart");
        }
        if (repository.existsByCandidateIdAndActiveTrue(candidate.getId())) {
            throw new BusinessRuleException("Candidate is already on the waitlist");
        }

        WaitlistEntry entry = repository.saveAndFlush(WaitlistEntry.builder()
                .candidate(candidate)
                .desiredRound(request.getDesiredRound())
                .windowStart(request.getWindowStart())
                .windowEnd(request.getWindowEnd())
                .priority(request.getPriority() == null ? 0 : request.getPriority())
                .active(true)
                .build());

        outbox.record(topics.getInterviewEvents(), "WAITLIST_ADDED", "WaitlistEntry", entry.getId(), Map.of(
                "candidateId", candidate.getId().toString(),
                "windowStart", entry.getWindowStart().toString(),
                "windowEnd", entry.getWindowEnd().toString()));
        audit.log(principal, "WAITLIST_ADDED", "WaitlistEntry", entry.getId(), candidate.getFullName());

        return mapper.toWaitlistResponse(entry);
    }

    @Transactional
    public void remove(UserPrincipal principal, UUID id) {
        WaitlistEntry entry = repository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Waitlist entry not found: " + id));
        entry.setActive(false);
        repository.save(entry);
        audit.log(principal, "WAITLIST_REMOVED", "WaitlistEntry", id, null);
    }

    @Transactional
    public void markFulfilled(WaitlistEntry entry, UUID interviewId) {
        entry.setActive(false);
        entry.setFulfilledInterviewId(interviewId);
        repository.save(entry);
        outbox.record(topics.getNotificationEvents(), "NOTIFY_WAITLIST_FULFILLED", "WaitlistEntry",
                entry.getId(), Map.of(
                        "candidateEmail", entry.getCandidate().getEmail(),
                        "interviewId", interviewId.toString()));
    }

    @Transactional(readOnly = true)
    public List<WaitlistResponse> listActive() {
        return repository.findByActiveTrueOrderByPriorityDescCreatedAtAsc().stream()
                .map(mapper::toWaitlistResponse)
                .toList();
    }

    /** Waitlist entries whose window covers this slot, best candidate first. */
    @Transactional(readOnly = true)
    public List<UUID> eligibleEntryIdsFor(UUID slotId) {
        return slotRepository.findById(slotId)
                .map(slot -> repository.findCandidatesFor(slot.getStartTime(), slot.getEndTime())
                        .stream()
                        .map(WaitlistEntry::getId)
                        .toList())
                .orElseGet(List::of);
    }
}
