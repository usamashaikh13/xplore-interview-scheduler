package com.xplore.service;

import com.xplore.domain.Interview;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.UUID;

/**
 * Produces RFC-5545 calendar invites so an interview can be added to Outlook,
 * Google Calendar or Apple Calendar straight from the UI.
 */
@Service
@RequiredArgsConstructor
public class CalendarService {

    private static final DateTimeFormatter ICS_FORMAT =
            DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC);

    private final InterviewService interviewService;

    @Transactional(readOnly = true)
    public String icsFor(UUID interviewId) {
        Interview interview = interviewService.getEntity(interviewId);

        String summary = "Interview: %s (%s)".formatted(
                interview.getCandidate().getFullName(),
                interview.getRound().name().replace('_', ' '));

        String description = """
                Candidate: %s (%dy, %s)
                Interviewer: %s
                Round: %s
                Join: %s"""
                .formatted(interview.getCandidate().getFullName(),
                        interview.getCandidate().getYearsExperience(),
                        String.join(", ", interview.getCandidate().getSkills()),
                        interview.getInterviewer().getFullName(),
                        interview.getRound().name(),
                        interview.getMeetingLink())
                .replace("\n", "\\n");

        return """
                BEGIN:VCALENDAR
                VERSION:2.0
                PRODID:-//Xplore//Interview Scheduler//EN
                CALSCALE:GREGORIAN
                METHOD:REQUEST
                BEGIN:VEVENT
                UID:%s@xplore
                DTSTAMP:%s
                DTSTART:%s
                DTEND:%s
                SUMMARY:%s
                DESCRIPTION:%s
                LOCATION:%s
                STATUS:%s
                ORGANIZER;CN=%s:mailto:%s
                ATTENDEE;CN=%s;ROLE=REQ-PARTICIPANT:mailto:%s
                ATTENDEE;CN=%s;ROLE=REQ-PARTICIPANT:mailto:%s
                BEGIN:VALARM
                TRIGGER:-PT15M
                ACTION:DISPLAY
                DESCRIPTION:Interview starts in 15 minutes
                END:VALARM
                END:VEVENT
                END:VCALENDAR
                """.formatted(
                interview.getId(),
                ICS_FORMAT.format(interview.getCreatedAt()),
                ICS_FORMAT.format(interview.getSlot().getStartTime()),
                ICS_FORMAT.format(interview.getSlot().getEndTime()),
                summary,
                description,
                interview.getMeetingLink(),
                interview.getStatus() == com.xplore.domain.InterviewStatus.CANCELLED ? "CANCELLED" : "CONFIRMED",
                interview.getScheduledBy().getFullName(), interview.getScheduledBy().getEmail(),
                interview.getInterviewer().getFullName(), interview.getInterviewer().getEmail(),
                interview.getCandidate().getFullName(), interview.getCandidate().getEmail());
    }
}
