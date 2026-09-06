package com.xplore.domain;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/** Structured scorecard submitted by the interviewer after an interview. */
@Entity
@Table(name = "interview_feedback", uniqueConstraints = {
        @UniqueConstraint(name = "uk_feedback_interview", columnNames = "interview_id")
})
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class InterviewFeedback {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @OneToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "interview_id", nullable = false, unique = true)
    private Interview interview;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "interviewer_id", nullable = false)
    private User interviewer;

    /** 1..5 */
    @Column(nullable = false)
    private Integer overallRating;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Recommendation recommendation;

    @ElementCollection(fetch = FetchType.EAGER)
    @CollectionTable(name = "feedback_skill_ratings", joinColumns = @JoinColumn(name = "feedback_id"))
    @MapKeyColumn(name = "skill", length = 80)
    @Column(name = "rating", nullable = false)
    @Builder.Default
    private Map<String, Integer> skillRatings = new HashMap<>();

    @Column(length = 2000)
    private String strengths;

    @Column(length = 2000)
    private String concerns;

    /** AI-generated digest of this scorecard, if requested. */
    @Column(length = 2000)
    private String aiSummary;

    @CreationTimestamp
    @Column(nullable = false, updatable = false)
    private Instant createdAt;
}
