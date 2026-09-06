package com.xplore.ai;

import org.springframework.stereotype.Component;

import java.util.*;

/**
 * Lightweight skill ontology used for semantic matching without a vector DB.
 * Exact matches score 1.0, siblings in the same cluster score 0.6, and
 * unrelated skills score 0. In production this sits behind the same interface
 * as an embedding index, so it can be swapped without touching callers.
 */
@Component
public class SkillGraph {

    private static final List<Set<String>> CLUSTERS = List.of(
            Set.of("java", "jvm", "spring", "spring boot", "kotlin", "hibernate", "jpa", "maven", "gradle"),
            Set.of("kafka", "streaming", "event-driven", "pulsar", "rabbitmq", "kinesis", "messaging", "kstreams"),
            Set.of("react", "frontend", "typescript", "javascript", "nextjs", "redux", "css", "html", "vite"),
            Set.of("nodejs", "express", "nestjs", "javascript", "typescript", "bff"),
            Set.of("python", "django", "flask", "fastapi", "pandas", "numpy"),
            Set.of("ml", "machine learning", "deep learning", "nlp", "pytorch", "tensorflow", "llm", "genai"),
            Set.of("data", "sql", "etl", "spark", "airflow", "warehouse", "dbt", "analytics"),
            Set.of("system design", "architecture", "microservices", "scalability", "distributed systems", "ddd"),
            Set.of("devops", "kubernetes", "docker", "terraform", "aws", "gcp", "azure", "ci/cd", "sre"),
            Set.of("postgres", "postgresql", "mysql", "database", "redis", "mongodb", "cassandra"),
            Set.of("hr", "recruiting", "recruiter", "people", "culture", "compensation",
                    "behavioral", "talent", "hrbp")
    );

    private static final double EXACT = 1.0;
    private static final double RELATED = 0.6;

    private final Map<String, Set<Integer>> index = new HashMap<>();

    public SkillGraph() {
        for (int i = 0; i < CLUSTERS.size(); i++) {
            for (String skill : CLUSTERS.get(i)) {
                index.computeIfAbsent(normalize(skill), k -> new HashSet<>()).add(i);
            }
        }
    }

    public static String normalize(String skill) {
        return skill == null ? "" : skill.trim().toLowerCase(Locale.ROOT);
    }

    /** 1.0 identical, 0.6 same cluster, 0 otherwise. */
    public double similarity(String a, String b) {
        String x = normalize(a);
        String y = normalize(b);
        if (x.isEmpty() || y.isEmpty()) {
            return 0;
        }
        if (x.equals(y)) {
            return EXACT;
        }
        Set<Integer> ca = index.getOrDefault(x, Set.of());
        Set<Integer> cb = index.getOrDefault(y, Set.of());
        for (Integer cluster : ca) {
            if (cb.contains(cluster)) {
                return RELATED;
            }
        }
        return 0;
    }

    /**
     * Best-match coverage of the candidate's skills by the interviewer, in 0..1.
     * Reported to HR as "semantic coverage" alongside the exact overlap count.
     */
    public double coverage(Collection<String> candidateSkills, Collection<String> interviewerSkills) {
        if (candidateSkills == null || candidateSkills.isEmpty()) {
            return 0;
        }
        double total = 0;
        for (String cs : candidateSkills) {
            double best = 0;
            for (String is : interviewerSkills) {
                best = Math.max(best, similarity(cs, is));
                if (best >= EXACT) {
                    break;
                }
            }
            total += best;
        }
        return total / candidateSkills.size();
    }

    /** Skills the interviewer covers only loosely — useful as coaching hints. */
    public List<String> adjacentMatches(Collection<String> candidateSkills, Collection<String> interviewerSkills) {
        List<String> adjacent = new ArrayList<>();
        for (String cs : candidateSkills) {
            double best = 0;
            for (String is : interviewerSkills) {
                best = Math.max(best, similarity(cs, is));
            }
            if (best > 0 && best < EXACT) {
                adjacent.add(normalize(cs));
            }
        }
        return adjacent;
    }

    /** Known vocabulary, used by resume parsing to pick skills out of free text. */
    public Set<String> vocabulary() {
        return index.keySet();
    }
}
