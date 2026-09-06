package com.xplore.domain;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

import java.time.Instant;
import java.util.UUID;

/**
 * An interview is bound to exactly ONE slot.
 * Unique constraints enforce: one interview per slot, and one active interview
 * cannot hold multiple slots (enforced at service layer + unique slot_id).
 */
@Entity
@Table(name = "interviews", indexes = {
        @Index(name = "idx_interviews_candidate", columnList = "candidate_id"),
        @Index(name = "idx_interviews_status", columnList = "status")
}, uniqueConstraints = {
        @UniqueConstraint(name = "uk_interview_active_slot", columnNames = "activeSlotId"),
        @UniqueConstraint(name = "uk_interview_idempotency", columnNames = "idempotencyKey")
})
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Interview {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "candidate_id", nullable = false)
    private Candidate candidate;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "interviewer_id", nullable = false)
    private User interviewer;

    /** Exactly one slot per interview — never two. */
    @OneToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "slot_id", nullable = false, unique = true)
    private InterviewSlot slot;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "scheduled_by_id", nullable = false)
    private User scheduledBy;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    @Builder.Default
    private InterviewStatus status = InterviewStatus.SCHEDULED;

    /**
     * Mirrors {@code slot_id} while this interview actually holds the slot, and
     * is unique — that constraint is what makes double-booking impossible.
     * Cancelling nulls it so the slot can be booked again, while {@code slot}
     * itself is retained for history. Nullable unique columns permit many NULLs.
     */
    @Column(unique = true)
    private UUID activeSlotId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 24)
    @Builder.Default
    private InterviewRound round = InterviewRound.TECHNICAL;

    /**
     * Client-supplied de-duplication token. A retried POST with the same key
     * returns the original interview instead of creating a second booking.
     */
    @Column(length = 80, unique = true)
    private String idempotencyKey;

    @Column(length = 1000)
    private String notes;

    @Column(length = 80)
    private String meetingLink;

    @CreationTimestamp
    @Column(nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp
    private Instant updatedAt;
}
