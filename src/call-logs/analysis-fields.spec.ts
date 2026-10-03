import { analysisPrompt, parseAnalysis } from './analysis-fields';
import type { AnalysisField } from '../common/types/call-log.types';

const FIELDS: AnalysisField[] = [
  {
    name: 'interested',
    description: 'Did the caller want a demo?',
    type: 'boolean',
  },
  { name: 'budget', description: 'Monthly budget in USD', type: 'number' },
  {
    name: 'plan',
    description: 'Plan they picked',
    type: 'choice',
    options: ['Basic', 'Pro'],
  },
  { name: 'callback_time', description: 'When to call back', type: 'text' },
];

describe('analysis fields', () => {
  it('asks for each field with its type, and nothing extra when there are none', () => {
    const prompt = analysisPrompt('User: hi', FIELDS);
    expect(prompt).toContain(
      '"interested" (true|false): Did the caller want a demo?',
    );
    expect(prompt).toContain('"plan" ("Basic"|"Pro")');
    expect(analysisPrompt('User: hi')).not.toContain('fields');
  });

  it('coerces each answer to its declared type', () => {
    const result = parseAnalysis(
      JSON.stringify({
        summary: 'Asked about pricing.',
        sentiment: 'Positive',
        fields: {
          interested: 'yes',
          budget: '1,200',
          plan: 'pro',
          callback_time: ' Friday 3pm ',
        },
      }),
      FIELDS,
    );
    expect(result).toEqual({
      summary: 'Asked about pricing.',
      sentiment: 'positive',
      fields: {
        interested: true,
        budget: 1200,
        plan: 'Pro',
        callback_time: 'Friday 3pm',
      },
    });
  });

  it('stores null rather than an answer that does not fit, or one that is missing', () => {
    const result = parseAnalysis(
      '```json\n{"summary":"x","fields":{"budget":"soon","plan":"Enterprise","interested":"maybe"}}\n```',
      FIELDS,
    );
    expect(result?.fields).toEqual({
      interested: null,
      budget: null,
      plan: null,
      callback_time: null,
    });
  });

  it('returns null for an unparseable answer', () => {
    expect(parseAnalysis('not json', FIELDS)).toBeNull();
  });
});
