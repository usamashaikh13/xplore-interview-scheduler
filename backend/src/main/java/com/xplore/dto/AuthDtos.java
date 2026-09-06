package com.xplore.dto;

import com.xplore.domain.Role;
import jakarta.validation.constraints.*;
import lombok.Data;

import java.util.Set;

public final class AuthDtos {
    private AuthDtos() {}

    @Data
    public static class RegisterRequest {
        @Email @NotBlank
        private String email;
        @NotBlank @Size(min = 8, max = 72)
        private String password;
        @NotBlank @Size(max = 120)
        private String fullName;
        @NotNull
        private Role role;
        private Set<@NotBlank String> skills;
        @Min(0) @Max(50)
        private Integer yearsExperience = 0;
        private String department;
    }

    @Data
    public static class LoginRequest {
        @Email @NotBlank
        private String email;
        @NotBlank
        private String password;
    }

    @Data
    public static class AuthResponse {
        private String accessToken;
        private String tokenType = "Bearer";
        private UserResponse user;

        public AuthResponse(String accessToken, UserResponse user) {
            this.accessToken = accessToken;
            this.user = user;
        }
    }

    @Data
    public static class UserResponse {
        private java.util.UUID id;
        private String email;
        private String fullName;
        private Role role;
        private Set<String> skills;
        private Integer yearsExperience;
        private String department;
    }
}
