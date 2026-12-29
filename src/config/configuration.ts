export default () => ({
  port: parseInt(process.env.PORT ?? '3000', 10),
  livekit: {
    url: process.env.LIVEKIT_URL ?? '',
    apiKey: process.env.LIVEKIT_API_KEY ?? '',
    apiSecret: process.env.LIVEKIT_API_SECRET ?? '',
    webhookSecret: process.env.LIVEKIT_WEBHOOK_SECRET ?? '',
    // SIP/telephony placeholders — wire to LiveKit SIP trunk when ready
    sip: {
      enabled: process.env.LIVEKIT_SIP_ENABLED === 'true',
      trunkId: process.env.LIVEKIT_SIP_TRUNK_ID ?? '',
      dispatchRuleId: process.env.LIVEKIT_SIP_DISPATCH_RULE_ID ?? '',
      // Maps an inbound SIP "called" DID (E.164) to the agentId that should
      // answer it. Set as JSON, e.g. {"+15551234567":"support","default":"assistant"}.
      phoneNumberMap: ((): Record<string, string> => {
        try {
          return JSON.parse(
            process.env.LIVEKIT_SIP_PHONE_NUMBER_MAP ?? '{}',
          ) as Record<string, string>;
        } catch {
          return {};
        }
      })(),
    },
  },
  providers: {
    stt: process.env.DEFAULT_STT_PROVIDER ?? 'deepgram',
    llm: process.env.DEFAULT_LLM_PROVIDER ?? 'openai',
    /**
     * Tried when the agent's LLM fails before its first token — essential
     * behind a rate-limited free model. Empty string disables it.
     */
    llmFallback: process.env.LLM_FALLBACK_PROVIDER ?? 'openai',
    tts: process.env.DEFAULT_TTS_PROVIDER ?? 'openai',
  },
  deepgram: {
    apiKey: process.env.DEEPGRAM_API_KEY ?? '',
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY ?? '',
  },
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID ?? '',
    authToken: process.env.TWILIO_AUTH_TOKEN ?? '',
    trunkSid: process.env.TWILIO_TRUNK_SID ?? '',
    /** Numbers are billed to the operator, so users can't buy any by default. */
    maxNumbersPerAccount: Number.parseInt(
      process.env.TWILIO_MAX_NUMBERS_PER_ACCOUNT ?? '0',
      10,
    ),
  },
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY ?? '',
  },
  elevenlabs: {
    apiKey: process.env.ELEVENLABS_API_KEY ?? '',
  },
  cartesia: {
    apiKey: process.env.CARTESIA_API_KEY ?? '',
  },
  pyai: {
    apiKey: process.env.PYAI_API_KEY ?? '',
  },
  rumik: {
    apiKey: process.env.RUMIK_API_KEY ?? '',
  },
  sarvam: {
    apiKey: process.env.SARVAM_API_KEY ?? '',
  },
  openrouter: {
    apiKey: process.env.OPENROUTER_API_KEY ?? '',
    /** Any OpenRouter model id; empty = the free Nemotron 3 Ultra. */
    model: process.env.OPENROUTER_MODEL ?? '',
    /** reasoning.effort sent with each request; 'default' sends none. */
    reasoningEffort: process.env.OPENROUTER_REASONING_EFFORT ?? 'none',
  },
  groq: {
    apiKey: process.env.GROQ_API_KEY ?? '',
  },
  orchestration: {
    maxToolLoops: Number.parseInt(process.env.ORCHESTRATION_MAX_TOOL_LOOPS ?? '3', 10),
    toolTimeoutMs: Number.parseInt(
      process.env.ORCHESTRATION_TOOL_TIMEOUT_MS ?? '12000',
      10,
    ),
    fallbackResponse:
      process.env.ORCHESTRATION_FALLBACK_RESPONSE ??
      "I'm sorry, I had trouble with that. Could you try again?",
  },
  webSearch: {
    provider: process.env.WEB_SEARCH_PROVIDER ?? 'tavily',
  },
  knowledge: {
    /** Most a turn waits for knowledge retrieval before answering without it. */
    retrievalBudgetMs: Number.parseInt(
      process.env.KNOWLEDGE_RETRIEVAL_BUDGET_MS ?? '600',
      10,
    ),
  },
  customTools: {
    /**
     * Optional comma-separated allowlist of hostnames custom HTTP tools may call.
     * When empty, a private/reserved-address denylist is enforced instead.
     */
    allowedHosts: process.env.CUSTOM_TOOL_ALLOWED_HOSTS ?? '',
  },
  tavily: {
    apiKey: process.env.TAVILY_API_KEY ?? '',
  },
  braveSearch: {
    apiKey: process.env.BRAVE_SEARCH_API_KEY ?? '',
  },
  auth: {
    jwtSecret: process.env.JWT_SECRET ?? '',
  },
  /** Password reset emails, through Resend. All three, or reset is off. */
  email: {
    resendApiKey: process.env.RESEND_API_KEY ?? '',
    from: process.env.EMAIL_FROM ?? '',
    appUrl: process.env.APP_URL ?? '',
  },
  encryption: {
    key: process.env.ENCRYPTION_KEY ?? '',
  },
  persistence: {
    /** `memory` (default) or `mongodb` */
    provider: process.env.PERSISTENCE_PROVIDER ?? 'memory',
    mongodb: {
      /** Full connection string — only env change needed to switch deployments */
      uri: process.env.MONGODB_URI ?? '',
      /** Optional; database name can also be set in MONGODB_URI */
      dbName: process.env.MONGODB_DB_NAME ?? 'livekit_voice_agent',
    },
  },
  /** Barge-in / interruption while the agent is speaking (Deepgram + clearQueue). */
  bargeIn: {
    enabled: process.env.BARGE_IN_ENABLED === 'true',
    minVoiceMs: Number.parseInt(process.env.BARGE_IN_MIN_VOICE_MS ?? '300', 10),
    startHoldoffMs: Number.parseInt(
      process.env.BARGE_IN_START_HOLDOFF_MS ?? '400',
      10,
    ),
    backoffMs: Number.parseInt(process.env.BARGE_IN_BACKOFF_MS ?? '700', 10),
  },
  /**
   * Pre-STT amplitude noise gate. Defaults on: repeated live testing showed
   * background noise reaching STT and hallucinating into real-looking
   * transcripts ("okay", "hi", full sentences from silence) is a basic
   * expectation gap, not an edge case. Set NOISE_GATE_ENABLED=false to
   * disable if it ever proves too aggressive against real quiet speech.
   */
  noiseGate: {
    enabled: process.env.NOISE_GATE_ENABLED !== 'false',
  },
  safety: {
    /**
     * Whether agents may use "Mature content (18+)" at all. Off by default:
     * nothing verifies a caller's age (KNOWN_ISSUES X7).
     */
    matureContentEnabled: process.env.MATURE_CONTENT_ENABLED === 'true',
  },
  /**
   * Hard limits on a single call. Without these a stuck or malicious call runs
   * forever, and every turn grows the LLM context — both bill the operator's
   * provider accounts indefinitely (BYOK is optional; see
   * assertProvidersConfigured). Retell defaults to 60 min, Vapi to 10 min.
   */
  call: {
    maxDurationMs: Number.parseInt(
      process.env.MAX_CALL_DURATION_MS ?? '3600000',
      10,
    ),
    /**
     * Turns kept in the LLM context, excluding the system prompt. A sliding
     * window: older turns fall out rather than growing cost without bound.
     */
    maxHistoryMessages: Number.parseInt(
      process.env.MAX_HISTORY_MESSAGES ?? '40',
      10,
    ),
  },
  concurrency: {
    /** Max simultaneous voice sessions a single owner (account) may run. */
    maxSessionsPerOwner: Number.parseInt(
      process.env.MAX_SESSIONS_PER_OWNER ?? '10',
      10,
    ),
  },
  /**
   * Calls that run any stage on the operator's keys (the account hasn't
   * connected its own) are free calls, metered per calendar month (UTC). An
   * account whose own keys cover every stage is not limited. Accounts mode
   * only — memory mode has no accounts. See src/call-logs/free-tier.ts.
   */
  freeTier: {
    minutesPerMonth: Number.parseInt(process.env.FREE_MINUTES_PER_MONTH ?? '30', 10),
    maxCallMinutes: Number.parseInt(process.env.FREE_MAX_CALL_MINUTES ?? '5', 10),
    maxConcurrentCalls: Number.parseInt(process.env.FREE_MAX_CONCURRENT_CALLS ?? '1', 10),
    /** Too expensive to fund: these always need the account's own key. */
    byokOnlyProviders: (process.env.BYOK_ONLY_PROVIDERS ?? 'elevenlabs,claude')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean),
  },
});
