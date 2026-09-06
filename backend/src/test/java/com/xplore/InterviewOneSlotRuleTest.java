package com.xplore;

import com.xplore.dto.InterviewDtos.ScheduleInterviewRequest;
import com.xplore.exception.BusinessRuleException;
import com.xplore.kafka.EventPublisher;
import com.xplore.repository.InterviewRepository;
import com.xplore.repository.InterviewSlotRepository;
import com.xplore.repository.UserRepository;
import com.xplore.security.UserPrincipal;
import com.xplore.service.CandidateService;
import com.xplore.service.InterviewService;
import com.xplore.service.Mapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

@ExtendWith(MockitoExtension.class)
class InterviewOneSlotRuleTest {

    @Mock InterviewRepository interviewRepository;
    @Mock InterviewSlotRepository slotRepository;
    @Mock UserRepository userRepository;
    @Mock CandidateService candidateService;
    @Mock EventPublisher eventPublisher;
    @Mock Mapper mapper;

    @InjectMocks InterviewService interviewService;

    @Test
    void rejectsBookingTwoSlotsForOneInterview() {
        ScheduleInterviewRequest req = new ScheduleInterviewRequest();
        req.setCandidateId(UUID.randomUUID());
        req.setSlotId(UUID.randomUUID());
        req.setAdditionalSlotIds(List.of(UUID.randomUUID()));

        UserPrincipal hr = org.mockito.Mockito.mock(UserPrincipal.class);

        BusinessRuleException ex = assertThrows(BusinessRuleException.class,
                () -> interviewService.schedule(hr, req));
        assertTrue(ex.getMessage().contains("cannot book two slots"));
    }
}
