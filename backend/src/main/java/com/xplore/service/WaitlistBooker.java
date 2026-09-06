package com.xplore.service;

import com.xplore.ai.SkillGraph;
import com.xplore.domain.*;
import com.xplore.exception.BusinessRuleException;
import com.xplore.repository.InterviewSlotRepository;
import com.xplore.repository.UserRepository;
import com.xplore.repository.WaitlistEntryRepository;
import com.xplore.ai.SkillGraph;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collections;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * One booking attempt, one transaction. Separating this from the rebooker
 * matters: a rejected candidate marks its own transaction rollback-only, and
 * without this boundary that would poison every later attempt in the batch.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class WaitlistBooker {

    private final WaitlistEntryRepository waitlistRepository;
    private final InterviewSlotRepository slotRepository;
    private final UserRepository userRepository;
    private final InterviewService interviewService;
    private final WaitlistService waitlistService;

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean tryBook(UUID entryId, UUID slotId) {
        WaitlistEntry entry = waitlistRepository.findById(entryId).orElse(null);
        InterviewSlot slot = slotRepository.findById(slotId).orElse(null);
        if (entry == null || slot == null || !entry.isActive() || slot.getStatus() != SlotStatus.AVAILABLE) {
            return false;
        }

        Candidate candidate = entry.getCandidate();
        if (candidate.getStatus() != CandidateStatus.ACTIVE) {
            return false;
        }

        User interviewer = slot.getInterviewer();
        Set<String> candidateSkills = candidate.getSkills().stream()
                .map(SkillGraph::normalize).collect(Collectors.toSet());
        Set<String> interviewerSkills = interviewer.getSkills().stream()
                .map(SkillGraph::normalize).collect(Collectors.toSet());
        if (Collections.disjoint(candidateSkills, interviewerSkills)) {
            return false;
        }
        if (interviewer.getYearsExperience() < candidate.getYearsExperience()) {
            return false;
        }

        User system = userRepository.findByRoleAndActiveTrue(Role.HR).stream().findFirst().orElse(null);
        if (system == null) {
            log.warn("No active HR user to attribute waitlist rebooking to; skipping slot {}", slotId);
            return false;
        }

        try {
            Interview booked = interviewService.book(system, candidate, slot, entry.getDesiredRound(),
                    "Auto-booked from waitlist", null, "waitlist-" + entry.getId(), false);
            waitlistService.markFulfilled(entry, booked.getId());
            log.info("Waitlist rebooked {} onto slot {}", candidate.getFullName(), slotId);
            return true;
        } catch (BusinessRuleException ex) {
            log.info("Waitlist candidate {} not bookable on slot {}: {}",
                    candidate.getFullName(), slotId, ex.getMessage());
            throw ex;
        }
    }
}
