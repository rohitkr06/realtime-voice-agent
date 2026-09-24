import { BadRequestException } from '@nestjs/common';

/**
 * Retell/Vapi-style `{{name}}` variables for an agent's system prompt and
 * greeting. One map per call, resolved once at session start:
 *
 *   built-ins  <  agent defaults  <  per-call values (agentConfig.dynamicVariables)
 *
 * Custom HTTP tools already interpolate the same `{{name}}` syntax from the
 * same map (custom-tool.util.ts), so a variable means the same thing in every
 * place it can appear.
 */

export const BUILT_IN_VARIABLE_NAMES = ['current_datetime', 'call_id', 'agent_name'] as const;
export const MAX_VARIABLES = 50;
export const MAX_VARIABLE_VALUE_CHARS = 1000;

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const TOKEN = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

export function builtInVariables(params: {
  callId: string;
  agentName?: string;
  now?: Date;
}): Record<string, string> {
  const now = params.now ?? new Date();
  return {
    call_id: params.callId,
    agent_name: params.agentName ?? '',
    // ponytail: always UTC — agents have no timezone setting yet. Add one and
    // format in it here once callers need local time without asking the tool.
    current_datetime: `${now.toLocaleString('en-US', {
      timeZone: 'UTC',
      dateStyle: 'full',
      timeStyle: 'short',
    })} UTC`,
  };
}

export function resolveVariables(
  builtIns: Record<string, string>,
  defaults: Record<string, string> | undefined,
  perCall: Record<string, string> | undefined,
): Record<string, string> {
  return { ...builtIns, ...(defaults ?? {}), ...(perCall ?? {}) };
}

/** Names referenced as `{{name}}` in `text`, in first-seen order. */
export function referencedVariables(text: string): string[] {
  return [...new Set([...text.matchAll(TOKEN)].map((m) => m[1]))];
}

/**
 * Replace `{{name}}` with its value. `missing: 'keep'` leaves an unresolved
 * token as-is (the system prompt: the model can see a value is unknown);
 * `'drop'` removes it and tidies the gap (the greeting: TTS would otherwise
 * read the braces aloud).
 */
export function renderTemplate(
  text: string,
  vars: Record<string, string>,
  missing: 'keep' | 'drop',
): string {
  let dropped = false;
  const out = text.replace(TOKEN, (token, name: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name];
    if (missing === 'keep') return token;
    dropped = true;
    return '';
  });
  if (!dropped) return out;
  // "Hi {{name}}, welcome" → "Hi, welcome", not "Hi , welcome".
  return out.replace(/[ \t]+([,.!?;:])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * Trust-boundary check for a caller-supplied map (per-call values from the
 * session API, or defaults saved on an agent). Values end up verbatim in the
 * LLM prompt and in outbound tool requests, so shape and size are bounded.
 */
export function assertValidVariables(vars: unknown, label: string): void {
  if (vars === undefined) return;
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) {
    throw new BadRequestException(`${label} must be an object of string values`);
  }
  const entries = Object.entries(vars as Record<string, unknown>);
  if (entries.length > MAX_VARIABLES) {
    throw new BadRequestException(`${label} allows at most ${MAX_VARIABLES} variables`);
  }
  for (const [name, value] of entries) {
    if (!NAME.test(name)) {
      throw new BadRequestException(
        `${label}: "${name}" is not a valid variable name (letters, digits, underscore; must not start with a digit)`,
      );
    }
    if (typeof value !== 'string') {
      throw new BadRequestException(`${label}: "${name}" must be a string`);
    }
    if (value.length > MAX_VARIABLE_VALUE_CHARS) {
      throw new BadRequestException(
        `${label}: "${name}" is longer than ${MAX_VARIABLE_VALUE_CHARS} characters`,
      );
    }
  }
}
