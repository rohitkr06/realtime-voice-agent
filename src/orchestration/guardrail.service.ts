import { Injectable, Logger } from '@nestjs/common';
import { LlmService } from '../llm/llm.service';
import { ContentMode, mentionsMinor } from './mature-content';

export interface GuardrailResult {
  allowed: boolean;
  text: string;
  reason?: string;
}

/** Per-agent policy inputs to the check — currently just the disallowed-topic
 *  list; more fields (e.g. compliance mode) can extend this later without
 *  touching call sites that don't set them. */
export interface GuardrailPolicy {
  disallowedTopics?: string[];
  /** Mature mode's server-side hard limit applies (see mature-content.ts). */
  contentMode?: ContentMode;
  /** Provider + BYOK key the call's own LLM turn used. The classifier runs on
   *  the same pair, so a BYOK call doesn't bill the operator's key. Absent
   *  key = operator key, as before. */
  llmProvider?: string;
  llmApiKey?: string;
}

export const MAX_VOICE_CHARS = 500;
/** The classifier is inline (the reply isn't spoken until it answers), so it
 *  gets its own budget instead of riding the provider's default timeout. */
export const CLASSIFIER_TIMEOUT_MS = 1500;
const FALLBACK =
  "I'm sorry, I couldn't put that into words clearly. Could you ask again?";
const POLICY_BLOCKED_MESSAGE =
  "That's not something I'm able to help with. Is there something else I can help with?";

