package com.xplore.service;

import com.xplore.domain.*;
import com.xplore.dto.AuthDtos.UserResponse;
import com.xplore.dto.CandidateDtos.CandidateResponse;
import com.xplore.dto.FeedbackDtos.FeedbackResponse;
import com.xplore.dto.InterviewDtos.InterviewResponse;
import com.xplore.dto.SlotDtos.SlotResponse;
import com.xplore.dto.WaitlistDtos.WaitlistResponse;
import org.springframework.stereotype.Component;

import java.util.HashMap;

@Component
public class Mapper {

    public UserResponse toUserResponse(User user) {
        UserResponse r = new UserResponse();
        r.setId(user.getId());
        r.setEmail(user.getEmail());
        r.setFullName(user.getFullName());
        r.setRole(user.getRole());
        r.setSkills(user.getSkills());
        r.setYearsExperience(user.getYearsExperience());
        r.setDepartment(user.getDepartment());
        return r;
    }

    public CandidateResponse toCandidateResponse(Candidate c) {
        CandidateResponse r = new CandidateResponse();
        r.setId(c.getId());
        r.setFullName(c.getFullName());
        r.setEmail(c.getEmail());
        r.setPhone(c.getPhone());
        r.setSkills(c.getSkills());
        r.setYearsExperience(c.getYearsExperience());
        r.setStatus(c.getStatus());
        r.setStage(c.getStage());
        r.setTargetRole(c.getTargetRole());
        r.setHasResume(c.getResumeText() != null && !c.getResumeText().isBlank());
        r.setNotes(c.getNotes());
        r.setCreatedAt(c.getCreatedAt());
        return r;
    }

    public SlotResponse toSlotResponse(InterviewSlot slot) {
        SlotResponse r = new SlotResponse();
        r.setId(slot.getId());
        r.setInterviewerId(slot.getInterviewer().getId());
        r.setInterviewerName(slot.getInterviewer().getFullName());
        r.setInterviewerSkills(slot.getInterviewer().getSkills());
        r.setInterviewerExperience(slot.getInterviewer().getYearsExperience());
        r.setStartTime(slot.getStartTime());
        r.setEndTime(slot.getEndTime());
        r.setStatus(slot.getStatus());
        return r;
    }

    public InterviewResponse toInterviewResponse(Interview i) {
        return toInterviewResponse(i, false);
    }

    public InterviewResponse toInterviewResponse(Interview i, boolean feedbackSubmitted) {
        InterviewResponse r = new InterviewResponse();
        r.setId(i.getId());
        r.setCandidateId(i.getCandidate().getId());
        r.setCandidateName(i.getCandidate().getFullName());
        r.setInterviewerId(i.getInterviewer().getId());
        r.setInterviewerName(i.getInterviewer().getFullName());
        r.setSlotId(i.getSlot().getId());
        r.setStartTime(i.getSlot().getStartTime());
        r.setEndTime(i.getSlot().getEndTime());
        r.setStatus(i.getStatus());
        r.setRound(i.getRound());
        r.setNotes(i.getNotes());
        r.setMeetingLink(i.getMeetingLink());
        r.setScheduledByName(i.getScheduledBy().getFullName());
        r.setFeedbackSubmitted(feedbackSubmitted);
        r.setCreatedAt(i.getCreatedAt());
        return r;
    }

    public FeedbackResponse toFeedbackResponse(InterviewFeedback f) {
        FeedbackResponse r = new FeedbackResponse();
        r.setId(f.getId());
        r.setInterviewId(f.getInterview().getId());
        r.setCandidateId(f.getInterview().getCandidate().getId());
        r.setCandidateName(f.getInterview().getCandidate().getFullName());
        r.setInterviewerName(f.getInterviewer().getFullName());
        r.setRound(f.getInterview().getRound());
        r.setOverallRating(f.getOverallRating());
        r.setRecommendation(f.getRecommendation());
        r.setSkillRatings(new HashMap<>(f.getSkillRatings()));
        r.setStrengths(f.getStrengths());
        r.setConcerns(f.getConcerns());
        r.setAiSummary(f.getAiSummary());
        r.setCreatedAt(f.getCreatedAt());
        return r;
    }

    public WaitlistResponse toWaitlistResponse(WaitlistEntry w) {
        WaitlistResponse r = new WaitlistResponse();
        r.setId(w.getId());
        r.setCandidateId(w.getCandidate().getId());
        r.setCandidateName(w.getCandidate().getFullName());
        r.setDesiredRound(w.getDesiredRound());
        r.setWindowStart(w.getWindowStart());
        r.setWindowEnd(w.getWindowEnd());
        r.setPriority(w.getPriority());
        r.setActive(w.isActive());
        r.setFulfilledInterviewId(w.getFulfilledInterviewId());
        r.setCreatedAt(w.getCreatedAt());
        return r;
    }
}
