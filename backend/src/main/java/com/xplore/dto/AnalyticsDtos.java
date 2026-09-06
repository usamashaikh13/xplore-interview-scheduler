package com.xplore.dto;

import lombok.Data;

import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class AnalyticsDtos {
    private AnalyticsDtos() {}

    @Data
    public static class DashboardResponse {
        private long totalCandidates;
        private long totalInterviewers;
        private long interviewsScheduled;
        private long interviewsCompleted;
        private long interviewsCancelled;
        private long interviewsNoShow;
        private long slotsTotal;
        private long slotsAvailable;
        private long slotsBooked;
        private long slotsCancelled;
        private double slotUtilizationPct;
        private long upcomingNext7Days;
        private long feedbackSubmitted;
        private double feedbackCoveragePct;
        private Map<String, Long> candidatesByStage;
        private List<InterviewerLoad> interviewerLoad;
        private List<SkillGap> skillGaps;
        private Map<String, Long> outbox;

        @Data
        public static class InterviewerLoad {
            private UUID interviewerId;
            private String name;
            private int yearsExperience;
            private long slotsPublished;
            private long interviewsBooked;
            private long feedbackSubmitted;
            private Double averageRatingGiven;
            private double utilizationPct;
        }

        @Data
        public static class SkillGap {
            private String skill;
            private long candidateDemand;
            private long interviewerSupply;
            private String status;
        }
    }
}
