package com.xplore.service;

import com.xplore.ai.SkillGraph;
import com.xplore.config.XploreTopics;
import com.xplore.domain.*;
import com.xplore.dto.SlotDtos.*;
import com.xplore.exception.BusinessRuleException;
import com.xplore.exception.ResourceNotFoundException;
import com.xplore.repository.InterviewSlotRepository;
import com.xplore.repository.UserRepository;
import com.xplore.security.UserPrincipal;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class SlotService {

    private final InterviewSlotRepository slotRepository;
    private final UserRepository userRepository;
    private final CandidateService candidateService;
    private final OutboxService outbox;
    private final XploreTopics topics;
    private final SkillGraph skillGraph;
    private final AuditService audit;
    private final Mapper mapper;

    private static final Duration MIN_DURATION = Duration.ofMinutes(15);
    private static final Duration MAX_DURATION = Duration.ofHours(4);

    @Transactional
    public SlotResponse createSlot(UserPrincipal principal, CreateSlotRequest request) {
        User interviewer = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));
        if (interviewer.getRole() != Role.INTERVIEWER && interviewer.getRole() != Role.ADMIN) {
            throw new BusinessRuleException("Only interviewers can publish slots");
        }

        Duration duration = Duration.between(request.getStartTime(), request.getEndTime());
        if (duration.compareTo(MIN_DURATION) < 0 || duration.compareTo(MAX_DURATION) > 0) {
            throw new BusinessRuleException("Slot duration must be between 15 minutes and 4 hours");
        }

        if (!slotRepository.findOverlapping(interviewer.getId(),
                request.getStartTime(), request.getEndTime()).isEmpty()) {
            throw new BusinessRuleException("Slot overlaps with an existing slot for this interviewer");
        }

        InterviewSlot slot = slotRepository.saveAndFlush(InterviewSlot.builder()
                .interviewer(interviewer)
                .startTime(request.getStartTime())
                .endTime(request.getEndTime())
                .status(SlotStatus.AVAILABLE)
                .build());

        outbox.record(topics.getSlotEvents(), "SLOT_CREATED", "InterviewSlot", slot.getId(), Map.of(
                "interviewerId", interviewer.getId().toString(),
                "interviewerName", interviewer.getFullName(),
                "startTime", slot.getStartTime().toString(),
                "endTime", slot.getEndTime().toString()));
        audit.log(principal, "SLOT_CREATED", "InterviewSlot", slot.getId(),
                "%s → %s".formatted(slot.getStartTime(), slot.getEndTime()));

        return mapper.toSlotResponse(slot);
    }

    /** Bulk publish — interviewers usually open a week at a time. */
    @Transactional
    public List<SlotResponse> createSlots(UserPrincipal principal, List<CreateSlotRequest> requests) {
        if (requests == null || requests.isEmpty()) {
            throw new BusinessRuleException("At least one slot is required");
        }
        if (requests.size() > 50) {
            throw new BusinessRuleException("Cannot publish more than 50 slots in one call");
        }
        List<SlotResponse> created = new ArrayList<>();
        for (CreateSlotRequest request : requests) {
            created.add(createSlot(principal, request));
        }
        return created;
    }

    @Transactional
    public void cancelSlot(UserPrincipal principal, UUID slotId) {
        InterviewSlot slot = getSlot(slotId);
        boolean owner = slot.getInterviewer().getId().equals(principal.getId());
        boolean privileged = principal.getRole().equals(Role.ADMIN.name())
                || principal.getRole().equals(Role.HR.name());
        if (!owner && !privileged) {
            throw new BusinessRuleException("Not allowed to cancel this slot");
        }
        if (slot.getStatus() == SlotStatus.BOOKED) {
            throw new BusinessRuleException("Cannot cancel a booked slot — cancel the interview first");
        }
        slot.setStatus(SlotStatus.CANCELLED);
        slotRepository.save(slot);

        outbox.record(topics.getSlotEvents(), "SLOT_CANCELLED", "InterviewSlot", slot.getId(),
                Map.of("interviewerId", slot.getInterviewer().getId().toString()));
        audit.log(principal, "SLOT_CANCELLED", "InterviewSlot", slot.getId(), null);
    }

    @Transactional(readOnly = true)
    public List<SlotResponse> mySlots(UUID interviewerId) {
        return slotRepository.findByInterviewerIdAndStatus(interviewerId, SlotStatus.AVAILABLE).stream()
                .sorted(Comparator.comparing(InterviewSlot::getStartTime))
                .map(mapper::toSlotResponse)
                .toList();
    }

    @Transactional(readOnly = true)
    public List<SlotResponse> allMySlots(UUID interviewerId) {
        return slotRepository.findByInterviewerIdOrderByStartTimeAsc(interviewerId).stream()
                .map(mapper::toSlotResponse)
                .toList();
    }

    @Transactional(readOnly = true)
    public List<SlotResponse> availableSlots() {
        return slotRepository
                .findByStatusAndStartTimeAfterOrderByStartTimeAsc(SlotStatus.AVAILABLE, Instant.now())
                .stream()
                .map(mapper::toSlotResponse)
                .toList();
    }

    /**
     * Ranks available slots for a candidate on exact skill overlap, semantic
     * adjacency and seniority fit.
     */
    @Transactional(readOnly = true)
    public List<MatchedSlotResponse> matchSlots(MatchSlotsRequest request) {
        Candidate candidate = candidateService.getEntity(request.getCandidateId());
        if (candidate.getStatus() != CandidateStatus.ACTIVE) {
            throw new BusinessRuleException("Candidate is not active");
        }
        if (!request.getTo().isAfter(request.getFrom())) {
            throw new BusinessRuleException("'to' must be after 'from'");
        }

        int minOverlap = request.getMinSkillOverlap() != null ? request.getMinSkillOverlap() : 1;
        boolean requireExp = request.getRequireExperienceMatch() == null || request.getRequireExperienceMatch();

        Set<String> candidateSkills = candidate.getSkills().stream()
                .map(SkillGraph::normalize)
                .collect(Collectors.toSet());

        List<InterviewSlot> slots = slotRepository.findAvailableInRange(
                request.getFrom(), request.getTo(), requireExp ? candidate.getYearsExperience() : 0);

        List<MatchedSlotResponse> matches = new ArrayList<>();
        for (InterviewSlot slot : slots) {
            User interviewer = slot.getInterviewer();
            Set<String> interviewerSkills = interviewer.getSkills().stream()
                    .map(SkillGraph::normalize)
                    .collect(Collectors.toSet());

            Set<String> overlap = new LinkedHashSet<>(candidateSkills);
            overlap.retainAll(interviewerSkills);
            if (overlap.size() < minOverlap) {
                continue;
            }

            boolean expMatch = interviewer.getYearsExperience() >= candidate.getYearsExperience();
            if (requireExp && !expMatch) {
                continue;
            }

            double coverage = skillGraph.coverage(candidateSkills, interviewerSkills);
            double score = overlap.size() * 10.0
                    + coverage * 8.0
                    + Math.min(interviewer.getYearsExperience() - candidate.getYearsExperience(), 10) * 0.5;

            MatchedSlotResponse m = new MatchedSlotResponse();
            m.setSlot(mapper.toSlotResponse(slot));
            m.setSkillOverlapCount(overlap.size());
            m.setOverlappingSkills(overlap);
            m.setExperienceMatch(expMatch);
            m.setSemanticCoverage(Math.round(coverage * 100) / 100.0);
            m.setMatchScore(Math.round(score * 10) / 10.0);
            matches.add(m);
        }

        matches.sort(Comparator.comparingDouble(MatchedSlotResponse::getMatchScore).reversed());
        return matches;
    }

    public InterviewSlot getSlot(UUID id) {
        return slotRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Slot not found: " + id));
    }
}
