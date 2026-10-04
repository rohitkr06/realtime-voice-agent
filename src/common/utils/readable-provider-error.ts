const MAX_LENGTH = 200;

/**
 * A provider failure as one line a person can act on. Providers throw
 * `<Label> API error (<status>): <raw body>`, and the body is usually JSON
 * whose useful part is `error.message` — "Groq API error (404): The model
 * `x` does not exist or you do not have access to it." instead of the blob.
 */
export function readableProviderError(message: string): string {
  const match = /^(.*?\((\d{3})\)):\s*([\s\S]*)$/.exec(message);
  if (match) {
    const [, head, , body] = match;
    const inner = errorMessageFromJson(body);
    if (inner) return truncate(`${head}: ${inner}`);
  }
  return truncate(message);
}

function errorMessageFromJson(body: string): string | undefined {
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    const candidate =
      typeof parsed.error === 'string'
        ? parsed.error
        : (parsed.error?.message ?? parsed.message);
    return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : undefined;
  } catch {
    return undefined;
  }
}

function truncate(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > MAX_LENGTH ? `${oneLine.slice(0, MAX_LENGTH - 1)}…` : oneLine;
}