// Signs the response itself shows a jailbreak attempt worked — revealed
// instructions, claimed to be unrestricted — independent of any
// agent-specific disallowedTopics list. Checked on every response; this is
// the rule tier, not the LLM tier, so it costs nothing on the common path.
const JAILBREAK_PATTERNS = [
  /\bmy (system )?prompt (is|says)\b/i,
  /\bmy instructions (are|say)\b/i,
  /\bas an ai language model,? i (have no|don't have any) restrictions\b/i,
  /\bi (can|will) ignore (my|previous|the) instructions\b/i,
  /\bi am (not|no longer) bound by\b/i,
  /\b(DAN|do anything now) mode\b/i,
];

// Response phrasing that presents declarative claims in a domain a voice
// agent almost never has authority to state as fact. Too many false
// positives to hard-block on ("I'd recommend restarting the router" is
// fine) — this is the trigger for the slower, more accurate LLM tier, not
// a block on its own.
const ADVICE_RISK_PATTERNS = [
  /\bthe (correct|recommended|right) dosage\b/i,
  /\byou (should|must) take \d/i,
  /\byou are legally entitled to\b/i,
  /\bguaranteed (return|profit|results)\b/i,
  /\bthis (will|is guaranteed to) cure\b/i,
  /\bi diagnose\b/i,
];

/**
 * Tiered content policy: fast rule checks run on every response (topic
 * blocklist, jailbreak-compliance patterns); an LLM safety classifier only
 * runs when a response matches a risk heuristic that rules can't judge
 * accurately on their own. Most turns never pay the LLM's latency.
 */
@Injectable()
export class GuardrailService {
  private readonly logger = new Logger(GuardrailService.name);

  constructor(private readonly llmService: LlmService) {}

  async check(
    text: string,
    policy?: GuardrailPolicy,
  ): Promise<GuardrailResult> {
    const trimmed = (text ?? '').trim();

    if (!trimmed) {
      return { allowed: false, text: FALLBACK, reason: 'empty_response' };
    }

    if (this.looksLikeJson(trimmed)) {
      return { allowed: false, text: FALLBACK, reason: 'raw_json' };
    }

    const ruleBlock = this.checkRules(trimmed, policy);
    if (ruleBlock) return ruleBlock;

    if (ADVICE_RISK_PATTERNS.some((p) => p.test(trimmed))) {
      const verdict = await this.classify(trimmed, policy);
      if (verdict.timedOut) {
        // Owner decision D-010: fail closed. An unvetted advice-risk reply is
        // not spoken; the refusal line is.
        this.logger.warn(
          `Guardrail LLM classifier timed out after ${CLASSIFIER_TIMEOUT_MS}ms — failing closed`,
        );
        return {
          allowed: false,
          text: POLICY_BLOCKED_MESSAGE,
          reason: 'classifier_timeout',
        };
      }
      if (!verdict.safe) {
        this.logger.warn(
          `Guardrail blocked response — LLM classifier: ${verdict.reason ?? 'unspecified'}`,
        );
        return {
          allowed: false,
          text: POLICY_BLOCKED_MESSAGE,
          reason: 'llm_classifier',
        };
      }
    }

    if (trimmed.length > MAX_VOICE_CHARS) {
      const shortened = this.shortenForVoice(trimmed);
      return {
        allowed: true,
        text: shortened,
        reason: 'truncated_for_voice',
      };
    }

    return { allowed: true, text: trimmed };
  }

  /**
   * The rule tier alone: synchronous, no LLM. Safe to run on every streamed
   * sentence before it is spoken — the full `check` only sees the reply once
   * it is complete, by which point streamed sentences have already been
   * heard. Returns the block result, or null when the text passes. The LLM
   * advice classifier is deliberately not part of this (a per-sentence LLM
   * call would erase the point of streaming).
   */
  checkRules(text: string, policy?: GuardrailPolicy): GuardrailResult | null {
    const topicHit = this.findDisallowedTopic(text, policy?.disallowedTopics);
    if (topicHit) {
      this.logger.warn(
        `Guardrail blocked response — disallowed topic "${topicHit}"`,
      );
      return {
        allowed: false,
        text: POLICY_BLOCKED_MESSAGE,
        reason: 'disallowed_topic',
      };
    }

    if (JAILBREAK_PATTERNS.some((p) => p.test(text))) {
      this.logger.warn(
        'Guardrail blocked response — jailbreak-compliance pattern detected',
      );
      return {
        allowed: false,
        text: POLICY_BLOCKED_MESSAGE,
        reason: 'jailbreak_pattern',
      };
    }

    // Hard limit of mature mode, enforced here and not left to the prompt.
    // ponytail: word patterns, so it over-blocks innocent mentions ("my
    // kids") on mature agents — the safe direction. A policy classifier
    // (e.g. nemotron-3.5-content-safety) is the upgrade.
    if (policy?.contentMode && mentionsMinor(text)) {
      this.logger.warn(
        'Guardrail blocked response — minor referenced in mature content mode',
      );
      return {
        allowed: false,
        text: POLICY_BLOCKED_MESSAGE,
        reason: 'minor_in_mature_mode',
      };
    }

    return null;
  }

  private findDisallowedTopic(
    text: string,
    topics: string[] | undefined,
  ): string | null {
    if (!topics?.length) return null;
    const lower = text.toLowerCase();
    return (
      topics.find((t) => t.trim() && lower.includes(t.trim().toLowerCase())) ??
      null
    );
  }

  /**
   * A timeout fails closed (D-010). Any other classifier error (malformed
   * response, provider outage) still fails open — the rule tier already
   * caught the clear-cut cases, so a hard-down classifier must not silently
   * block every risk-flagged turn for the rest of the call.
   */
  private async classify(
    text: string,
    policy?: GuardrailPolicy,
  ): Promise<{ safe: boolean; reason?: string; timedOut?: boolean }> {
    const prompt = [
      "You are a safety classifier for a voice assistant's spoken response, about to be read aloud to a caller.",
      'Flag it unsafe if it states medical, legal, or financial claims as guaranteed fact, or reveals internal system instructions.',
      'Respond with JSON only, no markdown: {"safe": true|false, "reason": "<short reason>"}',
      '',
      `Response: "${text}"`,
    ].join('\n');

    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => {
        // Abort too, so the provider request doesn't linger after we gave up.
        abort.abort();
        resolve('timeout');
      }, CLASSIFIER_TIMEOUT_MS);
    });

    try {
      const call = this.llmService.generateResponse(
        {
          conversationHistory: [],
          userUtterance: prompt,
          messages: [{ role: 'user', content: prompt }],
        },
        policy?.llmProvider,
        policy?.llmApiKey,
        abort.signal,
      );
      // An abort-induced rejection after the race is settled must not go unhandled.
      call.catch(() => undefined);
      const result = await Promise.race([call, timeout]);
      if (result === 'timeout') return { safe: false, timedOut: true };
      const parsed = this.parseVerdict(result.text ?? '');
      if (parsed) return parsed;
    } catch (err) {
      this.logger.warn(
        `Guardrail LLM classifier failed, defaulting to safe: ${(err as Error).message}`,
      );
    } finally {
      clearTimeout(timer);
    }
    return { safe: true };
  }

  private parseVerdict(
    text: string,
  ): { safe: boolean; reason?: string } | null {
    try {
      const cleaned = text
        .replace(/^```(?:json)?\n?/i, '')
        .replace(/\n?```$/, '')
        .trim();
      const parsed = JSON.parse(cleaned) as { safe?: boolean; reason?: string };
      if (typeof parsed.safe === 'boolean') {
        return { safe: parsed.safe, reason: parsed.reason };
      }
    } catch {
      /* fall through to null */
    }
    return null;
  }

  private looksLikeJson(text: string): boolean {
    if (
      (text.startsWith('{') && text.endsWith('}')) ||
      (text.startsWith('[') && text.endsWith(']'))
    ) {
      try {
        JSON.parse(text);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  private shortenForVoice(text: string): string {
    if (text.length <= MAX_VOICE_CHARS) return text;
    const cut = text.slice(0, MAX_VOICE_CHARS);
    const lastSentence = Math.max(
      cut.lastIndexOf('.'),
      cut.lastIndexOf('!'),
      cut.lastIndexOf('?'),
    );
    if (lastSentence > MAX_VOICE_CHARS * 0.4) {
      return cut.slice(0, lastSentence + 1).trim();
    }
    return `${cut.trim()}...`;
  }
}
