package com.xplore.ai;

import com.xplore.domain.Candidate;
import com.xplore.domain.InterviewRound;
import com.xplore.domain.User;
import com.xplore.dto.AiDtos.CopilotRequest;
import com.xplore.dto.AiDtos.CopilotResponse;
import com.xplore.dto.SlotDtos.MatchSlotsRequest;
import com.xplore.dto.SlotDtos.MatchedSlotResponse;
import com.xplore.exception.ResourceNotFoundException;
import com.xplore.repository.UserRepository;
import com.xplore.security.UserPrincipal;
import com.xplore.service.AuditService;
import com.xplore.service.CandidateService;
import com.xplore.service.InterviewService;
import com.xplore.service.Mapper;
import com.xplore.service.SlotService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * Turns a natural-language request such as "book Priya with a Kafka expert next
 * week" into a ranked slot list, and optionally books the top match through the
 * same guarded path HR uses.
 */
@Service
@RequiredArgsConstructor
public class CopilotService {

    private final AiService aiService;
    private final SlotService slotService;
    private final InterviewService interviewService;
    private final CandidateService candidateService;
    private final UserRepository userRepository;
    private final AuditService audit;
    private final Mapper mapper;

    @Transactional
    public CopilotResponse handle(UserPrincipal principal, CopilotRequest request) {
        AiService.CopilotIntent intent = aiService.interpret(request.getPrompt());

        CopilotResponse response = new CopilotResponse();
        response.setInterpretedIntent(intent.interpreted());
        response.setCandidateId(intent.candidateId());
        response.setCandidateName(intent.candidateName());
        response.setRequiredSkills(intent.skills());
        response.setWindowStart(intent.windowStart());
        response.setWindowEnd(intent.windowEnd());
        response.setProvider(aiService.providerName());

        if (intent.candidateId() == null) {
            response.setProposedSlots(List.of());
            response.setMessage(aiService.copilotNarrative(intent, 0, false));
            return response;
        }

        MatchSlotsRequest matchRequest = new MatchSlotsRequest();
        matchRequest.setCandidateId(intent.candidateId());
        matchRequest.setFrom(intent.windowStart());
        matchRequest.setTo(intent.windowEnd());
        matchRequest.setRound(intent.round());
        matchRequest.setMinSkillOverlap(1);
        matchRequest.setRequireExperienceMatch(true);

        List<MatchedSlotResponse> matches = slotService.matchSlots(matchRequest);

        // When the prompt named specific skills, prefer interviewers who cover them.
        if (!intent.skills().isEmpty()) {
            List<MatchedSlotResponse> filtered = matches.stream()
                    .filter(m -> m.getOverlappingSkills().stream().anyMatch(intent.skills()::contains))
                    .toList();
            if (!filtered.isEmpty()) {
                matches = filtered;
            }
        }

        response.setProposedSlots(matches.stream().limit(5).toList());

        boolean booked = false;
        if (request.isAutoBook() && !matches.isEmpty()) {
            Candidate candidate = candidateService.getEntity(intent.candidateId());
            User hr = userRepository.findById(principal.getId())
                    .orElseThrow(() -> new ResourceNotFoundException("User not found"));
            var slot = slotService.getSlot(matches.get(0).getSlot().getId());
            var interview = interviewService.book(hr, candidate, slot, intent.round(),
                    "Booked by AI copilot: " + request.getPrompt(), null, null, true);
            audit.log(principal, "COPILOT_INTERVIEW_SCHEDULED", "Interview", interview.getId(),
                    "%s with %s via prompt".formatted(candidate.getFullName(), slot.getInterviewer().getFullName()));
            // Same guarded path HR uses — no privileged shortcut for the AI.
            response.setBookedInterview(mapper.toInterviewResponse(interview, false));
            booked = true;
        }

        response.setMessage(aiService.copilotNarrative(intent, matches.size(), booked));
        return response;
    }
}
