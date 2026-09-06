package com.xplore.repository;

import com.xplore.domain.WaitlistEntry;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface WaitlistEntryRepository extends JpaRepository<WaitlistEntry, UUID> {

    List<WaitlistEntry> findByActiveTrueOrderByPriorityDescCreatedAtAsc();

    boolean existsByCandidateIdAndActiveTrue(UUID candidateId);

    /** Active entries whose window contains the released slot. */
    @Query("""
            SELECT w FROM WaitlistEntry w
            JOIN FETCH w.candidate c
            WHERE w.active = true
              AND w.windowStart <= :start
              AND w.windowEnd >= :end
            ORDER BY w.priority DESC, w.createdAt ASC
            """)
    List<WaitlistEntry> findCandidatesFor(@Param("start") Instant start, @Param("end") Instant end);
}
