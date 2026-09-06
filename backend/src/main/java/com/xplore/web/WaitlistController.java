package com.xplore.web;

import com.xplore.dto.WaitlistDtos.*;
import com.xplore.security.UserPrincipal;
import com.xplore.service.WaitlistService;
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
@RequestMapping("/api/v1/waitlist")
@RequiredArgsConstructor
@Tag(name = "Waitlist")
public class WaitlistController {

    private final WaitlistService waitlistService;

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Queue a candidate for auto-booking when a slot frees up")
    public WaitlistResponse add(@AuthenticationPrincipal UserPrincipal principal,
                                @Valid @RequestBody AddWaitlistRequest request) {
        return waitlistService.add(principal, request);
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public List<WaitlistResponse> list() {
        return waitlistService.listActive();
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    public void remove(@AuthenticationPrincipal UserPrincipal principal, @PathVariable UUID id) {
        waitlistService.remove(principal, id);
    }
}
