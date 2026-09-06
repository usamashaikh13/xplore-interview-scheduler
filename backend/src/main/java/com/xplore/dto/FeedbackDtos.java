package com.xplore.dto;

import com.xplore.domain.InterviewRound;
import com.xplore.domain.Recommendation;
import jakarta.validation.constraints.*;
import lombok.Data;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

public final class FeedbackDtos {
    private FeedbackDtos() {}

    @Data
    public static class SubmitFeedbackRequest {
        @NotNull
        private UUID interviewId;
        @NotNull @Min(1) @Max(5)
        private Integer overallRating;
        @NotNull
        private Recommendation recommendation;
        /** skill -> 1..5 */
        private Map<@NotBlank String, @Min(1) @Max(5) Integer> skillRatings;
        @Size(max = 2000)
        private String strengths;
        @Size(max = 2000)
        private String concerns;
        /** Ask the AI layer to attach a digest of this scorecard. */
        private boolean generateAiSummary = false;
    }

    @Data
    public static class FeedbackResponse {
        private UUID id;
        private UUID interviewId;
        private UUID candidateId;
        private String candidateName;
        private String interviewerName;
        private InterviewRound round;
        private Integer overallRating;
        private Recommendation recommendation;
        private Map<String, Integer> skillRatings;
        private String strengths;
        private String concerns;
        private String aiSummary;
        private Instant createdAt;
    }
}
