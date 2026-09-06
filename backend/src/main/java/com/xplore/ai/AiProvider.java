package com.xplore.ai;

/**
 * Text-completion abstraction. Swapping OpenAI for Bedrock, Vertex or a
 * self-hosted model is a matter of adding one implementation.
 */
public interface AiProvider {

    /** Returns raw model text, or null when the provider cannot answer. */
    String complete(String systemPrompt, String userPrompt);

    String name();

    boolean remote();
}
