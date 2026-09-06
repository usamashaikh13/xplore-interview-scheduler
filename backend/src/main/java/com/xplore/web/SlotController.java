package com.xplore.web;

import com.xplore.dto.SlotDtos.*;
import com.xplore.security.UserPrincipal;
import com.xplore.service.SlotService;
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
@RequestMapping("/api/v1/slots")
@RequiredArgsConstructor
@Tag(name = "Interview Slots")
public class SlotController {

    private final SlotService slotService;

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAnyRole('INTERVIEWER','ADMIN')")
    @Operation(summary = "Interviewer publishes an availability slot")
    public SlotResponse create(@AuthenticationPrincipal UserPrincipal principal,
                               @Valid @RequestBody CreateSlotRequest request) {
        return slotService.createSlot(principal, request);
    }

    @PostMapping("/bulk")
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAnyRole('INTERVIEWER','ADMIN')")
    @Operation(summary = "Publish a week of availability in one call (max 50)")
    public List<SlotResponse> createBulk(@AuthenticationPrincipal UserPrincipal principal,
                                         @Valid @RequestBody BulkCreateSlotsRequest request) {
        return slotService.createSlots(principal, request.getSlots());
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @PreAuthorize("hasAnyRole('INTERVIEWER','HR','ADMIN')")
    public void cancel(@AuthenticationPrincipal UserPrincipal principal, @PathVariable UUID id) {
        slotService.cancelSlot(principal, id);
    }

    @GetMapping("/mine")
    @PreAuthorize("hasAnyRole('INTERVIEWER','ADMIN')")
    public List<SlotResponse> mine(@AuthenticationPrincipal UserPrincipal principal) {
        return slotService.mySlots(principal.getId());
    }

    @GetMapping("/mine/all")
    @PreAuthorize("hasAnyRole('INTERVIEWER','ADMIN')")
    @Operation(summary = "Every slot this interviewer published, including booked ones")
    public List<SlotResponse> mineAll(@AuthenticationPrincipal UserPrincipal principal) {
        return slotService.allMySlots(principal.getId());
    }

    @GetMapping("/available")
    @PreAuthorize("hasAnyRole('HR','ADMIN','INTERVIEWER')")
    public List<SlotResponse> available() {
        return slotService.availableSlots();
    }

    @PostMapping("/match")
    @PreAuthorize("hasAnyRole('HR','ADMIN')")
    @Operation(summary = "Find slots matching candidate skills & experience")
    public List<MatchedSlotResponse> match(@Valid @RequestBody MatchSlotsRequest request) {
        return slotService.matchSlots(request);
    }
}
