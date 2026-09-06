package com.xplore.dto;

import com.xplore.domain.InterviewRound;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.time.Instant;
import java.util.UUID;

public final class WaitlistDtos {
    private WaitlistDtos() {}

    @Data
    public static class AddWaitlistRequest {
        @NotNull
        private UUID candidateId;
        private InterviewRound desiredRound = InterviewRound.TECHNICAL;
        @NotNull
        private Instant windowStart;
        @NotNull
        private Instant windowEnd;
        @Min(0) @Max(100)
        private Integer priority = 0;
    }

    @Data
    public static class WaitlistResponse {
        private UUID id;
        private UUID candidateId;
        private String candidateName;
        private InterviewRound desiredRound;
        private Instant windowStart;
        private Instant windowEnd;
        private Integer priority;
        private boolean active;
        private UUID fulfilledInterviewId;
        private Instant createdAt;
    }
}
