package com.xplore.service;

import com.xplore.config.XploreTopics;
import com.xplore.domain.*;
import com.xplore.dto.FeedbackDtos.*;
import com.xplore.exception.BusinessRuleException;
import com.xplore.exception.ResourceNotFoundException;
import com.xplore.repository.InterviewFeedbackRepository;
import com.xplore.repository.InterviewRepository;
import com.xplore.security.UserPrincipal;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class FeedbackService {

    private final InterviewFeedbackRepository feedbackRepository;
    private final InterviewRepository interviewRepository;
    private final CandidateService candidateService;
    private final OutboxService outbox;
    private final XploreTopics topics;
    private final AuditService audit;
    private final Mapper mapper;

    /** One scorecard per interview, and only the assigned interviewer may file it. */
    @Transactional
    public FeedbackResponse submit(UserPrincipal principal, SubmitFeedbackRequest request) {
        Interview interview = interviewRepository.findById(request.getInterviewId())
                .orElseThrow(() -> new ResourceNotFoundException(
                        "Interview not found: " + request.getInterviewId()));

        boolean isAssigned = interview.getInterviewer().getId().equals(principal.getId());
        boolean privileged = Role.ADMIN.name().equals(principal.getRole())
                || Role.HR.name().equals(principal.getRole());
        if (!isAssigned && !privileged) {
            throw new BusinessRuleException("Only the assigned interviewer can submit this scorecard");
        }
        if (interview.getStatus() == InterviewStatus.CANCELLED) {
            throw new BusinessRuleException("Cannot submit feedback for a cancelled interview");
        }
        if (feedbackRepository.existsByInterviewId(interview.getId())) {
            throw new BusinessRuleException("Feedback already submitted for this interview");
        }
        boolean hasStrengths = request.getStrengths() != null && !request.getStrengths().isBlank();
        boolean hasConcerns = request.getConcerns() != null && !request.getConcerns().isBlank();
        boolean hasSkillRatings = request.getSkillRatings() != null && !request.getSkillRatings().isEmpty();
        if (!hasStrengths && !hasConcerns && !hasSkillRatings) {
            throw new IllegalArgumentException("Please add strengths, concerns, or at least one skill rating before submitting");
        }

        Map<String, Integer> ratings = new HashMap<>();
        if (request.getSkillRatings() != null) {
            request.getSkillRatings().forEach((skill, rating) ->
                    ratings.put(skill.trim().toLowerCase(), rating));
        }

        InterviewFeedback feedback = feedbackRepository.saveAndFlush(InterviewFeedback.builder()
                .interview(interview)
                .interviewer(interview.getInterviewer())
                .overallRating(request.getOverallRating())
                .recommendation(request.getRecommendation())
                .skillRatings(ratings)
                .strengths(request.getStrengths())
                .concerns(request.getConcerns())
                .build());

        // Submitting a scorecard completes the round.
        if (interview.getStatus() == InterviewStatus.SCHEDULED) {
            interview.setStatus(InterviewStatus.COMPLETED);
            interviewRepository.save(interview);
        }

        Candidate candidate = interview.getCandidate();
        if (request.getRecommendation() == Recommendation.STRONG_NO_HIRE
                && candidate.getStatus() != CandidateStatus.HIRED) {
            candidate.setStage(CandidateStage.REJECTED);
            candidate.setStatus(CandidateStatus.REJECTED);
        } else if (interview.getRound() == InterviewRound.HR_ROUND
                && request.getRecommendation().getWeight() > 0) {
            candidateService.advanceStage(candidate, CandidateStage.OFFER);
        }

        Map<String, Object> payload = Map.of(
                "interviewId", interview.getId().toString(),
                "candidateId", candidate.getId().toString(),
                "candidateName", candidate.getFullName(),
                "interviewerId", interview.getInterviewer().getId().toString(),
                "round", interview.getRound().name(),
                "overallRating", request.getOverallRating(),
                "recommendation", request.getRecommendation().name());

        outbox.record(topics.getFeedbackEvents(), "FEEDBACK_SUBMITTED", "InterviewFeedback",
                feedback.getId(), payload);
        outbox.record(topics.getAnalyticsEvents(), "FEEDBACK_SUBMITTED", "InterviewFeedback",
                feedback.getId(), payload);
        audit.log(principal, "FEEDBACK_SUBMITTED", "Interview", interview.getId(),
                "%d/5 %s".formatted(request.getOverallRating(), request.getRecommendation()));

        return mapper.toFeedbackResponse(feedback);
    }

    @Transactional
    public void attachAiSummary(UUID feedbackId, String summary) {
        feedbackRepository.findById(feedbackId).ifPresent(f -> {
            f.setAiSummary(summary);
            feedbackRepository.save(f);
        });
    }

    @Transactional(readOnly = true)
    public FeedbackResponse forInterview(UUID interviewId) {
        return feedbackRepository.findByInterviewId(interviewId)
                .map(mapper::toFeedbackResponse)
                .orElseThrow(() -> new ResourceNotFoundException("No feedback for interview " + interviewId));
    }

    @Transactional(readOnly = true)
    public List<FeedbackResponse> forCandidate(UUID candidateId) {
        return feedbackRepository.findByCandidateId(candidateId).stream()
                .map(mapper::toFeedbackResponse)
                .toList();
    }

    @Transactional(readOnly = true)
    public List<FeedbackResponse> mine(UUID interviewerId) {
        return feedbackRepository.findByInterviewerId(interviewerId).stream()
                .map(mapper::toFeedbackResponse)
                .toList();
    }
}
