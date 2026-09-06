package com.xplore.config;

import com.xplore.domain.Role;
import com.xplore.domain.User;
import com.xplore.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.Set;

@Configuration
@RequiredArgsConstructor
@Slf4j
public class DataSeeder {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;

    @Bean
    CommandLineRunner seedUsers() {
        return args -> {
            seedIfMissing("hr@xplore.com", "HR User", Role.HR, Set.of(), 0, "People Ops");
            seedIfMissing("alice@xplore.com", "Alice Chen", Role.INTERVIEWER,
                    Set.of("java", "spring", "kafka", "system design"), 8, "Engineering");
            seedIfMissing("bob@xplore.com", "Bob Patel", Role.INTERVIEWER,
                    Set.of("react", "typescript", "nodejs", "frontend"), 6, "Engineering");
            seedIfMissing("carol@xplore.com", "Carol Diaz", Role.INTERVIEWER,
                    Set.of("java", "python", "ml", "data"), 10, "Data");
            log.info("Seed users ready — hr@xplore.com / alice@xplore.com / bob@xplore.com / carol@xplore.com (password: Password123!)");
        };
    }

    private void seedIfMissing(String email, String name, Role role, Set<String> skills, int exp, String dept) {
        if (userRepository.existsByEmailIgnoreCase(email)) {
            return;
        }
        userRepository.save(User.builder()
                .email(email)
                .passwordHash(passwordEncoder.encode("Password123!"))
                .fullName(name)
                .role(role)
                .skills(skills)
                .yearsExperience(exp)
                .department(dept)
                .active(true)
                .build());
    }
}
