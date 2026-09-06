package com.xplore.service;

import java.util.UUID;

/**
 * Raised when a booked slot returns to the pool. Handled after commit so the
 * waitlist rebooker never runs inside the cancelling transaction.
 */
public record SlotReleasedEvent(UUID slotId) {
}
