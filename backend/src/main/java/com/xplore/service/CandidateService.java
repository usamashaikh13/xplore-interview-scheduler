package com.xplore.service;

import com.xplore.domain.Candidate;
import com.xplore.domain.CandidateStage;
import com.xplore.domain.CandidateStatus;
import com.xplore.dto.CandidateDtos.*;
import com.xplore.exception.BusinessRuleException;
import com.xplore.exception.ResourceNotFoundException;
import com.xplore.repository.CandidateRepository;
import com.xplore.repository.InterviewFeedbackRepository;
import com.xplore.security.UserPrincipal;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class CandidateService {

    private final CandidateRepository candidateRepository;
    private final InterviewFeedbackRepository feedbackRepository;
    private final AuditService audit;
    private final Mapper mapper;

    /**
     * Hiring gate: a candidate needs at least this many completed interview
     * rounds (a filed scorecard = a completed round) before HR can mark them
     * hired. Override with MIN_ROUNDS_FOR_HIRE.
     */
    @Value("${xplore.candidate.min-rounds-for-hire:2}")
    private int minRoundsForHire;

    @Transactional
    public CandidateResponse create(UserPrincipal principal, CreateCandidateRequest request) {
        if (candidateRepository.existsByEmailIgnoreCase(request.getEmail())) {
            throw new BusinessRuleException("Candidate email already exists");
        }
        Candidate c = Candidate.builder()
                .fullName(request.getFullName().trim())
                .email(request.getEmail().trim().toLowerCase())
                .phone(request.getPhone())
                .skills(lower(request.getSkills()))
                .yearsExperience(request.getYearsExperience())
                .targetRole(request.getTargetRole())
                .resumeText(request.getResumeText())
                .notes(request.getNotes())
                .status(CandidateStatus.ACTIVE)
                .stage(CandidateStage.APPLIED)
                .build();
        Candidate saved = candidateRepository.saveAndFlush(c);
        audit.log(principal, "CANDIDATE_CREATED", "Candidate", saved.getId(), saved.getFullName());
        return toResponse(saved, 0);
    }

    @Transactional
    public CandidateResponse update(UserPrincipal principal, UUID id, UpdateCandidateRequest request) {
        Candidate c = getEntity(id);

        boolean attemptingHire = c.getStatus() != CandidateStatus.HIRED
                && (request.getStatus() == CandidateStatus.HIRED || request.getStage() == CandidateStage.HIRED);
        int completed = completedRounds(id);
        if (attemptingHire && completed < minRoundsForHire) {
            throw new BusinessRuleException(
                    "Cannot mark as hired yet — %d of %d required interview rounds completed."
                            .formatted(completed, minRoundsForHire));
        }

        if (request.getFullName() != null) c.setFullName(request.getFullName().trim());
        if (request.getPhone() != null) c.setPhone(request.getPhone());
        if (request.getSkills() != null) c.setSkills(lower(request.getSkills()));
        if (request.getYearsExperience() != null) c.setYearsExperience(request.getYearsExperience());
        if (request.getStatus() != null) c.setStatus(request.getStatus());
        if (request.getStage() != null) c.setStage(request.getStage());
        if (request.getTargetRole() != null) c.setTargetRole(request.getTargetRole());
        if (request.getNotes() != null) c.setNotes(request.getNotes());

        // Keep status and stage aligned for terminal outcomes
        if (request.getStatus() == CandidateStatus.HIRED || request.getStage() == CandidateStage.HIRED) {
            c.setStatus(CandidateStatus.HIRED);
            c.setStage(CandidateStage.HIRED);
        } else if (request.getStatus() == CandidateStatus.REJECTED || request.getStage() == CandidateStage.REJECTED) {
            c.setStatus(CandidateStatus.REJECTED);
            c.setStage(CandidateStage.REJECTED);
        }

        Candidate saved = candidateRepository.saveAndFlush(c);
        audit.log(principal, "CANDIDATE_UPDATED", "Candidate", saved.getId(),
                "%s (status=%s, stage=%s)".formatted(saved.getFullName(), saved.getStatus(), saved.getStage()));
        return toResponse(saved, completed);
    }

    @Transactional
    public CandidateResponse moveStage(UserPrincipal principal, UUID id, CandidateStage stage) {
        UpdateCandidateRequest req = new UpdateCandidateRequest();
        req.setStage(stage);
        return update(principal, id, req);
    }

    /** Moves the funnel forward without ever moving it backwards. */
    @Transactional
    public void advanceStage(Candidate candidate, CandidateStage target) {
        if (candidate.getStage() == CandidateStage.HIRED || candidate.getStage() == CandidateStage.REJECTED) {
            return;
        }
        if (target.getOrder() > candidate.getStage().getOrder()) {
            candidate.setStage(target);
            candidateRepository.save(candidate);
        }
    }

    @Transactional(readOnly = true)
    public CandidateResponse get(UUID id) {
        Candidate c = getEntity(id);
        return toResponse(c, completedRounds(id));
    }

    @Transactional(readOnly = true)
    public List<CandidateResponse> listActive() {
        Map<UUID, Integer> counts = completedCountsByCandidate();
        return candidateRepository.findByStatus(CandidateStatus.ACTIVE).stream()
                .map(c -> toResponse(c, counts.getOrDefault(c.getId(), 0)))
                .toList();
    }

    @Transactional(readOnly = true)
    public List<CandidateResponse> listAll() {
        Map<UUID, Integer> counts = completedCountsByCandidate();
        return candidateRepository.findAll().stream()
                .map(c -> toResponse(c, counts.getOrDefault(c.getId(), 0)))
                .toList();
    }

    /** Paged variant — the list endpoints stay bounded as the pipeline grows. */
    @Transactional(readOnly = true)
    public Page<CandidateResponse> page(int page, int size) {
        Map<UUID, Integer> counts = completedCountsByCandidate();
        PageRequest pageRequest = PageRequest.of(
                Math.max(page, 0), Math.min(Math.max(size, 1), 200), Sort.by("createdAt").descending());
        return candidateRepository.findByStatus(CandidateStatus.ACTIVE, pageRequest)
                .map(c -> toResponse(c, counts.getOrDefault(c.getId(), 0)));
    }

    @Transactional(readOnly = true)
    public String resumeText(UUID id) {
        return getEntity(id).getResumeText();
    }

    public Candidate getEntity(UUID id) {
        return candidateRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Candidate not found: " + id));
    }

    /** Single grouped query to avoid N+1 round-trips across remote Postgres. */
    private Map<UUID, Integer> completedCountsByCandidate() {
        Map<UUID, Integer> map = new HashMap<>();
        for (Object[] row : feedbackRepository.countByCandidateGrouped()) {
            map.put((UUID) row[0], ((Number) row[1]).intValue());
        }
        return map;
    }

    /** A filed scorecard is treated as one completed interview round. */
    private int completedRounds(UUID candidateId) {
        return feedbackRepository.findByCandidateId(candidateId).size();
    }

    private CandidateResponse toResponse(Candidate c, int completed) {
        CandidateResponse r = mapper.toCandidateResponse(c);
        r.setCompletedRounds(completed);
        r.setMinRoundsForHire(minRoundsForHire);
        r.setRemainingRoundsForHire(Math.max(0, minRoundsForHire - completed));
        r.setEligibleForHire(c.getStatus() == CandidateStatus.HIRED || completed >= minRoundsForHire);
        return r;
    }

    private static HashSet<String> lower(java.util.Set<String> input) {
        return input.stream()
                .map(s -> s.trim().toLowerCase())
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toCollection(HashSet::new));
    }
}
