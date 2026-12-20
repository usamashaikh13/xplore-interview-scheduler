package com.xplore.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

public final class AiDtos {
    private AiDtos() {}

    // --- 1. Resume parsing ---

    @Data
    public static class ParseResumeRequest {
        @NotBlank
        @Size(max = 20000)
        private String resumeText;
        /** Optional: persist extracted fields onto this candidate. */
        private UUID candidateId;
    }

    @Data
    public static class ParsedResumeResponse {
        private String fullName;
        private String email;
        private String phone;
        private String targetRole;
        private Set<String> skills;
        private Integer yearsExperience;
        private String seniority;
        private String summary;
        private String provider;
        private boolean appliedToCandidate;
    }

    // --- 2. Semantic match explanation ---

    @Data
    public static class ExplainMatchRequest {
        @NotNull
        private UUID candidateId;
        @NotNull
        private UUID slotId;
    }

    @Data
    public static class MatchExplanationResponse {
        private UUID candidateId;
        private UUID slotId;
        private String candidateName;
        private String interviewerName;
        private Set<String> exactOverlap;
        private List<String> adjacentSkills;
        private Set<String> uncoveredSkills;
        private double semanticCoverage;
        private double confidence;
        private String verdict;
        private String rationale;
        private String provider;
    }

    // --- 3. Interview question generation ---

    @Data
    public static class GenerateQuestionsRequest {
        @NotNull
        private UUID candidateId;
        private UUID interviewId;
        private String round;
        private Integer count = 6;
    }

    @Data
    public static class GeneratedQuestionsResponse {
        private UUID candidateId;
        private String candidateName;
        private String round;
        private List<Question> questions;
        private String provider;

        @Data
        public static class Question {
            private String skill;
            private String difficulty;
            private String question;
            private String lookingFor;
        }
    }

    // --- 4. Feedback summarization ---

    @Data
    public static class SummarizeCandidateRequest {
        @NotNull
        private UUID candidateId;
    }

    @Data
    public static class CandidateSummaryResponse {
        private UUID candidateId;
        private String candidateName;
        private int roundsCompleted;
        private double averageRating;
        private String consensusRecommendation;
        private List<String> strengths;
        private List<String> concerns;
        private Map<String, Double> skillAverages;
        private String narrative;
        private String suggestedNextStep;
        private String provider;
    }

    // --- 5. Natural-language scheduling copilot ---

    @Data
    public static class CopilotRequest {
        @NotBlank
        @Size(max = 500)
        private String prompt;
        /** When true the copilot books the top match instead of only proposing it. */
        private boolean autoBook = false;
    }

    @Data
    public static class CopilotResponse {
        private String interpretedIntent;
        private String candidateName;
        private UUID candidateId;
        private Set<String> requiredSkills;
        private Instant windowStart;
        private Instant windowEnd;
        private List<SlotDtos.MatchedSlotResponse> proposedSlots;
        private InterviewDtos.InterviewResponse bookedInterview;
        private String message;
        private String provider;
    }

    @Data
    public static class AiStatusResponse {
        private String activeProvider;
        private boolean remoteEnabled;
        private List<String> capabilities;
        private String note;
    }
}
