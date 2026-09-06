package com.xplore.service;

import com.xplore.domain.Candidate;
import com.xplore.domain.CandidateStage;
import com.xplore.domain.CandidateStatus;
import com.xplore.dto.CandidateDtos.*;
import com.xplore.exception.BusinessRuleException;
import com.xplore.exception.ResourceNotFoundException;
import com.xplore.repository.CandidateRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class CandidateService {

    private final CandidateRepository candidateRepository;
    private final Mapper mapper;

    @Transactional
    public CandidateResponse create(CreateCandidateRequest request) {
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
        return mapper.toCandidateResponse(candidateRepository.saveAndFlush(c));
    }

    @Transactional
    public CandidateResponse update(UUID id, UpdateCandidateRequest request) {
        Candidate c = getEntity(id);
        if (request.getFullName() != null) c.setFullName(request.getFullName().trim());
        if (request.getPhone() != null) c.setPhone(request.getPhone());
        if (request.getSkills() != null) c.setSkills(lower(request.getSkills()));
        if (request.getYearsExperience() != null) c.setYearsExperience(request.getYearsExperience());
        if (request.getStatus() != null) c.setStatus(request.getStatus());
        if (request.getStage() != null) c.setStage(request.getStage());
        if (request.getTargetRole() != null) c.setTargetRole(request.getTargetRole());
        if (request.getNotes() != null) c.setNotes(request.getNotes());
        return mapper.toCandidateResponse(candidateRepository.saveAndFlush(c));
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
        return mapper.toCandidateResponse(getEntity(id));
    }

    @Transactional(readOnly = true)
    public List<CandidateResponse> listActive() {
        return candidateRepository.findByStatus(CandidateStatus.ACTIVE).stream()
                .map(mapper::toCandidateResponse)
                .toList();
    }

    @Transactional(readOnly = true)
    public List<CandidateResponse> listAll() {
        return candidateRepository.findAll().stream()
                .map(mapper::toCandidateResponse)
                .toList();
    }

    /** Paged variant — the list endpoints stay bounded as the pipeline grows. */
    @Transactional(readOnly = true)
    public Page<CandidateResponse> page(int page, int size) {
        PageRequest pageRequest = PageRequest.of(
                Math.max(page, 0), Math.min(Math.max(size, 1), 200), Sort.by("createdAt").descending());
        return candidateRepository.findByStatus(CandidateStatus.ACTIVE, pageRequest)
                .map(mapper::toCandidateResponse);
    }

    @Transactional(readOnly = true)
    public String resumeText(UUID id) {
        return getEntity(id).getResumeText();
    }

    public Candidate getEntity(UUID id) {
        return candidateRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Candidate not found: " + id));
    }

    private static HashSet<String> lower(java.util.Set<String> input) {
        return input.stream()
                .map(s -> s.trim().toLowerCase())
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toCollection(HashSet::new));
    }
}
