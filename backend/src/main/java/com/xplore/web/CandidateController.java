package com.xplore.web;

import com.xplore.dto.CandidateDtos.*;
import com.xplore.service.CandidateService;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/candidates")
@RequiredArgsConstructor
@Tag(name = "Candidates")
public class CandidateController {

    private final CandidateService candidateService;

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public CandidateResponse create(@Valid @RequestBody CreateCandidateRequest request) {
        return candidateService.create(request);
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public CandidateResponse update(@PathVariable UUID id, @Valid @RequestBody UpdateCandidateRequest request) {
        return candidateService.update(id, request);
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAnyRole('HR','ADMIN','INTERVIEWER')")
    public CandidateResponse get(@PathVariable UUID id) {
        return candidateService.get(id);
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public List<CandidateResponse> list(@RequestParam(defaultValue = "false") boolean all) {
        return all ? candidateService.listAll() : candidateService.listActive();
    }

    @GetMapping("/paged")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public Page<CandidateResponse> paged(@RequestParam(defaultValue = "0") int page,
                                         @RequestParam(defaultValue = "20") int size) {
        return candidateService.page(page, size);
    }

    @GetMapping("/{id}/resume")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public Map<String, String> resume(@PathVariable UUID id) {
        String text = candidateService.resumeText(id);
        return Map.of("resumeText", text == null ? "" : text);
    }
}
