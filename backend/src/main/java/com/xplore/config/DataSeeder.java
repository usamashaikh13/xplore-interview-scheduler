package com.xplore.config;

import com.xplore.domain.InterviewSlot;
import com.xplore.domain.Role;
import com.xplore.domain.SlotStatus;
import com.xplore.domain.User;
import com.xplore.repository.InterviewSlotRepository;
import com.xplore.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.Set;

@Configuration
@RequiredArgsConstructor
@Slf4j
public class DataSeeder {

    private final UserRepository userRepository;
    private final InterviewSlotRepository slotRepository;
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
            User dana = seedIfMissing("dana@xplore.com", "Dana Kapoor", Role.INTERVIEWER,
                    Set.of("hr", "recruiting", "people", "culture", "compensation"), 9, "People Ops");
            seedHrSlotsIfEmpty(dana);
            log.info("Seed users ready — hr@xplore.com / alice@xplore.com / bob@xplore.com / carol@xplore.com / dana@xplore.com (password: Password123!)");
        };
    }

    private User seedIfMissing(String email, String name, Role role, Set<String> skills, int exp, String dept) {
        return userRepository.findByEmailIgnoreCase(email).orElseGet(() ->
                userRepository.save(User.builder()
                        .email(email)
                        .passwordHash(passwordEncoder.encode("Password123!"))
                        .fullName(name)
                        .role(role)
                        .skills(skills)
                        .yearsExperience(exp)
                        .department(dept)
                        .active(true)
                        .build()));
    }

    /** HR-round matching needs a People Ops interviewer with open slots. */
    private void seedHrSlotsIfEmpty(User dana) {
        if (slotRepository.countByInterviewerId(dana.getId()) > 0) {
            return;
        }
        ZoneId zone = ZoneId.systemDefault();
        for (int day = 1; day <= 5; day++) {
            var start = LocalDate.now().plusDays(day).atTime(LocalTime.of(10, 0)).atZone(zone).toInstant();
            slotRepository.save(InterviewSlot.builder()
                    .interviewer(dana)
                    .startTime(start)
                    .endTime(start.plus(Duration.ofHours(1)))
                    .status(SlotStatus.AVAILABLE)
                    .build());
        }
        log.info("Seeded 5 HR-panel slots for {}", dana.getEmail());
    }
}
