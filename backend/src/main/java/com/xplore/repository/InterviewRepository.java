package com.xplore.repository;

import com.xplore.domain.Interview;
import com.xplore.domain.InterviewStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface InterviewRepository extends JpaRepository<Interview, UUID> {

    List<Interview> findByCandidateId(UUID candidateId);

    List<Interview> findByInterviewerId(UUID interviewerId);

    Optional<Interview> findBySlotId(UUID slotId);

    /** True when a live (non-cancelled) interview currently holds this slot. */
    boolean existsByActiveSlotId(UUID slotId);

    @Query("""
            SELECT COUNT(i) > 0 FROM Interview i
            WHERE i.candidate.id = :candidateId
              AND i.status = com.xplore.domain.InterviewStatus.SCHEDULED
              AND i.slot.startTime < :endTime
              AND i.slot.endTime > :startTime
            """)
    boolean hasOverlappingScheduledInterview(@Param("candidateId") UUID candidateId,
                                             @Param("startTime") java.time.Instant startTime,
                                             @Param("endTime") java.time.Instant endTime);

    @Query("""
            SELECT COUNT(i) > 0 FROM Interview i
            WHERE i.candidate.id = :candidateId
              AND i.id <> :excludeInterviewId
              AND i.status = com.xplore.domain.InterviewStatus.SCHEDULED
              AND i.slot.startTime < :endTime
              AND i.slot.endTime > :startTime
            """)
    boolean hasOtherOverlappingScheduledInterview(@Param("candidateId") UUID candidateId,
                                                  @Param("excludeInterviewId") UUID excludeInterviewId,
                                                  @Param("startTime") java.time.Instant startTime,
                                                  @Param("endTime") java.time.Instant endTime);

    List<Interview> findByStatus(InterviewStatus status);

    Optional<Interview> findByIdempotencyKey(String idempotencyKey);

    long countByStatus(InterviewStatus status);

    @Query("""
            SELECT COUNT(i) FROM Interview i
            WHERE i.interviewer.id = :interviewerId
              AND i.status = com.xplore.domain.InterviewStatus.SCHEDULED
            """)
    long countScheduledForInterviewer(@Param("interviewerId") UUID interviewerId);

    @Query("""
            SELECT i FROM Interview i
            WHERE i.status = com.xplore.domain.InterviewStatus.SCHEDULED
              AND i.slot.startTime BETWEEN :from AND :to
            ORDER BY i.slot.startTime ASC
            """)
    List<Interview> findScheduledBetween(@Param("from") java.time.Instant from,
                                         @Param("to") java.time.Instant to);
}
