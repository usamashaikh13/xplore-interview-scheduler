package com.xplore.repository;

import com.xplore.domain.Role;
import com.xplore.domain.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface UserRepository extends JpaRepository<User, UUID> {
    Optional<User> findByEmailIgnoreCase(String email);
    boolean existsByEmailIgnoreCase(String email);
    List<User> findByRoleAndActiveTrue(Role role);

    @Query("""
            SELECT DISTINCT u FROM User u JOIN u.skills s
            WHERE u.role = com.xplore.domain.Role.INTERVIEWER
              AND u.active = true
              AND LOWER(s) IN :skills
              AND u.yearsExperience >= :minExperience
            """)
    List<User> findMatchingInterviewers(@Param("skills") List<String> skills,
                                        @Param("minExperience") Integer minExperience);
}
