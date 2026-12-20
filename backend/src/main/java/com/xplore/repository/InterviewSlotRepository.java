package com.xplore.repository;

import com.xplore.domain.InterviewSlot;
import com.xplore.domain.SlotStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface InterviewSlotRepository extends JpaRepository<InterviewSlot, UUID> {

    List<InterviewSlot> findByInterviewerIdAndStatus(UUID interviewerId, SlotStatus status);

    List<InterviewSlot> findByStatusAndStartTimeAfterOrderByStartTimeAsc(SlotStatus status, Instant after);

    @Query("""
            SELECT s FROM InterviewSlot s
            WHERE s.interviewer.id = :interviewerId
              AND s.status <> com.xplore.domain.SlotStatus.CANCELLED
              AND s.startTime < :endTime
              AND s.endTime > :startTime
            """)
    List<InterviewSlot> findOverlapping(@Param("interviewerId") UUID interviewerId,
                                        @Param("startTime") Instant startTime,
                                        @Param("endTime") Instant endTime);

    @Query("""
            SELECT s FROM InterviewSlot s
            JOIN FETCH s.interviewer i
            WHERE s.status = com.xplore.domain.SlotStatus.AVAILABLE
              AND s.startTime >= :from
              AND s.endTime <= :to
              AND i.active = true
              AND i.yearsExperience >= :minExperience
            """)
    List<InterviewSlot> findAvailableInRange(@Param("from") Instant from,
                                             @Param("to") Instant to,
                                             @Param("minExperience") Integer minExperience);

    long countByStatus(SlotStatus status);

    long countByInterviewerId(UUID interviewerId);

    long countByInterviewerIdAndStatus(UUID interviewerId, SlotStatus status);

    List<InterviewSlot> findByInterviewerIdOrderByStartTimeAsc(UUID interviewerId);
}
