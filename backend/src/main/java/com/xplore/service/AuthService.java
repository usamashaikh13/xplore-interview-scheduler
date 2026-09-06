package com.xplore.service;

import com.xplore.domain.Role;
import com.xplore.domain.User;
import com.xplore.dto.AuthDtos.*;
import com.xplore.exception.BusinessRuleException;
import com.xplore.repository.UserRepository;
import com.xplore.security.JwtService;
import com.xplore.security.UserPrincipal;
import lombok.RequiredArgsConstructor;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.List;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class AuthService {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final AuthenticationManager authenticationManager;
    private final Mapper mapper;

    @Transactional
    public AuthResponse register(RegisterRequest request) {
        if (request.getRole() == Role.ADMIN) {
            throw new BusinessRuleException("Cannot self-register as ADMIN");
        }
        if (userRepository.existsByEmailIgnoreCase(request.getEmail())) {
            throw new BusinessRuleException("Email already registered");
        }
        User user = User.builder()
                .email(request.getEmail().trim().toLowerCase())
                .passwordHash(passwordEncoder.encode(request.getPassword()))
                .fullName(request.getFullName().trim())
                .role(request.getRole())
                .skills(request.getSkills() != null
                        ? request.getSkills().stream().map(String::toLowerCase).collect(Collectors.toCollection(HashSet::new))
                        : new HashSet<>())
                .yearsExperience(request.getYearsExperience() != null ? request.getYearsExperience() : 0)
                .department(request.getDepartment())
                .active(true)
                .build();
        user = userRepository.save(user);
        UserPrincipal principal = new UserPrincipal(user);
        return new AuthResponse(jwtService.generateToken(principal), mapper.toUserResponse(user));
    }

    public AuthResponse login(LoginRequest request) {
        authenticationManager.authenticate(
                new UsernamePasswordAuthenticationToken(request.getEmail().trim().toLowerCase(), request.getPassword()));
        User user = userRepository.findByEmailIgnoreCase(request.getEmail())
                .orElseThrow(() -> new BusinessRuleException("User not found"));
        UserPrincipal principal = new UserPrincipal(user);
        return new AuthResponse(jwtService.generateToken(principal), mapper.toUserResponse(user));
    }

    @Transactional(readOnly = true)
    public UserResponse me(java.util.UUID userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new BusinessRuleException("User not found"));
        return mapper.toUserResponse(user);
    }

    @Transactional(readOnly = true)
    public List<UserResponse> listInterviewers() {
        return userRepository.findByRoleAndActiveTrue(Role.INTERVIEWER).stream()
                .map(mapper::toUserResponse)
                .toList();
    }
}
