package com.xplore.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.util.UUID;

public final class RescheduleDtos {
    private RescheduleDtos() {}

    @Data
    public static class RescheduleRequest {
        /** The slot to move the interview onto. Still exactly one slot. */
        @NotNull
        private UUID newSlotId;
        @Size(max = 500)
        private String reason;
    }
}
