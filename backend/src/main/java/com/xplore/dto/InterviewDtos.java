package com.xplore.dto;

import com.xplore.domain.InterviewRound;
import com.xplore.domain.InterviewStatus;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class InterviewDtos {
    private InterviewDtos() {}

    /**
     * Schedule an interview for a candidate against exactly ONE slot.
     * Passing multiple slotIds is rejected — one interview cannot book two slots.
     */
    @Data
    public static class ScheduleInterviewRequest {
        @NotNull
        private UUID candidateId;
        @NotNull
        private UUID slotId;
        /** Rejected when non-empty — one interview = one slot. */
        private List<UUID> additionalSlotIds;
        private InterviewRound round = InterviewRound.TECHNICAL;
        /** Optional de-duplication token for safe client retries. */
        @Size(max = 80)
        private String idempotencyKey;
        @Size(max = 1000)
        private String notes;
        @Size(max = 80)
        private String meetingLink;
    }

    @Data
    public static class InterviewResponse {
        private UUID id;
        private UUID candidateId;
        private String candidateName;
        private UUID interviewerId;
        private String interviewerName;
        private UUID slotId;
        private Instant startTime;
        private Instant endTime;
        private InterviewStatus status;
        private InterviewRound round;
        private String notes;
        private String meetingLink;
        private String scheduledByName;
        private boolean feedbackSubmitted;
        private Instant createdAt;
    }

    @Data
    public static class UpdateInterviewStatusRequest {
        @NotNull
        private InterviewStatus status;
        @Size(max = 1000)
        private String notes;
    }
}
