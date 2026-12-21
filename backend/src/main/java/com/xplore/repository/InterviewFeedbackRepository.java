package com.xplore.repository;

import com.xplore.domain.InterviewFeedback;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface InterviewFeedbackRepository extends JpaRepository<InterviewFeedback, UUID> {

    Optional<InterviewFeedback> findByInterviewId(UUID interviewId);

    boolean existsByInterviewId(UUID interviewId);

    List<InterviewFeedback> findByInterviewerId(UUID interviewerId);

    @Query("""
            SELECT f FROM InterviewFeedback f
            JOIN FETCH f.interview i
            WHERE i.candidate.id = :candidateId
            ORDER BY f.createdAt ASC
            """)
    List<InterviewFeedback> findByCandidateId(@Param("candidateId") UUID candidateId);

    @Query("SELECT AVG(f.overallRating) FROM InterviewFeedback f WHERE f.interviewer.id = :interviewerId")
    Double averageRatingByInterviewer(@Param("interviewerId") UUID interviewerId);

    @Query("SELECT COUNT(f) FROM InterviewFeedback f WHERE f.interviewer.id = :interviewerId")
    long countByInterviewer(@Param("interviewerId") UUID interviewerId);

    @Query("""
            SELECT f.interview.candidate.id, COUNT(f)
            FROM InterviewFeedback f
            GROUP BY f.interview.candidate.id
            """)
    List<Object[]> countByCandidateGrouped();
}
