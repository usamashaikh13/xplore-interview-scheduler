package com.xplore;

import com.xplore.domain.*;
import com.xplore.dto.CandidateDtos.UpdateCandidateRequest;
import com.xplore.dto.InterviewDtos.UpdateInterviewStatusRequest;
import com.xplore.dto.RescheduleDtos.RescheduleRequest;
import com.xplore.dto.SlotDtos.CreateSlotRequest;
import com.xplore.dto.WaitlistDtos.AddWaitlistRequest;
import com.xplore.exception.BusinessRuleException;
import com.xplore.repository.*;
import com.xplore.security.UserPrincipal;
import com.xplore.service.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class BackendDesignInvariantsTest {

    @Mock InterviewRepository interviewRepository;
    @Mock InterviewSlotRepository slotRepository;
    @Mock InterviewFeedbackRepository feedbackRepository;
    @Mock CandidateRepository candidateRepository;
    @Mock WaitlistEntryRepository waitlistRepository;
    @Mock UserRepository userRepository;
    @Mock CandidateService candidateService;
    @Mock AuditService audit;
    @Mock Mapper mapper;

    @InjectMocks InterviewService interviewService;
    @InjectMocks SlotService slotService;
    @InjectMocks WaitlistService waitlistService;

    @Test
    void rejectsReopeningCancelledInterview() {
        UUID id = UUID.randomUUID();
        Interview interview = Interview.builder().id(id).status(InterviewStatus.CANCELLED).build();
        when(interviewRepository.findById(id)).thenReturn(Optional.of(interview));

        UpdateInterviewStatusRequest req = new UpdateInterviewStatusRequest();
        req.setStatus(InterviewStatus.SCHEDULED);

        assertThrows(BusinessRuleException.class,
                () -> interviewService.updateStatus(mock(UserPrincipal.class), id, req));
    }

    @Test
    void rejectsRescheduleOntoWrongPanel() {
        UUID interviewId = UUID.randomUUID();
        UUID oldSlotId = UUID.randomUUID();
        UUID newSlotId = UUID.randomUUID();

        User hrPanel = User.builder()
                .id(UUID.randomUUID())
                .role(Role.INTERVIEWER)
                .department("People Ops")
                .skills(Set.of("hr", "recruiting"))
                .yearsExperience(8)
                .build();

        InterviewSlot oldSlot = InterviewSlot.builder().id(oldSlotId).status(SlotStatus.BOOKED).build();
        InterviewSlot newSlot = InterviewSlot.builder()
                .id(newSlotId)
                .interviewer(hrPanel)
                .status(SlotStatus.AVAILABLE)
                .startTime(Instant.now().plus(2, ChronoUnit.DAYS))
                .endTime(Instant.now().plus(2, ChronoUnit.DAYS).plus(1, ChronoUnit.HOURS))
                .build();

        Interview interview = Interview.builder()
                .id(interviewId)
                .status(InterviewStatus.SCHEDULED)
                .round(InterviewRound.TECHNICAL)
                .slot(oldSlot)
                .build();

        when(interviewRepository.findById(interviewId)).thenReturn(Optional.of(interview));
        when(slotRepository.findById(newSlotId)).thenReturn(Optional.of(newSlot));
        when(interviewRepository.existsByActiveSlotId(newSlotId)).thenReturn(false);

        RescheduleRequest req = new RescheduleRequest();
        req.setNewSlotId(newSlotId);

        assertThrows(BusinessRuleException.class,
                () -> interviewService.reschedule(mock(UserPrincipal.class), interviewId, req));
    }

    @Test
    void rejectsPublishingSlotInPast() {
        UserPrincipal principal = mock(UserPrincipal.class);
        UUID userId = UUID.randomUUID();
        when(principal.getId()).thenReturn(userId);
        when(userRepository.findById(userId)).thenReturn(Optional.of(
                User.builder().id(userId).role(Role.INTERVIEWER).build()));

        CreateSlotRequest req = new CreateSlotRequest();
        req.setStartTime(Instant.now().minus(2, ChronoUnit.HOURS));
        req.setEndTime(Instant.now().minus(1, ChronoUnit.HOURS));

        assertThrows(BusinessRuleException.class, () -> slotService.createSlot(principal, req));
    }

    @Test
    void rejectsWaitlistingInactiveCandidate() {
        UUID candId = UUID.randomUUID();
        Candidate withdrawn = Candidate.builder().id(candId).status(CandidateStatus.WITHDRAWN).build();
        when(candidateService.getEntity(candId)).thenReturn(withdrawn);

        AddWaitlistRequest req = new AddWaitlistRequest();
        req.setCandidateId(candId);
        req.setDesiredRound(InterviewRound.TECHNICAL);
        req.setWindowStart(Instant.now().plus(1, ChronoUnit.DAYS));
        req.setWindowEnd(Instant.now().plus(5, ChronoUnit.DAYS));

        assertThrows(BusinessRuleException.class,
                () -> waitlistService.add(mock(UserPrincipal.class), req));
    }
}
