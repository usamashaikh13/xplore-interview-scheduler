package com.xplore.service;

import com.xplore.ai.SkillGraph;
import com.xplore.domain.*;
import com.xplore.dto.AnalyticsDtos.DashboardResponse;
import com.xplore.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
@RequiredArgsConstructor
public class AnalyticsService {

    private final CandidateRepository candidateRepository;
    private final UserRepository userRepository;
    private final InterviewRepository interviewRepository;
    private final InterviewSlotRepository slotRepository;
    private final InterviewFeedbackRepository feedbackRepository;
    private final OutboxService outboxService;

    @Transactional(readOnly = true)
    public DashboardResponse dashboard() {
        DashboardResponse d = new DashboardResponse();

        d.setTotalCandidates(candidateRepository.count());
        List<User> interviewers = userRepository.findByRoleAndActiveTrue(Role.INTERVIEWER);
        d.setTotalInterviewers(interviewers.size());

        d.setInterviewsScheduled(interviewRepository.countByStatus(InterviewStatus.SCHEDULED));
        d.setInterviewsCompleted(interviewRepository.countByStatus(InterviewStatus.COMPLETED));
        d.setInterviewsCancelled(interviewRepository.countByStatus(InterviewStatus.CANCELLED));
        d.setInterviewsNoShow(interviewRepository.countByStatus(InterviewStatus.NO_SHOW));

        long total = slotRepository.count();
        long available = slotRepository.countByStatus(SlotStatus.AVAILABLE);
        long booked = slotRepository.countByStatus(SlotStatus.BOOKED);
        long cancelled = slotRepository.countByStatus(SlotStatus.CANCELLED);
        d.setSlotsTotal(total);
        d.setSlotsAvailable(available);
        d.setSlotsBooked(booked);
        d.setSlotsCancelled(cancelled);
        long usable = total - cancelled;
        d.setSlotUtilizationPct(usable == 0 ? 0 : round1(booked * 100.0 / usable));

        Instant now = Instant.now();
        d.setUpcomingNext7Days(
                interviewRepository.findScheduledBetween(now, now.plus(7, ChronoUnit.DAYS)).size());

        long feedbackCount = feedbackRepository.count();
        long finished = d.getInterviewsCompleted() + d.getInterviewsNoShow();
        d.setFeedbackSubmitted(feedbackCount);
        d.setFeedbackCoveragePct(finished == 0 ? 0 : round1(Math.min(100.0, feedbackCount * 100.0 / finished)));

        Map<String, Long> byStage = new LinkedHashMap<>();
        for (CandidateStage stage : CandidateStage.values()) {
            byStage.put(stage.name(), candidateRepository.countByStage(stage));
        }
        d.setCandidatesByStage(byStage);

        List<DashboardResponse.InterviewerLoad> loads = new ArrayList<>();
        for (User interviewer : interviewers) {
            DashboardResponse.InterviewerLoad load = new DashboardResponse.InterviewerLoad();
            load.setInterviewerId(interviewer.getId());
            load.setName(interviewer.getFullName());
            load.setYearsExperience(interviewer.getYearsExperience());
            long totalForInterviewer = slotRepository.countByInterviewerId(interviewer.getId());
            long cancelledForInterviewer = slotRepository.countByInterviewerIdAndStatus(
                    interviewer.getId(), SlotStatus.CANCELLED);
            long usableForInterviewer = Math.max(0, totalForInterviewer - cancelledForInterviewer);
            long bookedForThem = slotRepository.countByInterviewerIdAndStatus(
                    interviewer.getId(), SlotStatus.BOOKED);
            load.setSlotsPublished(usableForInterviewer);
            load.setInterviewsBooked(bookedForThem);
            load.setFeedbackSubmitted(feedbackRepository.countByInterviewer(interviewer.getId()));
            Double avg = feedbackRepository.averageRatingByInterviewer(interviewer.getId());
            load.setAverageRatingGiven(avg == null ? null : round1(avg));
            load.setUtilizationPct(usableForInterviewer == 0 ? 0 : round1(bookedForThem * 100.0 / usableForInterviewer));
            loads.add(load);
        }
        loads.sort(Comparator.comparingDouble(DashboardResponse.InterviewerLoad::getUtilizationPct).reversed());
        d.setInterviewerLoad(loads);

        d.setSkillGaps(skillGaps(interviewers));
        d.setOutbox(outboxService.counts());
        return d;
    }

    /** Where candidate demand outruns interviewer coverage. */
    private List<DashboardResponse.SkillGap> skillGaps(List<User> interviewers) {
        Map<String, Long> demand = new HashMap<>();
        candidateRepository.findByStatus(CandidateStatus.ACTIVE).forEach(c ->
                c.getSkills().forEach(s ->
                        demand.merge(SkillGraph.normalize(s), 1L, Long::sum)));

        Map<String, Long> supply = new HashMap<>();
        interviewers.forEach(u ->
                u.getSkills().forEach(s ->
                        supply.merge(SkillGraph.normalize(s), 1L, Long::sum)));

        List<DashboardResponse.SkillGap> gaps = new ArrayList<>();
        demand.forEach((skill, count) -> {
            long coverage = supply.getOrDefault(skill, 0L);
            DashboardResponse.SkillGap gap = new DashboardResponse.SkillGap();
            gap.setSkill(skill);
            gap.setCandidateDemand(count);
            gap.setInterviewerSupply(coverage);
            gap.setStatus(coverage == 0 ? "UNCOVERED"
                    : count > coverage * 4 ? "STRAINED" : "HEALTHY");
            gaps.add(gap);
        });
        gaps.sort(Comparator
                .comparing((DashboardResponse.SkillGap g) -> switch (g.getStatus()) {
                    case "UNCOVERED" -> 0;
                    case "STRAINED" -> 1;
                    default -> 2;
                })
                .thenComparing(Comparator.comparingLong(
                        DashboardResponse.SkillGap::getCandidateDemand).reversed()));
        return gaps;
    }

    private static double round1(double value) {
        return Math.round(value * 10) / 10.0;
    }
}
