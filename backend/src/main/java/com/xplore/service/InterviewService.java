package com.xplore.service;

import com.xplore.ai.SkillGraph;
import com.xplore.config.XploreTopics;
import com.xplore.domain.*;
import com.xplore.dto.InterviewDtos.*;
import com.xplore.dto.RescheduleDtos.RescheduleRequest;
import com.xplore.exception.BusinessRuleException;
import com.xplore.exception.ResourceNotFoundException;
import com.xplore.repository.InterviewFeedbackRepository;
import com.xplore.repository.InterviewRepository;
import com.xplore.repository.InterviewSlotRepository;
import com.xplore.repository.UserRepository;
import com.xplore.security.UserPrincipal;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Slf4j
public class InterviewService {

    private final InterviewRepository interviewRepository;
    private final InterviewSlotRepository slotRepository;
    private final InterviewFeedbackRepository feedbackRepository;
    private final UserRepository userRepository;
    private final CandidateService candidateService;
    private final OutboxService outbox;
    private final XploreTopics topics;
    private final AuditService audit;
    private final Mapper mapper;
    private final org.springframework.context.ApplicationEventPublisher events;

    /** {@code replayed} lets the controller answer 200 instead of 201 on a retry. */
    public record ScheduleOutcome(InterviewResponse interview, boolean replayed) {}

