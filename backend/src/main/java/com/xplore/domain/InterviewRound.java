package com.xplore.domain;

/** Stages of the hiring loop; each interview belongs to exactly one round. */
public enum InterviewRound {
    SCREENING(1),
    TECHNICAL(2),
    SYSTEM_DESIGN(3),
    HIRING_MANAGER(4),
    HR_ROUND(5);

    private final int defaultOrder;

    InterviewRound(int defaultOrder) {
        this.defaultOrder = defaultOrder;
    }

    public int getDefaultOrder() {
        return defaultOrder;
    }
}
