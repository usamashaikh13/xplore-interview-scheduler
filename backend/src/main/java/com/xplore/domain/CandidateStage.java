package com.xplore.domain;

/** Where a candidate sits in the hiring funnel. */
public enum CandidateStage {
    APPLIED(0),
    SCREENING(1),
    TECHNICAL(2),
    SYSTEM_DESIGN(3),
    HIRING_MANAGER(4),
    OFFER(5),
    HIRED(6),
    REJECTED(-1);

    private final int order;

    CandidateStage(int order) {
        this.order = order;
    }

    public int getOrder() {
        return order;
    }
}
