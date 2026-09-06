package com.xplore.web;

import com.xplore.ai.AiService;
import com.xplore.ai.CopilotService;
import com.xplore.dto.AiDtos.*;
import com.xplore.security.UserPrincipal;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/ai")
@RequiredArgsConstructor
@Tag(name = "AI")
public class AiController {

    private final AiService aiService;
    private final CopilotService copilotService;

    @GetMapping("/status")
    @Operation(summary = "Which AI provider is active and what it can do")
    public AiStatusResponse status() {
        return aiService.status();
    }

    @PostMapping("/parse-resume")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Extract skills, experience and seniority from resume text")
    public ParsedResumeResponse parseResume(@Valid @RequestBody ParseResumeRequest request) {
        return aiService.parseResume(request);
    }

    @PostMapping("/explain-match")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Explain why an interviewer fits a candidate, with confidence")
    public MatchExplanationResponse explainMatch(@Valid @RequestBody ExplainMatchRequest request) {
        return aiService.explainMatch(request);
    }

    @PostMapping("/questions")
    @PreAuthorize("hasAnyRole('HR','ADMIN','INTERVIEWER')")
    @Operation(summary = "Generate round-specific interview questions for a candidate")
    public GeneratedQuestionsResponse questions(@Valid @RequestBody GenerateQuestionsRequest request) {
        return aiService.generateQuestions(request);
    }

    @PostMapping("/summarize-candidate")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Consolidate every scorecard into one hiring recommendation")
    public CandidateSummaryResponse summarize(@Valid @RequestBody SummarizeCandidateRequest request) {
        return aiService.summarizeCandidate(request);
    }

    @PostMapping("/copilot")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Natural-language scheduling, e.g. 'book Priya with a Kafka expert next week'")
    public CopilotResponse copilot(@AuthenticationPrincipal UserPrincipal principal,
                                   @Valid @RequestBody CopilotRequest request) {
        return copilotService.handle(principal, request);
    }
}
