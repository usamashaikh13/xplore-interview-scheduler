package com.xplore.domain;

public enum Recommendation {
    STRONG_HIRE(2),
    HIRE(1),
    NO_HIRE(-1),
    STRONG_NO_HIRE(-2);

    private final int weight;

    Recommendation(int weight) {
        this.weight = weight;
    }

    public int getWeight() {
        return weight;
    }
}
