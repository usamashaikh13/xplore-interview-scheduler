package com.xplore.dto;

import com.xplore.domain.InterviewRound;
import com.xplore.domain.SlotStatus;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Future;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;

public final class SlotDtos {
    private SlotDtos() {}

    @Data
    public static class CreateSlotRequest {
        @NotNull @Future
        private Instant startTime;
        @NotNull @Future
        private Instant endTime;

        @AssertTrue(message = "endTime must be after startTime")
        public boolean isValidRange() {
            return startTime != null && endTime != null && endTime.isAfter(startTime);
        }
    }

    @Data
    public static class SlotResponse {
        private UUID id;
        private UUID interviewerId;
        private String interviewerName;
        private Set<String> interviewerSkills;
        private Integer interviewerExperience;
        private Instant startTime;
        private Instant endTime;
        private SlotStatus status;
    }

    @Data
    public static class MatchSlotsRequest {
        @NotNull
        private UUID candidateId;
        @NotNull
        private Instant from;
        @NotNull
        private Instant to;
        /** Minimum overlapping skills required (default 1). */
        private Integer minSkillOverlap = 1;
        /** If true, interviewer experience must be >= candidate experience. */
        private Boolean requireExperienceMatch = true;
        /** Which panel to search. HR/screening hide engineering interviewers. */
        private InterviewRound round = InterviewRound.TECHNICAL;
    }

    @Data
    public static class MatchedSlotResponse {
        private SlotResponse slot;
        private int skillOverlapCount;
        private Set<String> overlappingSkills;
        private boolean experienceMatch;
        /** 0..1 similarity across the candidate's whole skill set. */
        private double semanticCoverage;
        private double matchScore;
    }

    @Data
    public static class BulkCreateSlotsRequest {
        @jakarta.validation.constraints.NotEmpty
        @jakarta.validation.Valid
        private java.util.List<CreateSlotRequest> slots;
    }
}
