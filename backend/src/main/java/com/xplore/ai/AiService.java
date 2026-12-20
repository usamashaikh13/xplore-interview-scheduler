package com.xplore.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.xplore.domain.*;
import com.xplore.dto.AiDtos.*;
import com.xplore.exception.BusinessRuleException;
import com.xplore.exception.ResourceNotFoundException;
import com.xplore.repository.CandidateRepository;
import com.xplore.repository.InterviewFeedbackRepository;
import com.xplore.repository.InterviewSlotRepository;
import com.xplore.service.SlotService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * The five AI capabilities. Every method tries the configured LLM first and
 * falls back to a deterministic implementation, so the product degrades
 * gracefully instead of failing when the model is unavailable.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class AiService {

    private final CandidateRepository candidateRepository;
    private final InterviewSlotRepository slotRepository;
    private final InterviewFeedbackRepository feedbackRepository;
    private final SkillGraph skillGraph;
    private final OpenAiProvider openAi;
    private final ObjectMapper objectMapper;

    private static final Pattern YEARS = Pattern.compile("(\\d{1,2})\\+?\\s*(?:years|yrs|year)");
    private static final Pattern EMAIL = Pattern.compile("[\\w.+-]+@[\\w-]+\\.[\\w.]+");
    private static final Pattern PHONE = Pattern.compile("(?:\\+?\\d{1,3}[\\s.-]?)?(?:\\(?\\d{3}\\)?[\\s.-]?)\\d{3}[\\s.-]?\\d{4}");
    private static final Pattern ROLE_LINE = Pattern.compile(
            "(?i)^(?:role|target\\s*role|title|position)?\\s*:?\\s*([A-Za-z][A-Za-z0-9\\s/&+-]{2,50}(?:Engineer|Developer|Architect|Manager|Lead|Designer|Analyst|Recruiter|Scientist|Specialist))$");

    public AiStatusResponse status() {
        AiStatusResponse r = new AiStatusResponse();
        r.setActiveProvider(openAi.configured() ? openAi.name() : "heuristic-local");
        r.setRemoteEnabled(openAi.configured());
        r.setCapabilities(List.of(
                "resume-parsing", "semantic-match-explain", "question-generation",
                "feedback-summarization", "scheduling-copilot"));
        r.setNote(openAi.configured()
                ? "Remote LLM active; heuristics remain as fallback."
                : "Running on built-in heuristics. Set AI_API_KEY to enable the LLM.");
        return r;
    }

    // ------------------------------------------------------------------
    // 1. Resume parsing
    // ------------------------------------------------------------------

    @Transactional
    public ParsedResumeResponse parseResume(ParseResumeRequest request) {
        String text = request.getResumeText();
        ParsedResumeResponse response = llmParseResume(text);
        if (response == null) {
            response = heuristicParseResume(text);
        }

        if (request.getCandidateId() != null) {
            Candidate candidate = candidateRepository.findById(request.getCandidateId())
                    .orElseThrow(() -> new ResourceNotFoundException("Candidate not found: " + request.getCandidateId()));
            if (response.getSkills() != null && !response.getSkills().isEmpty()) {
                candidate.setSkills(new HashSet<>(response.getSkills()));
            }
            if (response.getYearsExperience() != null) {
                candidate.setYearsExperience(response.getYearsExperience());
            }
            candidate.setResumeText(text);
            candidateRepository.save(candidate);
            response.setAppliedToCandidate(true);
        }
        return response;
    }

    private ParsedResumeResponse llmParseResume(String text) {
        String json = openAi.complete("""
                You extract structured data from resumes. Reply with ONLY minified JSON:
                {"fullName":string,"email":string,"skills":[string],"yearsExperience":number,
                 "seniority":string,"summary":string}
                Skills must be lowercase single technologies.
                """, text);
        if (json == null) {
            return null;
        }
        try {
            JsonNode node = objectMapper.readTree(stripFences(json));
            ParsedResumeResponse r = new ParsedResumeResponse();
            r.setFullName(node.path("fullName").asText(null));
            r.setEmail(node.path("email").asText(null));
            Set<String> skills = new LinkedHashSet<>();
            node.path("skills").forEach(s -> skills.add(SkillGraph.normalize(s.asText())));
            r.setSkills(skills);
            r.setYearsExperience(node.path("yearsExperience").isNumber()
                    ? node.path("yearsExperience").asInt() : null);
            r.setSeniority(node.path("seniority").asText(null));
            r.setSummary(node.path("summary").asText(null));
            r.setProvider(openAi.name());
            return r;
        } catch (Exception ex) {
            log.warn("Could not parse LLM resume JSON: {}", ex.getMessage());
            return null;
        }
    }

    private ParsedResumeResponse heuristicParseResume(String text) {
        String lower = text.toLowerCase(Locale.ROOT);

        Set<String> skills = skillGraph.vocabulary().stream()
                .filter(skill -> containsWord(lower, skill))
                .collect(Collectors.toCollection(LinkedHashSet::new));

        Integer years = null;
        Matcher m = YEARS.matcher(lower);
        while (m.find()) {
            int candidate = Integer.parseInt(m.group(1));
            if (candidate <= 50 && (years == null || candidate > years)) {
                years = candidate;
            }
        }

        String email = null;
        Matcher em = EMAIL.matcher(text);
        if (em.find()) {
            email = em.group();
        }

        String phone = null;
        Matcher pm = PHONE.matcher(text);
        if (pm.find()) {
            phone = pm.group().trim();
        }

        String targetRole = null;
        for (String line : text.lines().map(String::trim).filter(l -> !l.isEmpty()).toList()) {
            Matcher rm = ROLE_LINE.matcher(line);
            if (rm.matches()) {
                targetRole = rm.group(1).trim();
                break;
            }
        }

        String firstLine = text.lines()
                .map(String::trim)
                .filter(l -> !l.isEmpty())
                .findFirst()
                .orElse(null);

        ParsedResumeResponse r = new ParsedResumeResponse();
        r.setFullName(firstLine != null && firstLine.length() <= 60 ? firstLine : null);
        r.setEmail(email);
        r.setPhone(phone);
        r.setTargetRole(targetRole);
        r.setSkills(skills);
        r.setYearsExperience(years);
        r.setSeniority(seniorityFor(years));
        r.setSummary("Detected %d skill(s)%s from resume text."
                .formatted(skills.size(), years != null ? " and %dy experience".formatted(years) : ""));
        r.setProvider("heuristic-local");
        return r;
    }

    private static boolean containsWord(String haystack, String needle) {
        int idx = haystack.indexOf(needle);
        while (idx >= 0) {
            boolean leftOk = idx == 0 || !Character.isLetterOrDigit(haystack.charAt(idx - 1));
            int end = idx + needle.length();
            boolean rightOk = end >= haystack.length() || !Character.isLetterOrDigit(haystack.charAt(end));
            if (leftOk && rightOk) {
                return true;
            }
            idx = haystack.indexOf(needle, idx + 1);
        }
        return false;
    }

    private static String seniorityFor(Integer years) {
        if (years == null) {
            return "unknown";
        }
        if (years <= 2) {
            return "junior";
        }
        if (years <= 5) {
            return "mid";
        }
        if (years <= 9) {
            return "senior";
        }
        return "principal";
    }

    // ------------------------------------------------------------------
    // 2. Semantic match explanation
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public MatchExplanationResponse explainMatch(ExplainMatchRequest request) {
        Candidate candidate = candidateRepository.findById(request.getCandidateId())
                .orElseThrow(() -> new ResourceNotFoundException("Candidate not found"));
        InterviewSlot slot = slotRepository.findById(request.getSlotId())
                .orElseThrow(() -> new ResourceNotFoundException("Slot not found"));
        User interviewer = slot.getInterviewer();

        Set<String> candidateSkills = normalizeAll(candidate.getSkills());
        Set<String> interviewerSkills = normalizeAll(interviewer.getSkills());

        boolean hrPanelMatch = SlotService.isHrPanel(interviewer);
        Set<String> querySkills = hrPanelMatch ? interviewerSkills : candidateSkills;

        Set<String> exact = new LinkedHashSet<>(querySkills);
        exact.retainAll(interviewerSkills);

        List<String> adjacent = hrPanelMatch ? List.of() : skillGraph.adjacentMatches(candidateSkills, interviewerSkills);

        Set<String> uncovered = hrPanelMatch
                ? Set.of()
                : candidateSkills.stream()
                        .filter(s -> !exact.contains(s) && !adjacent.contains(s))
                        .collect(Collectors.toCollection(LinkedHashSet::new));

        double coverage = skillGraph.coverage(querySkills, interviewerSkills);
        int expGap = interviewer.getYearsExperience() - candidate.getYearsExperience();
        double expFactor = expGap >= 0 ? Math.min(1.0, 0.7 + expGap * 0.05) : 0.35;
        double confidence = Math.round(Math.min(1.0, coverage * 0.75 + expFactor * 0.25) * 100) / 100.0;

        MatchExplanationResponse r = new MatchExplanationResponse();
        r.setCandidateId(candidate.getId());
        r.setSlotId(slot.getId());
        r.setCandidateName(candidate.getFullName());
        r.setInterviewerName(interviewer.getFullName());
        r.setExactOverlap(exact);
        r.setAdjacentSkills(adjacent);
        r.setUncoveredSkills(uncovered);
        r.setSemanticCoverage(Math.round(coverage * 100) / 100.0);
        r.setConfidence(confidence);
        r.setVerdict(confidence >= 0.75 ? "STRONG_MATCH" : confidence >= 0.5 ? "VIABLE" : "WEAK_MATCH");

        String llm = openAi.complete(
                "You are an interview-panel advisor. Answer in 2 sentences, no preamble.",
                """
                Candidate %s (%dy) skills: %s
                Interviewer %s (%dy) skills: %s
                Exact overlap: %s. Adjacent: %s. Uncovered: %s.
                Explain whether this interviewer is a good fit and what to probe.
                """.formatted(candidate.getFullName(), candidate.getYearsExperience(), candidateSkills,
                        interviewer.getFullName(), interviewer.getYearsExperience(), interviewerSkills,
                        exact, adjacent, uncovered));

        if (llm != null) {
            r.setRationale(llm.trim());
            r.setProvider(openAi.name());
        } else {
            r.setRationale(heuristicRationale(interviewer, exact, adjacent, uncovered, expGap, r.getVerdict()));
            r.setProvider("heuristic-local");
        }
        return r;
    }

    private String heuristicRationale(User interviewer, Set<String> exact, List<String> adjacent,
                                      Set<String> uncovered, int expGap, String verdict) {
        StringBuilder sb = new StringBuilder();
        sb.append(verdict.equals("STRONG_MATCH")
                ? "Strong panel fit. "
                : verdict.equals("VIABLE") ? "Workable fit. " : "Weak fit — consider another interviewer. ");
        if (!exact.isEmpty()) {
            sb.append(interviewer.getFullName()).append(" directly covers ")
                    .append(String.join(", ", exact)).append(". ");
        }
        if (!adjacent.isEmpty()) {
            sb.append("Adjacent depth in ").append(String.join(", ", adjacent)).append(". ");
        }
        if (!uncovered.isEmpty()) {
            sb.append("No coverage for ").append(String.join(", ", uncovered))
                    .append(" — schedule a second round for those. ");
        }
        sb.append(expGap >= 0
                ? "Seniority is appropriate (+%dy).".formatted(expGap)
                : "Interviewer is %dy less experienced than the candidate.".formatted(-expGap));
        return sb.toString();
    }

    // ------------------------------------------------------------------
    // 3. Interview question generation
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public GeneratedQuestionsResponse generateQuestions(GenerateQuestionsRequest request) {
        Candidate candidate = candidateRepository.findById(request.getCandidateId())
                .orElseThrow(() -> new ResourceNotFoundException("Candidate not found"));
        String round = request.getRound() != null ? request.getRound() : InterviewRound.TECHNICAL.name();
        int count = request.getCount() == null ? 6 : Math.min(Math.max(request.getCount(), 1), 12);

        GeneratedQuestionsResponse r = new GeneratedQuestionsResponse();
        r.setCandidateId(candidate.getId());
        r.setCandidateName(candidate.getFullName());
        r.setRound(round);

        List<GeneratedQuestionsResponse.Question> questions = llmQuestions(candidate, round, count);
        if (questions == null) {
            questions = heuristicQuestions(candidate, round, count);
            r.setProvider("heuristic-local");
        } else {
            r.setProvider(openAi.name());
        }
        r.setQuestions(questions);
        return r;
    }

    private List<GeneratedQuestionsResponse.Question> llmQuestions(Candidate candidate, String round, int count) {
        String json = openAi.complete("""
                You design interview questions. Reply with ONLY minified JSON:
                {"questions":[{"skill":string,"difficulty":"easy|medium|hard","question":string,"lookingFor":string}]}
                """, """
                Candidate: %s, %d years experience, skills: %s, target role: %s.
                Round: %s. Produce exactly %d questions calibrated to their seniority.
                """.formatted(candidate.getFullName(), candidate.getYearsExperience(),
                        candidate.getSkills(), Optional.ofNullable(candidate.getTargetRole()).orElse("unspecified"),
                        round, count));
        if (json == null) {
            return null;
        }
        try {
            JsonNode node = objectMapper.readTree(stripFences(json)).path("questions");
            List<GeneratedQuestionsResponse.Question> out = new ArrayList<>();
            node.forEach(q -> {
                GeneratedQuestionsResponse.Question item = new GeneratedQuestionsResponse.Question();
                item.setSkill(q.path("skill").asText(""));
                item.setDifficulty(q.path("difficulty").asText("medium"));
                item.setQuestion(q.path("question").asText(""));
                item.setLookingFor(q.path("lookingFor").asText(""));
                if (!item.getQuestion().isBlank()) {
                    out.add(item);
                }
            });
            return out.isEmpty() ? null : out;
        } catch (Exception ex) {
            log.warn("Could not parse LLM question JSON: {}", ex.getMessage());
            return null;
        }
    }

    private static final Map<String, String[]> QUESTION_BANK = Map.of(
            "java", new String[]{
                    "Walk through how the JVM decides to promote an object to the old generation.",
                    "When would you choose a virtual thread over a platform thread, and what breaks?"},
            "spring", new String[]{
                    "How does Spring resolve a circular dependency, and why is constructor injection safer?",
                    "Explain how @Transactional propagation affects a method calling another service method."},
            "kafka", new String[]{
                    "A consumer group keeps rebalancing under load. How do you diagnose and fix it?",
                    "How would you guarantee exactly-once processing across a read-process-write cycle?"},
            "react", new String[]{
                    "When does a re-render actually cost you, and how do you prove it before optimising?",
                    "Explain a case where useEffect is the wrong tool and what you'd use instead."},
            "typescript", new String[]{
                    "How do you model a discriminated union so invalid states cannot compile?",
                    "Where do generics improve an API, and where do they just add noise?"},
            "python", new String[]{
                    "How does the GIL shape your choice between threads, processes and async?",
                    "Explain how you'd profile and speed up a slow pandas transformation."},
            "ml", new String[]{
                    "Your offline metrics improved but online conversion dropped. How do you investigate?",
                    "How do you detect and handle training/serving skew?"},
            "system design", new String[]{
                    "Design a booking system that must never double-book a resource.",
                    "How would you shard a write-heavy table and what breaks first?"},
            "data", new String[]{
                    "How do you design an idempotent nightly ETL job that can safely re-run?",
                    "Explain your approach to backfilling a year of data without disrupting live reads."},
            "nodejs", new String[]{
                    "Explain how the event loop starves under CPU-bound work and how you'd fix it.",
                    "How would you implement backpressure in a streaming HTTP endpoint?"}
    );

    private List<GeneratedQuestionsResponse.Question> heuristicQuestions(Candidate candidate, String round, int count) {
        String difficulty = candidate.getYearsExperience() <= 2 ? "easy"
                : candidate.getYearsExperience() <= 6 ? "medium" : "hard";

        List<GeneratedQuestionsResponse.Question> out = new ArrayList<>();
        List<String> skills = new ArrayList<>(normalizeAll(candidate.getSkills()));

        for (String skill : skills) {
            String[] bank = QUESTION_BANK.get(skill);
            if (bank == null) {
                continue;
            }
            for (String q : bank) {
                if (out.size() >= count) {
                    break;
                }
                GeneratedQuestionsResponse.Question item = new GeneratedQuestionsResponse.Question();
                item.setSkill(skill);
                item.setDifficulty(difficulty);
                item.setQuestion(q);
                item.setLookingFor("Depth of hands-on reasoning and awareness of trade-offs in " + skill + ".");
                out.add(item);
            }
        }

        // Round-appropriate closers keep the set useful even for unknown skills.
        String[] closers = switch (round) {
            case "SCREENING" -> new String[]{"Walk me through a project you owned end to end.",
                    "What part of your current stack would you replace, and why?"};
            case "SYSTEM_DESIGN" -> new String[]{"Design a scheduling service for 10k interviews a day.",
                    "How would you evolve that design when traffic grows 50x?"};
            case "HIRING_MANAGER" -> new String[]{"Describe a disagreement with a senior engineer and the outcome.",
                    "How do you decide what not to build?"};
            case "HR_ROUND" -> new String[]{"What kind of team environment gets your best work?",
                    "Where do you want your career in two years?"};
            default -> new String[]{"Describe the hardest bug you've debugged in production.",
                    "How do you decide when a design is good enough to ship?"};
        };
        for (String q : closers) {
            if (out.size() >= count) {
                break;
            }
            GeneratedQuestionsResponse.Question item = new GeneratedQuestionsResponse.Question();
            item.setSkill(round.toLowerCase(Locale.ROOT));
            item.setDifficulty(difficulty);
            item.setQuestion(q);
            item.setLookingFor("Structured thinking, ownership and clear communication.");
            out.add(item);
        }
        return out;
    }

    // ------------------------------------------------------------------
    // 4. Feedback summarization
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public CandidateSummaryResponse summarizeCandidate(SummarizeCandidateRequest request) {
        Candidate candidate = candidateRepository.findById(request.getCandidateId())
                .orElseThrow(() -> new ResourceNotFoundException("Candidate not found"));
        List<InterviewFeedback> feedback = feedbackRepository.findByCandidateId(candidate.getId());

        CandidateSummaryResponse r = new CandidateSummaryResponse();
        r.setCandidateId(candidate.getId());
        r.setCandidateName(candidate.getFullName());
        r.setRoundsCompleted(feedback.size());

        if (feedback.isEmpty()) {
            r.setAverageRating(0);
            r.setConsensusRecommendation("NO_DATA");
            r.setStrengths(List.of());
            r.setConcerns(List.of());
            r.setSkillAverages(Map.of());
            r.setNarrative("No scorecards submitted yet for " + candidate.getFullName() + ".");
            r.setSuggestedNextStep("Collect feedback from completed rounds before deciding.");
            r.setProvider("heuristic-local");
            return r;
        }

        double avg = feedback.stream().mapToInt(InterviewFeedback::getOverallRating).average().orElse(0);
        int weight = feedback.stream().mapToInt(f -> f.getRecommendation().getWeight()).sum();
        String consensus = weight >= 3 ? "STRONG_HIRE" : weight >= 1 ? "HIRE"
                : weight <= -3 ? "STRONG_NO_HIRE" : weight <= -1 ? "NO_HIRE" : "MIXED";

        Map<String, List<Integer>> perSkill = new LinkedHashMap<>();
        feedback.forEach(f -> f.getSkillRatings().forEach((skill, rating) ->
                perSkill.computeIfAbsent(SkillGraph.normalize(skill), k -> new ArrayList<>()).add(rating)));
        Map<String, Double> skillAverages = new LinkedHashMap<>();
        perSkill.forEach((skill, ratings) -> skillAverages.put(skill,
                Math.round(ratings.stream().mapToInt(Integer::intValue).average().orElse(0) * 10) / 10.0));

        List<String> strengths = feedback.stream()
                .map(InterviewFeedback::getStrengths)
                .filter(s -> s != null && !s.isBlank())
                .toList();
        List<String> concerns = feedback.stream()
                .map(InterviewFeedback::getConcerns)
                .filter(s -> s != null && !s.isBlank())
                .toList();

        r.setAverageRating(Math.round(avg * 10) / 10.0);
        r.setConsensusRecommendation(consensus);
        r.setStrengths(strengths);
        r.setConcerns(concerns);
        r.setSkillAverages(skillAverages);

        String llm = openAi.complete(
                "You summarise interview loops for a hiring committee. 3 sentences max, decisive, no preamble.",
                """
                Candidate: %s (%dy, skills %s), stage %s.
                Rounds: %d, average rating %.1f/5, consensus %s.
                Strengths: %s
                Concerns: %s
                Per-skill averages: %s
                """.formatted(candidate.getFullName(), candidate.getYearsExperience(), candidate.getSkills(),
                        candidate.getStage(), feedback.size(), avg, consensus, strengths, concerns, skillAverages));

        if (llm != null) {
            r.setNarrative(llm.trim());
            r.setProvider(openAi.name());
        } else {
            String concernText = concerns.isEmpty()
                    ? "none recorded"
                    : String.join("; ", concerns).replaceAll("\\.+$", "");
            r.setNarrative("""
                    %s completed %d round(s) with an average of %.1f/5 and a %s consensus. \
                    Strongest signals: %s. Open concerns: %s."""
                    .formatted(candidate.getFullName(), feedback.size(), avg, consensus,
                            skillAverages.isEmpty() ? "not rated per skill" : topSkills(skillAverages),
                            concernText));
            r.setProvider("heuristic-local");
        }

        r.setSuggestedNextStep(switch (consensus) {
            case "STRONG_HIRE" -> "Move to offer.";
            case "HIRE" -> "Advance to the next round or offer review.";
            case "MIXED" -> "Add a tie-breaker round focused on the weakest skill.";
            default -> "Reject and close the loop with feedback.";
        });
        return r;
    }

    private static String topSkills(Map<String, Double> averages) {
        return averages.entrySet().stream()
                .sorted(Map.Entry.<String, Double>comparingByValue().reversed())
                .limit(3)
                .map(e -> e.getKey() + " " + e.getValue() + "/5")
                .collect(Collectors.joining(", "));
    }

    // ------------------------------------------------------------------
    // 5. Scheduling copilot — natural language to a structured request
    // ------------------------------------------------------------------

    public record CopilotIntent(UUID candidateId, String candidateName, Set<String> skills,
                                InterviewRound round, Instant windowStart, Instant windowEnd, String interpreted) {}

    @Transactional(readOnly = true)
    public CopilotIntent interpret(String prompt) {
        String lower = prompt.toLowerCase(Locale.ROOT);

        Candidate matched = candidateRepository.findAll().stream()
                .filter(c -> nameMentioned(lower, c.getFullName()))
                .findFirst()
                .orElse(null);

        Set<String> skills = skillGraph.vocabulary().stream()
                .filter(skill -> containsWord(lower, skill))
                .collect(Collectors.toCollection(LinkedHashSet::new));

        InterviewRound round = InterviewRound.TECHNICAL;
        if (lower.contains("screening") || lower.contains("screen")) {
            round = InterviewRound.SCREENING;
        } else if (lower.contains("hr round") || containsWord(lower, "hr")
                || containsWord(lower, "recruiting") || containsWord(lower, "culture")
                || containsWord(lower, "people") || containsWord(lower, "compensation")) {
            round = InterviewRound.HR_ROUND;
        } else if (lower.contains("system design") || lower.contains("architecture")) {
            round = InterviewRound.SYSTEM_DESIGN;
        } else if (lower.contains("hiring manager")) {
            round = InterviewRound.HIRING_MANAGER;
        }

        Instant now = Instant.now();
        Instant start = now;
        Instant end = now.plus(14, ChronoUnit.DAYS);

        if (lower.contains("tomorrow")) {
            start = now.plus(1, ChronoUnit.DAYS).truncatedTo(ChronoUnit.DAYS);
            end = start.plus(1, ChronoUnit.DAYS);
        } else if (lower.contains("next week")) {
            start = now.plus(7, ChronoUnit.DAYS).truncatedTo(ChronoUnit.DAYS);
            end = start.plus(7, ChronoUnit.DAYS);
        } else if (lower.contains("this week")) {
            end = now.plus(7, ChronoUnit.DAYS);
        } else {
            Matcher m = Pattern.compile("(?:in|within)\\s+(\\d{1,2})\\s*(day|days|week|weeks)").matcher(lower);
            if (m.find()) {
                long amount = Long.parseLong(m.group(1));
                end = m.group(2).startsWith("week")
                        ? now.plus(Duration.ofDays(amount * 7))
                        : now.plus(Duration.ofDays(amount));
            }
        }

        String interpreted = "Find %s (%s) slots%s between %s and %s".formatted(
                skills.isEmpty() ? "available" : String.join("/", skills),
                round.name(),
                matched != null ? " for " + matched.getFullName() : "",
                start, end);

        return new CopilotIntent(
                matched != null ? matched.getId() : null,
                matched != null ? matched.getFullName() : null,
                skills, round, start, end, interpreted);
    }

    private static boolean nameMentioned(String lowerPrompt, String fullName) {
        if (fullName == null || fullName.isBlank()) {
            return false;
        }
        String lowerName = fullName.toLowerCase(Locale.ROOT);
        if (lowerPrompt.contains(lowerName)) {
            return true;
        }
        String first = lowerName.split("\\s+")[0];
        return first.length() >= 3 && containsWord(lowerPrompt, first);
    }

    public String providerName() {
        return openAi.configured() ? openAi.name() : "heuristic-local";
    }

    /** Composes a short confirmation line for the copilot response. */
    public String copilotNarrative(CopilotIntent intent, int slotCount, boolean booked) {
        String llm = openAi.complete(
                "You are a scheduling assistant. One short sentence, no preamble.",
                "Intent: %s. Slots found: %d. Booked: %s.".formatted(intent.interpreted(), slotCount, booked));
        if (llm != null) {
            return llm.trim();
        }
        if (intent.candidateId() == null) {
            return "I could not identify a candidate in that request — name one and I'll match slots.";
        }
        if (slotCount == 0) {
            return "No slots matched %s in that window. Widen the dates or relax the skill filter."
                    .formatted(intent.candidateName());
        }
        return booked
                ? "Booked the top-ranked slot for %s.".formatted(intent.candidateName())
                : "Found %d candidate-compatible slot(s) for %s; pick one to confirm."
                        .formatted(slotCount, intent.candidateName());
    }

    private static Set<String> normalizeAll(Collection<String> values) {
        if (values == null) {
            return new LinkedHashSet<>();
        }
        return values.stream().map(SkillGraph::normalize)
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toCollection(LinkedHashSet::new));
    }

    private static String stripFences(String raw) {
        String trimmed = raw.trim();
        if (trimmed.startsWith("```")) {
            int first = trimmed.indexOf('\n');
            int last = trimmed.lastIndexOf("```");
            if (first > 0 && last > first) {
                return trimmed.substring(first + 1, last).trim();
            }
        }
        return trimmed;
    }

    /** Guard used by controllers before doing expensive work. */
    public void requireNonBlank(String value, String field) {
        if (value == null || value.isBlank()) {
            throw new BusinessRuleException(field + " is required");
        }
    }
}
