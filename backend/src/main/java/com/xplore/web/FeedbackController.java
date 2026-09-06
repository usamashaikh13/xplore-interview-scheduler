package com.xplore.web;

import com.xplore.dto.FeedbackDtos.*;
import com.xplore.security.UserPrincipal;
import com.xplore.service.FeedbackService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/feedback")
@RequiredArgsConstructor
@Tag(name = "Feedback & Scorecards")
public class FeedbackController {

    private final FeedbackService feedbackService;

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAnyRole('INTERVIEWER','HR','ADMIN')")
    @Operation(summary = "Submit the scorecard for an interview (one per interview)")
    public FeedbackResponse submit(@AuthenticationPrincipal UserPrincipal principal,
                                   @Valid @RequestBody SubmitFeedbackRequest request) {
        return feedbackService.submit(principal, request);
    }

    @GetMapping("/interview/{interviewId}")
    @PreAuthorize("hasAnyRole('INTERVIEWER','HR','ADMIN')")
    public FeedbackResponse forInterview(@PathVariable UUID interviewId) {
        return feedbackService.forInterview(interviewId);
    }

    @GetMapping("/candidate/{candidateId}")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public List<FeedbackResponse> forCandidate(@PathVariable UUID candidateId) {
        return feedbackService.forCandidate(candidateId);
    }

    @GetMapping("/mine")
    @PreAuthorize("hasAnyRole('INTERVIEWER','ADMIN')")
    public List<FeedbackResponse> mine(@AuthenticationPrincipal UserPrincipal principal) {
        return feedbackService.mine(principal.getId());
    }
}
