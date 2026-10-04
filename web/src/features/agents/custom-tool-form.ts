/**
 * Pure helpers for the custom-function drawer (CustomToolBuilder): the input
 * row builder <-> JSON Schema round trip, and flattening a test response into
 * dot-paths the response mapping can point at (the executor reads them with
 * the same `a.0.b` syntax, see custom-tool.util.ts dotGet).
 */

export const PARAM_TYPES = ['string', 'number', 'integer', 'boolean'] as const;
export type ParamType = (typeof PARAM_TYPES)[number];

export interface ParamRow {
  name: string;
  type: ParamType;
  required: boolean;
  description: string;
}

/** New names only; editing keeps whatever an older tool was saved with. */
export const TOOL_NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;

export function rowsToSchema(rows: ParamRow[]): Record<string, unknown> {
  const named = rows.filter((r) => r.name.trim());
  const properties: Record<string, unknown> = {};
  for (const r of named) {
    properties[r.name.trim()] = {
      type: r.type,
      ...(r.description.trim() ? { description: r.description.trim() } : {}),
    };
  }
  return {
    type: 'object',
    properties,
    required: named.filter((r) => r.required).map((r) => r.name.trim()),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Rows for a schema, or null when the form can't represent it without losing
 * something (nested objects, arrays, enums, extra keywords). The drawer then
 * opens in JSON mode instead of silently dropping parts of a saved schema.
 */
export function schemaToRows(schema: unknown): ParamRow[] | null {
  if (schema == null) return [];
  if (!isObj(schema)) return null;
  if (Object.keys(schema).some((k) => !['type', 'properties', 'required'].includes(k))) return null;
  if (schema.type !== undefined && schema.type !== 'object') return null;
  const props = schema.properties ?? {};
  if (!isObj(props)) return null;
  const required = schema.required ?? [];
  if (!Array.isArray(required) || required.some((r) => typeof r !== 'string')) return null;

  const rows: ParamRow[] = [];
  for (const [name, def] of Object.entries(props)) {
    if (!isObj(def)) return null;
    if (Object.keys(def).some((k) => k !== 'type' && k !== 'description')) return null;
    const type = def.type ?? 'string';
    if (!(PARAM_TYPES as readonly unknown[]).includes(type)) return null;
    if (def.description !== undefined && typeof def.description !== 'string') return null;
    rows.push({
      name,
      type: type as ParamType,
      required: required.includes(name),
      description: (def.description as string | undefined) ?? '',
    });
  }
  return rows;
}

/** Cap so a huge response can't render thousands of rows. */
const MAX_PATHS = 200;

/**
 * Leaves of a JSON value as [dot.path, display value]. Arrays index by
 * position (`data.0.temp`), matching the executor's path syntax. A non-object
 * root (plain text or a bare number) is one row with an empty path.
 */
export function flattenPaths(value: unknown, prefix = '', out: [string, string][] = []): [string, string][] {
  if (out.length >= MAX_PATHS) return out;
  if (value !== null && typeof value === 'object') {
    const entries = Array.isArray(value)
      ? value.map((v, i) => [String(i), v] as const)
      : Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) {
      out.push([prefix, Array.isArray(value) ? '[]' : '{}']);
      return out;
    }
    for (const [k, v] of entries) {
      flattenPaths(v, prefix ? `${prefix}.${k}` : k, out);
      if (out.length >= MAX_PATHS) break;
    }
    return out;
  }
  out.push([prefix, value === null ? 'null' : String(value)]);
  return out;
}
