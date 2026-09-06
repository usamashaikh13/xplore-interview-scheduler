package com.xplore.repository;

import com.xplore.domain.Candidate;
import com.xplore.domain.CandidateStage;
import com.xplore.domain.CandidateStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface CandidateRepository extends JpaRepository<Candidate, UUID> {
    Optional<Candidate> findByEmailIgnoreCase(String email);
    boolean existsByEmailIgnoreCase(String email);
    List<Candidate> findByStatus(CandidateStatus status);
    Page<Candidate> findByStatus(CandidateStatus status, Pageable pageable);
    long countByStage(CandidateStage stage);
    List<Candidate> findByStage(CandidateStage stage);
}