    /**
     * Books exactly ONE slot. Multi-slot requests are rejected outright, and the
     * combination of an idempotency key, a unique slot constraint and optimistic
     * locking makes concurrent double-booking impossible.
     */
    @Transactional
    public ScheduleOutcome schedule(UserPrincipal hrPrincipal, ScheduleInterviewRequest request) {
        if (request.getAdditionalSlotIds() != null && !request.getAdditionalSlotIds().isEmpty()) {
            throw new BusinessRuleException(
                    "One interview cannot book two slots. Provide a single slotId only.");
        }

        // Retried request with the same token returns the original booking.
        if (request.getIdempotencyKey() != null && !request.getIdempotencyKey().isBlank()) {
            Optional<Interview> existing =
                    interviewRepository.findByIdempotencyKey(request.getIdempotencyKey());
            if (existing.isPresent()) {
                return new ScheduleOutcome(mapper.toInterviewResponse(existing.get(),
                        feedbackRepository.existsByInterviewId(existing.get().getId())), true);
            }
        }

        User hr = userRepository.findById(hrPrincipal.getId())
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));
        if (hr.getRole() != Role.HR && hr.getRole() != Role.ADMIN) {
            throw new BusinessRuleException("Only HR can schedule interviews");
        }

        Candidate candidate = candidateService.getEntity(request.getCandidateId());
        if (candidate.getStatus() != CandidateStatus.ACTIVE) {
            throw new BusinessRuleException("Candidate is not active");
        }

        InterviewSlot slot = slotRepository.findById(request.getSlotId())
                .orElseThrow(() -> new ResourceNotFoundException("Slot not found: " + request.getSlotId()));

        InterviewRound round = request.getRound() != null ? request.getRound() : InterviewRound.TECHNICAL;
        Interview interview = book(hr, candidate, slot, round, request.getNotes(),
                request.getMeetingLink(), request.getIdempotencyKey(), true);

        audit.log(hrPrincipal, "INTERVIEW_SCHEDULED", "Interview", interview.getId(),
                "%s with %s at %s".formatted(candidate.getFullName(),
                        slot.getInterviewer().getFullName(), slot.getStartTime()));

        return new ScheduleOutcome(mapper.toInterviewResponse(interview, false), false);
    }

    /**
     * Shared booking path used by HR scheduling, the AI copilot and waitlist
     * auto-rebooking, so every route enforces the same invariants.
     */
    @Transactional
    public Interview book(User scheduledBy, Candidate candidate, InterviewSlot slot, InterviewRound round,
                          String notes, String meetingLink, String idempotencyKey, boolean enforceFit) {
        if (slot.getStatus() != SlotStatus.AVAILABLE) {
            throw new BusinessRuleException("Slot is not available (status=" + slot.getStatus() + ")");
        }
        if (interviewRepository.existsByActiveSlotId(slot.getId())) {
            throw new BusinessRuleException("This slot is already booked by another interview");
        }
        if (interviewRepository.hasOverlappingScheduledInterview(
                candidate.getId(), slot.getStartTime(), slot.getEndTime())) {
            throw new BusinessRuleException(
                    "Candidate already has a scheduled interview overlapping this time");
        }

        User interviewer = slot.getInterviewer();
        if (enforceFit) {
            InterviewRound panelRound = round != null ? round : InterviewRound.TECHNICAL;
            if (!SlotService.eligibleForRound(interviewer, panelRound)) {
                throw new BusinessRuleException(
                        "This interviewer is not on the panel for " + panelRound.name().replace('_', ' '));
            }
            Set<String> candidateSkills = candidate.getSkills().stream()
                    .map(SkillGraph::normalize).collect(Collectors.toSet());
            Set<String> interviewerSkills = interviewer.getSkills().stream()
                    .map(SkillGraph::normalize).collect(Collectors.toSet());
            Set<String> requiredSkills = SlotService.querySkillsForRound(panelRound, candidateSkills);
            if (Collections.disjoint(requiredSkills, interviewerSkills)) {
                throw new BusinessRuleException(
                        "No skill overlap between candidate and interviewer — pick a better match");
            }
            if (interviewer.getYearsExperience() < candidate.getYearsExperience()) {
                throw new BusinessRuleException(
                        "Interviewer experience (%dy) is below candidate experience (%dy)"
                                .formatted(interviewer.getYearsExperience(), candidate.getYearsExperience()));
            }
        }

        slot.setStatus(SlotStatus.BOOKED);
        try {
            slotRepository.saveAndFlush(slot);
        } catch (DataIntegrityViolationException | ObjectOptimisticLockingFailureException ex) {
            throw new BusinessRuleException("Slot was just booked by another request — choose another slot");
        }

        Interview interview = Interview.builder()
                .candidate(candidate)
                .interviewer(interviewer)
                .slot(slot)
                .activeSlotId(slot.getId())
                .scheduledBy(scheduledBy)
                .status(InterviewStatus.SCHEDULED)
                .round(round)
                .idempotencyKey(idempotencyKey != null && !idempotencyKey.isBlank() ? idempotencyKey : null)
                .notes(notes)
                .meetingLink(meetingLink != null && !meetingLink.isBlank()
                        ? meetingLink
                        : "https://meet.xplore.local/" + UUID.randomUUID().toString().substring(0, 8))
                .build();

        try {
            interview = interviewRepository.saveAndFlush(interview);
        } catch (DataIntegrityViolationException ex) {
            throw new BusinessRuleException(
                    "Could not book slot — one interview per slot, and one interview cannot book two slots");
        }

        candidateService.advanceStage(candidate, stageFor(round));

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("candidateId", candidate.getId().toString());
        payload.put("candidateName", candidate.getFullName());
        payload.put("candidateEmail", candidate.getEmail());
        payload.put("interviewerId", interviewer.getId().toString());
        payload.put("interviewerName", interviewer.getFullName());
        payload.put("interviewerEmail", interviewer.getEmail());
        payload.put("slotId", slot.getId().toString());
        payload.put("startTime", slot.getStartTime().toString());
        payload.put("endTime", slot.getEndTime().toString());
        payload.put("round", round.name());
        payload.put("meetingLink", interview.getMeetingLink());
        payload.put("scheduledBy", scheduledBy.getEmail());

        outbox.record(topics.getInterviewEvents(), "INTERVIEW_SCHEDULED", "Interview", interview.getId(), payload);
        outbox.record(topics.getNotificationEvents(), "NOTIFY_INTERVIEW_SCHEDULED", "Interview",
                interview.getId(), payload);
        outbox.record(topics.getSlotEvents(), "SLOT_BOOKED", "InterviewSlot", slot.getId(),
                Map.of("interviewId", interview.getId().toString()));
        outbox.record(topics.getAnalyticsEvents(), "INTERVIEW_SCHEDULED", "Interview", interview.getId(), payload);

        return interview;
    }

    private static CandidateStage stageFor(InterviewRound round) {
        return switch (round) {
            case SCREENING -> CandidateStage.SCREENING;
            case TECHNICAL -> CandidateStage.TECHNICAL;
            case SYSTEM_DESIGN -> CandidateStage.SYSTEM_DESIGN;
            case HIRING_MANAGER, HR_ROUND -> CandidateStage.HIRING_MANAGER;
        };
    }

    @Transactional
    public InterviewResponse updateStatus(UserPrincipal principal, UUID interviewId,
                                          UpdateInterviewStatusRequest request) {
        Interview interview = interviewRepository.findById(interviewId)
                .orElseThrow(() -> new ResourceNotFoundException("Interview not found: " + interviewId));

        InterviewStatus previous = interview.getStatus();
        if (previous == InterviewStatus.CANCELLED && request.getStatus() != InterviewStatus.CANCELLED) {
            throw new BusinessRuleException("A cancelled interview cannot be reopened — book a new slot instead");
        }
        if (previous == InterviewStatus.COMPLETED && request.getStatus() == InterviewStatus.SCHEDULED) {
            throw new BusinessRuleException("A completed interview cannot move back to scheduled");
        }
        interview.setStatus(request.getStatus());
        if (request.getNotes() != null) {
            interview.setNotes(request.getNotes());
        }

        if (request.getStatus() == InterviewStatus.CANCELLED && previous == InterviewStatus.SCHEDULED) {
            InterviewSlot slot = interview.getSlot();
            // Release the slot before flushing so the unique constraint frees up.
            interview.setActiveSlotId(null);
            interviewRepository.saveAndFlush(interview);

            slot.setStatus(SlotStatus.AVAILABLE);
            slotRepository.saveAndFlush(slot);

            outbox.record(topics.getSlotEvents(), "SLOT_RELEASED", "InterviewSlot", slot.getId(),
                    Map.of("interviewId", interview.getId().toString()));
            outbox.record(topics.getInterviewEvents(), "INTERVIEW_CANCELLED", "Interview", interview.getId(),
                    Map.of("reason", Optional.ofNullable(request.getNotes()).orElse("cancelled")));
            outbox.record(topics.getNotificationEvents(), "NOTIFY_INTERVIEW_CANCELLED", "Interview",
                    interview.getId(), Map.of(
                            "candidateEmail", interview.getCandidate().getEmail(),
                            "interviewerEmail", interview.getInterviewer().getEmail(),
                            "startTime", slot.getStartTime().toString()));

            // A freed slot is offered to the waitlist once this commit lands.
            events.publishEvent(new SlotReleasedEvent(slot.getId()));
        } else {
            interviewRepository.saveAndFlush(interview);
        }

        audit.log(principal, "INTERVIEW_" + request.getStatus(), "Interview", interview.getId(),
                "from %s to %s".formatted(previous, request.getStatus()));

        return mapper.toInterviewResponse(interview,
                feedbackRepository.existsByInterviewId(interview.getId()));
    }

    /** Moves an interview to a different slot, releasing the old one. */
    @Transactional
    public InterviewResponse reschedule(UserPrincipal principal, UUID interviewId, RescheduleRequest request) {
        Interview interview = interviewRepository.findById(interviewId)
                .orElseThrow(() -> new ResourceNotFoundException("Interview not found: " + interviewId));
        if (interview.getStatus() != InterviewStatus.SCHEDULED) {
            throw new BusinessRuleException("Only a scheduled interview can be rescheduled");
        }

        InterviewSlot oldSlot = interview.getSlot();
        InterviewSlot newSlot = slotRepository.findById(request.getNewSlotId())
                .orElseThrow(() -> new ResourceNotFoundException("Slot not found: " + request.getNewSlotId()));

        if (newSlot.getId().equals(oldSlot.getId())) {
            throw new BusinessRuleException("Interview is already on that slot");
        }
        if (newSlot.getStatus() != SlotStatus.AVAILABLE) {
            throw new BusinessRuleException("Target slot is not available");
        }
        if (interviewRepository.existsByActiveSlotId(newSlot.getId())) {
            throw new BusinessRuleException("Target slot is already booked");
        }
        if (!SlotService.eligibleForRound(newSlot.getInterviewer(), interview.getRound())) {
            throw new BusinessRuleException(
                    "Target interviewer is not on the panel for " + interview.getRound().name().replace('_', ' '));
        }
        if (interviewRepository.hasOtherOverlappingScheduledInterview(
                interview.getCandidate().getId(), interview.getId(), newSlot.getStartTime(), newSlot.getEndTime())) {
            throw new BusinessRuleException("Candidate has another interview overlapping the new time");
        }

        newSlot.setStatus(SlotStatus.BOOKED);
        oldSlot.setStatus(SlotStatus.AVAILABLE);
        interview.setSlot(newSlot);
        interview.setActiveSlotId(newSlot.getId());
        interview.setInterviewer(newSlot.getInterviewer());
        if (request.getReason() != null) {
            interview.setNotes(Optional.ofNullable(interview.getNotes()).map(n -> n + " | ").orElse("")
                    + "Rescheduled: " + request.getReason());
        }

        try {
            slotRepository.saveAndFlush(newSlot);
            slotRepository.saveAndFlush(oldSlot);
            interviewRepository.saveAndFlush(interview);
        } catch (DataIntegrityViolationException | ObjectOptimisticLockingFailureException ex) {
            throw new BusinessRuleException("Target slot was just taken — pick another slot");
        }

        outbox.record(topics.getInterviewEvents(), "INTERVIEW_RESCHEDULED", "Interview", interview.getId(), Map.of(
                "fromSlotId", oldSlot.getId().toString(),
                "toSlotId", newSlot.getId().toString(),
                "newStartTime", newSlot.getStartTime().toString()));
        outbox.record(topics.getSlotEvents(), "SLOT_RELEASED", "InterviewSlot", oldSlot.getId(),
                Map.of("interviewId", interview.getId().toString()));
        outbox.record(topics.getNotificationEvents(), "NOTIFY_INTERVIEW_RESCHEDULED", "Interview",
                interview.getId(), Map.of(
                        "candidateEmail", interview.getCandidate().getEmail(),
                        "newStartTime", newSlot.getStartTime().toString()));

        audit.log(principal, "INTERVIEW_RESCHEDULED", "Interview", interview.getId(),
                "%s → %s".formatted(oldSlot.getStartTime(), newSlot.getStartTime()));

        events.publishEvent(new SlotReleasedEvent(oldSlot.getId()));

        return mapper.toInterviewResponse(interview,
                feedbackRepository.existsByInterviewId(interview.getId()));
    }

    @Transactional(readOnly = true)
    public List<InterviewResponse> listAll() {
        return interviewRepository.findAll().stream()
                .map(i -> mapper.toInterviewResponse(i, feedbackRepository.existsByInterviewId(i.getId())))
                .toList();
    }

    @Transactional(readOnly = true)
    public List<InterviewResponse> forInterviewer(UUID interviewerId) {
        return interviewRepository.findByInterviewerId(interviewerId).stream()
                .map(i -> mapper.toInterviewResponse(i, feedbackRepository.existsByInterviewId(i.getId())))
                .toList();
    }

    @Transactional(readOnly = true)
    public List<InterviewResponse> forCandidate(UUID candidateId) {
        return interviewRepository.findByCandidateId(candidateId).stream()
                .map(i -> mapper.toInterviewResponse(i, feedbackRepository.existsByInterviewId(i.getId())))
                .toList();
    }

    @Transactional(readOnly = true)
    public InterviewResponse get(UUID id) {
        Interview interview = interviewRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Interview not found: " + id));
        return mapper.toInterviewResponse(interview, feedbackRepository.existsByInterviewId(id));
    }

    public Interview getEntity(UUID id) {
        return interviewRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Interview not found: " + id));
    }
}
