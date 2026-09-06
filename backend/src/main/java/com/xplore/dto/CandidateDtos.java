package com.xplore.dto;

import com.xplore.domain.CandidateStage;
import com.xplore.domain.CandidateStatus;
import jakarta.validation.constraints.*;
import lombok.Data;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;

public final class CandidateDtos {
    private CandidateDtos() {}

    @Data
    public static class CreateCandidateRequest {
        @NotBlank @Size(max = 120)
        private String fullName;
        @Email @NotBlank
        private String email;
        @Size(max = 40)
        private String phone;
        @NotEmpty
        private Set<@NotBlank String> skills;
        @NotNull @Min(0) @Max(50)
        private Integer yearsExperience;
        @Size(max = 120)
        private String targetRole;
        @Size(max = 20000)
        private String resumeText;
        @Size(max = 500)
        private String notes;
    }

    @Data
    public static class UpdateCandidateRequest {
        @Size(max = 120)
        private String fullName;
        @Size(max = 40)
        private String phone;
        private Set<@NotBlank String> skills;
        @Min(0) @Max(50)
        private Integer yearsExperience;
        private CandidateStatus status;
        private CandidateStage stage;
        @Size(max = 120)
        private String targetRole;
        @Size(max = 500)
        private String notes;
    }

    @Data
    public static class CandidateResponse {
        private UUID id;
        private String fullName;
        private String email;
        private String phone;
        private Set<String> skills;
        private Integer yearsExperience;
        private CandidateStatus status;
        private CandidateStage stage;
        private String targetRole;
        private boolean hasResume;
        private String notes;
        private Instant createdAt;

        /** Hiring-eligibility bookkeeping — see CandidateService.MIN rounds gate. */
        private int completedRounds;
        private int minRoundsForHire;
        private int remainingRoundsForHire;
        private boolean eligibleForHire;
    }
}
