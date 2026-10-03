import type {
  AnalysisField,
  AnalysisFieldValue,
  CallAnalysis,
  CallSentiment,
} from '../common/types/call-log.types';

/**
 * Post-call analysis: the fixed summary + sentiment, plus the agent's own
 * fields, in one LLM request. The model's answer is untrusted text, so every
 * field is coerced to its declared type here and anything that doesn't fit
 * (a choice outside its options, "soon" for a number) is stored as null
 * rather than as bad data a downstream system would act on.
 */

/** What the DTO can't check per item: unique names, and options for a choice. */
export function analysisFieldsError(
  fields: AnalysisField[] | undefined,
): string | null {
  const seen = new Set<string>();
  for (const f of fields ?? []) {
    if (seen.has(f.name)) return `Duplicate analysis field name "${f.name}"`;
    seen.add(f.name);
    if (
      f.type === 'choice' &&
      (f.options?.filter((o) => o.trim()).length ?? 0) < 2
    ) {
      return `Analysis field "${f.name}" is a choice and needs at least two options`;
    }
  }
  return null;
}

const TYPE_HINT: Record<AnalysisField['type'], (f: AnalysisField) => string> = {
  text: () => 'string',
  boolean: () => 'true|false',
  number: () => 'number',
  choice: (f) => (f.options ?? []).map((o) => JSON.stringify(o)).join('|'),
};

export function analysisPrompt(
  transcript: string,
  fields: AnalysisField[] = [],
): string {
  const fieldLines = fields.map(
    (f) => `- "${f.name}" (${TYPE_HINT[f.type](f)}): ${f.description}`,
  );
  return [
    'Analyze this voice call transcript. Respond with JSON only, no markdown.',
    'Format: {"summary":"<1-2 sentence plain-English summary of what was discussed and resolved>","sentiment":"positive|negative|neutral"' +
      (fields.length ? ',"fields":{...}' : '') +
      '}',
    "The summary must be factual, past-tense, ≤200 chars. Sentiment reflects the user's outcome.",
    ...(fields.length
      ? [
          '',
          'Also fill "fields" with exactly these keys. Use null when the call does not say:',
          ...fieldLines,
        ]
      : []),
    '',
    'Transcript:',
    transcript,
  ].join('\n');
}

export function parseAnalysis(
  text: string,
  fields: AnalysisField[] = [],
): Omit<CallAnalysis, 'analyzedAt'> | null {
  let parsed: Record<string, unknown>;
  try {
    // Strip possible markdown code fences
    const cleaned = text
      .replace(/^```(?:json)?\n?/i, '')
      .replace(/\n?```$/, '')
      .trim();
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    return null;
  }
  const summary =
    typeof parsed.summary === 'string'
      ? parsed.summary.slice(0, 250)
      : undefined;
  const rawSentiment =
    typeof parsed.sentiment === 'string' ? parsed.sentiment.toLowerCase() : '';
  const sentiment: CallSentiment | undefined =
    rawSentiment === 'positive' ||
    rawSentiment === 'negative' ||
    rawSentiment === 'neutral'
      ? rawSentiment
      : undefined;

  const raw =
    parsed.fields && typeof parsed.fields === 'object'
      ? (parsed.fields as Record<string, unknown>)
      : {};
  const values = Object.fromEntries(
    fields.map((f) => [f.name, coerce(f, raw[f.name])]),
  );

  if (!summary && !sentiment && !fields.length) return null;
  return { summary, sentiment, ...(fields.length ? { fields: values } : {}) };
}

function coerce(field: AnalysisField, value: unknown): AnalysisFieldValue {
  // Only plain values can be an answer; an object/array never fits a field.
  if (
    typeof value !== 'string' &&
    typeof value !== 'number' &&
    typeof value !== 'boolean'
  ) {
    return null;
  }
  switch (field.type) {
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (typeof value === 'string') {
        const v = value.trim().toLowerCase();
        if (v === 'true' || v === 'yes') return true;
        if (v === 'false' || v === 'no') return false;
      }
      return null;
    case 'number': {
      const n =
        typeof value === 'number'
          ? value
          : Number(String(value).replace(/,/g, ''));
      return Number.isFinite(n) ? n : null;
    }
    case 'choice': {
      const v = String(value).trim().toLowerCase();
      return field.options?.find((o) => o.toLowerCase() === v) ?? null;
    }
    case 'text':
      return typeof value === 'string' && value.trim()
        ? value.trim().slice(0, 500)
        : null;
  }
}
