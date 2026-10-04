'use client';

import { useMemo, useState } from 'react';
import { Loader2, Play, X } from 'lucide-react';
import { Drawer } from '@/components/ui/Drawer';
import { Select, Switch, Textarea } from '@/components/ui/Field';
import {
  CUSTOM_TOOL_KIND,
  SECRET_MASK,
  testCustomTool,
  type CustomToolDefinition,
  type CustomToolHttpMethod,
} from '@/lib/api/agents';
import type { CustomToolEntry } from '../useAgentConfig';
import {
  PARAM_TYPES,
  TOOL_NAME_RE,
  flattenPaths,
  rowsToSchema,
  schemaToRows,
  type ParamRow,
  type ParamType,
} from '../custom-tool-form';

const METHODS: CustomToolHttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const BODY_METHODS = new Set<CustomToolHttpMethod>(['POST', 'PUT', 'PATCH']);
/** Executor cap (MAX_TOOL_TIMEOUT_MS) in seconds. */
const MAX_TIMEOUT_SEC = 30;

type Row = { key: string; value: string };

type TestState =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'done'; ok: true; status: number; ms: number; data: unknown }
  | { state: 'done'; ok: false; ms: number; error: string };

function objToRows(obj?: Record<string, string>): Row[] {
  return obj ? Object.entries(obj).map(([key, value]) => ({ key, value })) : [];
}
function rowsToObj(rows: Row[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const { key, value } of rows) if (key.trim()) out[key.trim()] = value;
  return Object.keys(out).length ? out : undefined;
}
function pretty(value: unknown): string {
  if (value == null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Test-run values arrive as text; send them as the type the schema expects. */
function coerceArg(value: string, type: ParamType): unknown {
  if (type === 'number' || type === 'integer') return value.trim() === '' ? undefined : Number(value);
  if (type === 'boolean') return value === 'true' ? true : value === 'false' ? false : value;
  return value;
}

/**
 * Create / edit a custom function (an HTTP API the agent can call), laid out
 * as five numbered steps per design_handoff_yumi_agent_settings: basics,
 * request, inputs, response, test. Every field of the stored definition is
 * still here; the request body and the spoken-while-waiting line weren't in
 * the design, so they sit where they apply (body for POST/PUT/PATCH, the line
 * under "Speak while waiting").
 */
export function CustomToolBuilder({
  open,
  initial,
  existingNames,
  onClose,
  onSave,
}: {
  open: boolean;
  /** Existing entry when editing; undefined when creating. */
  initial?: CustomToolEntry;
  /** Names already in use (to prevent duplicates when creating). */
  existingNames: string[];
  onClose: () => void;
  onSave: (entry: CustomToolEntry) => void;
}) {
  const editing = !!initial;
  const def = initial?.def;

  // Basics
  const [name, setName] = useState(initial?.toolName ?? '');
  const [description, setDescription] = useState(def?.description ?? '');
  // Request
  const [method, setMethod] = useState<CustomToolHttpMethod>(def?.method ?? 'GET');
  const [url, setUrl] = useState(def?.url ?? '');
  const [bodyText, setBodyText] = useState(pretty(def?.bodyTemplate));
  const [headers, setHeaders] = useState<Row[]>(objToRows(def?.headers));
  const [query, setQuery] = useState<Row[]>(objToRows(def?.queryParams));
  const [timeoutSec, setTimeoutSec] = useState(String((def?.timeoutMs ?? 10_000) / 1000));
  const [requestOpen, setRequestOpen] = useState(false);
  // Inputs: a row form, or raw JSON Schema when the saved schema is richer
  // than the form can show (nested objects, enums…), so nothing is dropped.
  const initialRows = useMemo(() => schemaToRows(def?.inputSchema), [def]);
  const [params, setParams] = useState<ParamRow[]>(
    initialRows ?? [],
  );
  const [jsonMode, setJsonMode] = useState(initialRows === null);
  const [jsonText, setJsonText] = useState(initialRows === null ? pretty(def?.inputSchema) : '');
  const [jsonError, setJsonError] = useState<string | null>(null);
  // Response
  const [mappings, setMappings] = useState<Row[]>(objToRows(def?.responseMapping));
  const [resultInstruction, setResultInstruction] = useState(def?.resultInstruction ?? '');
  const [speak, setSpeak] = useState(def?.speakDuringExecution ?? false);
  const [executionMessage, setExecutionMessage] = useState(def?.executionMessage ?? '');
  // Test
  const [testArgs, setTestArgs] = useState<Record<string, string>>({});
  const [test, setTest] = useState<TestState>({ state: 'idle' });
  const [saveError, setSaveError] = useState<string | null>(null);

  const nameError = !name
    ? undefined
    : editing
      ? undefined
      : !TOOL_NAME_RE.test(name)
        ? 'Use lowercase letters, numbers and underscores only.'
        : existingNames.includes(name)
          ? 'A tool with this name already exists.'
          : undefined;
  const urlValid = /^https?:\/\/\S+/i.test(url.trim());
  const missing = [
    !name || nameError ? 'name' : null,
    !description.trim() ? 'description' : null,
    !urlValid ? 'URL' : null,
  ].filter(Boolean);
  const timeoutMs = Math.round(Math.min(MAX_TIMEOUT_SEC, Math.max(1, Number(timeoutSec) || 10)) * 1000);
  const namedParams = params.filter((p) => p.name.trim());
  const hasMaskedSecret = headers.some((h) => h.value === SECRET_MASK);

  /** The input schema from whichever editor is active; throws on bad JSON. */
  function currentSchema(): Record<string, unknown> {
    if (!jsonMode) return rowsToSchema(params);
    const parsed = jsonText.trim() ? (JSON.parse(jsonText) as unknown) : { type: 'object', properties: {} };
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed as Record<string, unknown>;
  }

  function buildDefinition(forTest = false): CustomToolDefinition {
    let bodyTemplate: unknown;
    if (BODY_METHODS.has(method) && bodyText.trim()) {
      try {
        bodyTemplate = JSON.parse(bodyText);
      } catch {
        bodyTemplate = bodyText; // a raw templated string body is allowed
      }
    }
    return {
      kind: CUSTOM_TOOL_KIND,
      // The test endpoint validates the definition; let a test run before the
      // description is written.
      description: description.trim() || (forTest ? 'Test run' : ''),
      method,
      url: url.trim(),
      headers: rowsToObj(headers),
      queryParams: rowsToObj(query),
      bodyTemplate,
      inputSchema: currentSchema(),
      timeoutMs,
      // A test returns the raw response (so paths can be picked from it);
      // the saved tool applies the mapping.
      responseMapping: forTest ? undefined : rowsToObj(mappings),
      resultInstruction: forTest ? undefined : resultInstruction.trim() || undefined,
      speakDuringExecution: speak,
      executionMessage: speak ? executionMessage.trim() || undefined : undefined,
    };
  }

  function handleSave() {
    if (missing.length) return;
    let built: CustomToolDefinition;
    try {
      built = buildDefinition();
    } catch {
      setJsonError('Invalid JSON Schema. Fix it before saving.');
      setSaveError('Fix the input schema before saving.');
      return;
    }
    onSave({ toolName: name, enabled: initial?.enabled ?? true, def: built });
    onClose();
  }

  function toggleJson() {
    if (!jsonMode) {
      setJsonText(JSON.stringify(rowsToSchema(params), null, 2));
      setJsonError(null);
      setJsonMode(true);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      setJsonError('Invalid JSON Schema. Fix it before switching back.');
      return;
    }
    const rows = schemaToRows(parsed);
    if (!rows) {
      setJsonError("This schema uses things the form can't show (nested objects, arrays, enums). Keep editing it as JSON.");
      return;
    }
    setParams(rows);
    setJsonError(null);
    setJsonMode(false);
  }

  async function runTest() {
    if (!urlValid) return;
    let built: CustomToolDefinition;
    try {
      built = buildDefinition(true);
    } catch {
      setJsonError('Invalid JSON Schema. Fix it before running a test.');
      return;
    }
    const args: Record<string, unknown> = {};
    for (const p of namedParams) {
      const v = coerceArg(testArgs[p.name] ?? '', p.type);
      if (v !== undefined && v !== '') args[p.name.trim()] = v;
    }
    setTest({ state: 'running' });
    const started = performance.now();
    try {
      const res = await testCustomTool(built, args);
      const ms = Math.round(performance.now() - started);
      if (res.success) {
        const out = (res.output ?? {}) as { status?: number; data?: unknown };
        setTest({ state: 'done', ok: true, status: out.status ?? 200, ms, data: out.data });
      } else {
        setTest({ state: 'done', ok: false, ms, error: res.error ?? 'Request failed' });
      }
    } catch (err) {
      setTest({
        state: 'done',
        ok: false,
        ms: Math.round(performance.now() - started),
        error: err instanceof Error ? err.message : 'Request failed',
      });
    }
  }

  /** Map / unmap a response path. The key defaults to the path's last segment. */
  function toggleMapping(path: string) {
    if (mappings.some((m) => m.value === path)) {
      setMappings(mappings.filter((m) => m.value !== path));
      return;
    }
    const base = path.split('.').filter((s) => !/^\d+$/.test(s)).pop() || 'value';
    let key = base;
    for (let i = 2; mappings.some((m) => m.key === key); i++) key = `${base}_${i}`;
    setMappings([...mappings, { key, value: path }]);
  }

  const requestSummary = [
    headers.length ? plural(headers.length, 'header') : null,
    query.length ? plural(query.length, 'param') : null,
    `${timeoutMs / 1000}s`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${initial?.toolName}` : 'New custom function'}
      subtitle="Call any HTTP API. The agent invokes it automatically during a call."
      width={560}
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <button type="button" className="cf-text-btn" onClick={onClose}>
            Cancel
          </button>
          <div className="flex items-center gap-3">
            {(missing.length > 0 || saveError) && (
              <span className="text-[12px]" style={{ color: saveError ? 'var(--bad)' : 'var(--mut)' }}>
                {saveError ?? `Missing ${missing.join(', ')}`}
              </span>
            )}
            <button type="button" className="cf-primary" disabled={missing.length > 0} onClick={handleSave}>
              {editing ? 'Save changes' : 'Add function'}
            </button>
          </div>
        </div>
      }
    >
      <div className="cf">
        {/* ── 01 Basics ── */}
        <Step num="01" title="Basics">
          <div className="cf-field">
            <label htmlFor="cf-name" className="cf-label">
              Function name <span className="cf-req">*</span>
            </label>
            <input
              id="cf-name"
              className="input font-mono"
              value={name}
              disabled={editing}
              placeholder="lookup_customer"
              aria-invalid={nameError ? true : undefined}
              aria-describedby="cf-name-help"
              onChange={(e) => setName(e.target.value)}
            />
            <span id="cf-name-help" className={nameError ? 'cf-error' : 'cf-hint'}>
              {nameError ?? 'How the model refers to the tool. snake_case.'}
            </span>
          </div>
          <div className="cf-field">
            <label htmlFor="cf-desc" className="cf-label">
              Description <span className="cf-req">*</span>
              <span className="cf-label__aside"> · shown to the model</span>
            </label>
            <Textarea
              id="cf-desc"
              rows={2}
              className="cf-grow"
              value={description}
              placeholder="Look up a customer by name and return their account details."
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </Step>

        {/* ── 02 Request ── */}
        <Step num="02" title="Request">
          <div className="cf-field">
            <label htmlFor="cf-url" className="cf-label">
              Endpoint <span className="cf-req">*</span>
            </label>
            <div className="cf-endpoint">
              <select
                aria-label="HTTP method"
                className="cf-endpoint__method"
                value={method}
                onChange={(e) => setMethod(e.target.value as CustomToolHttpMethod)}
              >
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                id="cf-url"
                className="cf-endpoint__url"
                value={url}
                placeholder="https://api.example.com/customers/{{id}}"
                aria-invalid={url && !urlValid ? true : undefined}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            <span className={url && !urlValid ? 'cf-error' : 'cf-hint'}>
              {url && !urlValid ? (
                'Use a full http:// or https:// URL.'
              ) : (
                <>
                  Insert input values with <code className="cf-code">{'{{arg}}'}</code>.
                </>
              )}
            </span>
          </div>

          {BODY_METHODS.has(method) && (
            <div className="cf-field">
              <label htmlFor="cf-body" className="cf-label">
                Request body <span className="cf-label__aside">· optional</span>
              </label>
              <Textarea
                id="cf-body"
                mono
                rows={3}
                className="cf-grow"
                value={bodyText}
                placeholder={'{\n  "query": "{{q}}"\n}'}
                onChange={(e) => setBodyText(e.target.value)}
              />
              <span className="cf-hint">JSON. {'{{arg}}'} placeholders are filled in.</span>
            </div>
          )}

          <div className="cf-card">
            <button
              type="button"
              className="cf-card__toggle"
              aria-expanded={requestOpen}
              onClick={() => setRequestOpen((v) => !v)}
            >
              <span className="flex items-baseline gap-2">
                <span className="font-medium">Headers, query and timeout</span>
                <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
                  {requestSummary}
                </span>
              </span>
              <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
                {requestOpen ? 'Hide' : 'Show'}
              </span>
            </button>
            {requestOpen && (
              <div className="cf-card__body">
                <KeyValueRows
                  label="Headers"
                  aside="Values are stored as secrets"
                  rows={headers}
                  onChange={setHeaders}
                  keyPlaceholder="Authorization"
                  valuePlaceholder="Bearer sk_…"
                  secret
                  addLabel="Add header"
                />
                {hasMaskedSecret && (
                  <span className="cf-hint -mt-2">Masked values are kept unless you replace them.</span>
                )}
                <KeyValueRows
                  label="Query parameters"
                  aside="Appended to the URL"
                  rows={query}
                  onChange={setQuery}
                  keyPlaceholder="units"
                  valuePlaceholder="metric"
                  addLabel="Add parameter"
                />
                <div className="flex items-center justify-between gap-3">
                  <span className="flex flex-col gap-0.5">
                    <label htmlFor="cf-timeout" className="cf-label">
                      Timeout
                    </label>
                    <span className="cf-hint">Max {MAX_TIMEOUT_SEC} seconds</span>
                  </span>
                  <span className="cf-suffix">
                    <input
                      id="cf-timeout"
                      type="number"
                      min={1}
                      max={MAX_TIMEOUT_SEC}
                      value={timeoutSec}
                      onChange={(e) => setTimeoutSec(e.target.value)}
                    />
                    <span>sec</span>
                  </span>
                </div>
              </div>
            )}
          </div>
        </Step>

        {/* ── 03 Inputs ── */}
        <Step
          num="03"
          title="Inputs"
          aside="Arguments the model must produce"
          action={
            <button type="button" className="cf-link" onClick={toggleJson}>
              {jsonMode ? 'Use form' : 'Edit as JSON'}
            </button>
          }
        >
          {jsonMode ? (
            <div className="cf-field">
              <Textarea
                mono
                rows={8}
                aria-label="Input JSON Schema"
                spellCheck={false}
                value={jsonText}
                aria-invalid={jsonError ? true : undefined}
                onChange={(e) => {
                  setJsonText(e.target.value);
                  setJsonError(null);
                  setSaveError(null);
                }}
              />
              {jsonError && <span className="cf-error">{jsonError}</span>}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {params.length > 0 && (
                <div className="cf-param__cols" aria-hidden="true">
                  <span>Name</span>
                  <span>Type</span>
                  <span>Required</span>
                  <span />
                </div>
              )}
              {params.map((p, i) => {
                const update = (patch: Partial<ParamRow>) =>
                  setParams(params.map((r, j) => (j === i ? { ...r, ...patch } : r)));
                return (
                  <div key={i} className="cf-param">
                    <div className="cf-param__row">
                      <input
                        className="input cf-input-sm font-mono"
                        value={p.name}
                        placeholder="customer_name"
                        aria-label={`Input ${i + 1} name`}
                        onChange={(e) => update({ name: e.target.value })}
                      />
                      <Select
                        aria-label={`Input ${i + 1} type`}
                        value={p.type}
                        onChange={(e) => update({ type: e.target.value as ParamType })}
                      >
                        {PARAM_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </Select>
                      <span className="justify-self-center">
                        <Switch
                          size="sm"
                          checked={p.required}
                          onChange={(v) => update({ required: v })}
                          label={`${p.name || `Input ${i + 1}`} required`}
                        />
                      </span>
                      <RemoveButton
                        label={`Remove input ${p.name || i + 1}`}
                        onClick={() => setParams(params.filter((_, j) => j !== i))}
                      />
                    </div>
                    <input
                      className="input cf-input-sm"
                      value={p.description}
                      placeholder="What this value is, for the model"
                      aria-label={`Input ${i + 1} description`}
                      onChange={(e) => update({ description: e.target.value })}
                    />
                  </div>
                );
              })}
              <AddButton
                label="Add input"
                onClick={() =>
                  setParams([...params, { name: '', type: 'string', required: params.length === 0, description: '' }])
                }
              />
            </div>
          )}
        </Step>

        {/* ── 04 Response ── */}
        <Step num="04" title="Response">
          <div className="flex flex-col gap-2">
            <span className="flex flex-col gap-0.5">
              <span className="cf-label">Mapped fields</span>
              <span className="cf-hint">
                Only these values reach the model. Run a test to pick them from a real response, or add a path
                manually.
              </span>
            </span>
            {mappings.map((m, i) => (
              <div key={i} className="cf-map">
                <input
                  className="input cf-input-sm font-mono"
                  value={m.key}
                  placeholder="temp"
                  aria-label={`Mapped field ${i + 1} name`}
                  onChange={(e) => setMappings(mappings.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)))}
                />
                <span aria-hidden="true" className="text-center text-[12px]" style={{ color: 'var(--faint)' }}>
                  ←
                </span>
                <input
                  className="input cf-input-sm font-mono"
                  value={m.value}
                  placeholder="data.0.temp"
                  aria-label={`Mapped field ${i + 1} path`}
                  onChange={(e) =>
                    setMappings(mappings.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)))
                  }
                />
                <RemoveButton
                  label={`Remove mapped field ${m.key || i + 1}`}
                  onClick={() => setMappings(mappings.filter((_, j) => j !== i))}
                />
              </div>
            ))}
            <AddButton label="Add path" onClick={() => setMappings([...mappings, { key: '', value: '' }])} />
          </div>

          <div className="cf-field">
            <label htmlFor="cf-guidance" className="cf-label">
              How the agent should use the result <span className="cf-label__aside">· optional</span>
            </label>
            <Textarea
              id="cf-guidance"
              rows={2}
              className="cf-grow"
              value={resultInstruction}
              placeholder="Tell the caller their next appointment in a friendly sentence."
              onChange={(e) => setResultInstruction(e.target.value)}
            />
          </div>

          <div className="cf-switchrow">
            <div className="flex items-center justify-between gap-4">
              <span className="flex flex-col gap-0.5">
                <span className="cf-label">Speak while waiting</span>
                <span className="cf-hint">The agent says a short line while the request runs.</span>
              </span>
              <Switch checked={speak} onChange={setSpeak} label="Speak while waiting" />
            </div>
            {speak && (
              <input
                className="input"
                value={executionMessage}
                placeholder="One moment, let me look that up."
                aria-label="Line spoken while waiting"
                onChange={(e) => setExecutionMessage(e.target.value)}
              />
            )}
          </div>
        </Step>

        {/* ── 05 Test ── */}
        <Step
          num="05"
          title="Test"
          last
          action={
            <button
              type="button"
              className="cf-secondary"
              disabled={!urlValid || test.state === 'running'}
              title={urlValid ? undefined : 'Add an endpoint URL first'}
              onClick={() => void runTest()}
            >
              {test.state === 'running' ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <Play size={13} strokeWidth={2} aria-hidden="true" />
              )}
              {test.state === 'done' ? 'Run again' : 'Run test'}
            </button>
          }
        >
          {namedParams.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {namedParams.map((p) => (
                <label key={p.name} className="cf-testarg">
                  <span className="truncate font-mono text-[12px]" style={{ color: 'var(--tx2)' }}>
                    {p.name}
                  </span>
                  <input
                    className="input cf-input-sm font-mono"
                    value={testArgs[p.name] ?? ''}
                    placeholder={p.type}
                    onChange={(e) => setTestArgs({ ...testArgs, [p.name]: e.target.value })}
                  />
                </label>
              ))}
            </div>
          ) : (
            <span className="cf-hint">
              {jsonMode ? 'Test values come from the form; switch to it to fill them in.' : 'No inputs defined. The request will be sent as-is.'}
            </span>
          )}

          <div aria-live="polite">
            {test.state === 'running' && (
              <div className="cf-calling">
                Calling {method} {url.trim().replace(/^https?:\/\//, '').slice(0, 48)} …
              </div>
            )}
            {test.state === 'done' && (
              <TestResult result={test} mappedPaths={mappings.map((m) => m.value)} onToggle={toggleMapping} />
            )}
          </div>
        </Step>
      </div>
    </Drawer>
  );
}

function Step({
  num,
  title,
  aside,
  action,
  last = false,
  children,
}: {
  num: string;
  title: string;
  aside?: string;
  action?: React.ReactNode;
  last?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="cf-step" data-last={last || undefined} aria-label={title}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="cf-step__num">{num}</span>
          <h3 className="cf-step__title">{title}</h3>
          {aside && <span className="cf-hint truncate">{aside}</span>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function TestResult({
  result,
  mappedPaths,
  onToggle,
}: {
  result: Extract<TestState, { state: 'done' }>;
  mappedPaths: string[];
  onToggle: (path: string) => void;
}) {
  if (!result.ok) {
    return (
      <div className="cf-result">
        <div className="cf-result__head">
          <span className="flex items-center gap-2">
            <span className="cf-dot" data-tone="bad" aria-hidden="true" />
            Failed
          </span>
          <span style={{ color: 'var(--mut)' }}>{result.ms} ms</span>
        </div>
        <p className="m-0 px-3 py-2.5 font-mono text-[12px]" style={{ color: 'var(--bad)' }}>
          {result.error}
        </p>
      </div>
    );
  }

  const data = result.data as { truncated?: boolean } | undefined;
  const truncated = !!data && typeof data === 'object' && data.truncated === true;
  const rows = truncated ? [] : flattenPaths(result.data);
  return (
    <div className="cf-result">
      <div className="cf-result__head">
        <span className="flex items-center gap-2">
          <span className="cf-dot" aria-hidden="true" />
          {result.status} OK
        </span>
        <span style={{ color: 'var(--mut)' }}>{result.ms} ms</span>
      </div>
      {truncated ? (
        <p className="cf-hint m-0 px-3 py-2.5">
          The response is too large to list here. Add the paths you need by hand.
        </p>
      ) : (
        <div className="py-1.5">
          {rows.map(([path, value]) => {
            const mapped = mappedPaths.includes(path);
            return (
              <div key={path || '(body)'} className="cf-result__row">
                <span className="truncate" style={{ color: 'var(--tx2)' }} title={path}>
                  {path || '(body)'}
                </span>
                <span className="truncate" title={value}>
                  {value}
                </span>
                {path ? (
                  <button
                    type="button"
                    className="cf-mapbtn"
                    data-mapped={mapped || undefined}
                    aria-pressed={mapped}
                    aria-label={mapped ? `Unmap ${path}` : `Map ${path}`}
                    onClick={() => onToggle(path)}
                  >
                    {mapped ? 'Mapped' : 'Map'}
                  </button>
                ) : (
                  <span />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function KeyValueRows({
  label,
  aside,
  rows,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
  secret = false,
  addLabel,
}: {
  label: string;
  aside: string;
  rows: Row[];
  onChange: (rows: Row[]) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
  secret?: boolean;
  addLabel: string;
}) {
  const update = (i: number, patch: Partial<Row>) =>
    onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="cf-label">{label}</span>
        <span className="cf-hint">{aside}</span>
      </div>
      {rows.map((row, i) => (
        <div key={i} className="cf-kv">
          <input
            className="input cf-input-sm font-mono"
            value={row.key}
            placeholder={keyPlaceholder}
            aria-label={`${label} ${i + 1} name`}
            onChange={(e) => update(i, { key: e.target.value })}
          />
          <input
            className="input cf-input-sm font-mono"
            type={secret ? 'password' : 'text'}
            autoComplete={secret ? 'off' : undefined}
            value={row.value}
            placeholder={valuePlaceholder}
            aria-label={`${label} ${i + 1} value`}
            onChange={(e) => update(i, { value: e.target.value })}
          />
          <RemoveButton label={`Remove ${label.toLowerCase()} ${i + 1}`} onClick={() => onChange(rows.filter((_, idx) => idx !== i))} />
        </div>
      ))}
      <AddButton label={addLabel} onClick={() => onChange([...rows, { key: '', value: '' }])} />
    </div>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="cf-add" onClick={onClick}>
      + {label}
    </button>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="cf-x" aria-label={label} onClick={onClick}>
      <X size={15} strokeWidth={2} aria-hidden="true" />
    </button>
  );
}
