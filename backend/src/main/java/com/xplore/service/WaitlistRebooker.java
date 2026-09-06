package com.xplore.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

import java.util.List;
import java.util.UUID;

/**
 * When a slot is released, the highest-priority compatible waitlisted candidate
 * is booked automatically. Deliberately not transactional itself: each attempt
 * runs in its own transaction via {@link WaitlistBooker}, so a rebooking failure
 * can never roll back the cancellation that triggered it.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class WaitlistRebooker {

    private final WaitlistService waitlistService;
    private final WaitlistBooker booker;

    @TransactionalEventListener
    public void onSlotReleased(SlotReleasedEvent event) {
        List<UUID> candidates = waitlistService.eligibleEntryIdsFor(event.slotId());
        for (UUID entryId : candidates) {
            try {
                if (booker.tryBook(entryId, event.slotId())) {
                    return;
                }
            } catch (RuntimeException ex) {
                log.debug("Waitlist entry {} could not take slot {}: {}",
                        entryId, event.slotId(), ex.getMessage());
            }
        }
    }
}
