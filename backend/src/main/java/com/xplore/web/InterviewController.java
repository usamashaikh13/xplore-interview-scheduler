package com.xplore.web;

import com.xplore.dto.InterviewDtos.*;
import com.xplore.dto.RescheduleDtos.RescheduleRequest;
import com.xplore.security.UserPrincipal;
import com.xplore.service.CalendarService;
import com.xplore.service.InterviewService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/interviews")
@RequiredArgsConstructor
@Tag(name = "Interviews")
public class InterviewController {

    private final InterviewService interviewService;
    private final CalendarService calendarService;

    @PostMapping
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Schedule interview for exactly one slot (rejects multi-slot booking)")
    public ResponseEntity<InterviewResponse> schedule(
            @AuthenticationPrincipal UserPrincipal principal,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @Valid @RequestBody ScheduleInterviewRequest request) {
        if (idempotencyKey != null && !idempotencyKey.isBlank() && request.getIdempotencyKey() == null) {
            request.setIdempotencyKey(idempotencyKey);
        }
        InterviewService.ScheduleOutcome outcome = interviewService.schedule(principal, request);
        // A replayed request did not create anything, so 201 would be a lie.
        return ResponseEntity
                .status(outcome.replayed() ? HttpStatus.OK : HttpStatus.CREATED)
                .body(outcome.interview());
    }

    @PatchMapping("/{id}/status")
    @PreAuthorize("hasAnyRole('HR','ADMIN','INTERVIEWER')")
    public InterviewResponse updateStatus(@AuthenticationPrincipal UserPrincipal principal,
                                          @PathVariable UUID id,
                                          @Valid @RequestBody UpdateInterviewStatusRequest request) {
        return interviewService.updateStatus(principal, id, request);
    }

    @PostMapping("/{id}/reschedule")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Move an interview to a different slot, releasing the original")
    public InterviewResponse reschedule(@AuthenticationPrincipal UserPrincipal principal,
                                        @PathVariable UUID id,
                                        @Valid @RequestBody RescheduleRequest request) {
        return interviewService.reschedule(principal, id, request);
    }

    @GetMapping("/{id}/calendar.ics")
    @PreAuthorize("hasAnyRole('HR','ADMIN','INTERVIEWER')")
    @Operation(summary = "Download an RFC-5545 calendar invite for this interview")
    public ResponseEntity<String> calendar(@PathVariable UUID id) {
        String ics = calendarService.icsFor(id);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"xplore-interview.ics\"")
                .contentType(MediaType.parseMediaType("text/calendar;charset=UTF-8"))
                .body(ics);
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public List<InterviewResponse> list() {
        return interviewService.listAll();
    }

    @GetMapping("/mine")
    @PreAuthorize("hasAnyRole('INTERVIEWER','ADMIN')")
    public List<InterviewResponse> mine(@AuthenticationPrincipal UserPrincipal principal) {
        return interviewService.forInterviewer(principal.getId());
    }

    @GetMapping("/candidate/{candidateId}")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public List<InterviewResponse> forCandidate(@PathVariable UUID candidateId) {
        return interviewService.forCandidate(candidateId);
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAnyRole('HR','ADMIN','INTERVIEWER')")
    public InterviewResponse get(@PathVariable UUID id) {
        return interviewService.get(id);
    }
}
