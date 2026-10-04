import { readableProviderError } from './readable-provider-error';

describe('readableProviderError', () => {
  it('pulls error.message out of a JSON provider body', () => {
    expect(
      readableProviderError(
        'Groq API error (404): {"error":{"message":"The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.","type":"invalid_request_error","code":"model_not_found"}}',
      ),
    ).toBe(
      'Groq API error (404): The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.',
    );
  });

  it('keeps a non-JSON message as is, on one line and capped', () => {
    expect(readableProviderError('OpenRouter returned an empty response')).toBe(
      'OpenRouter returned an empty response',
    );
    expect(readableProviderError('x'.repeat(500))).toHaveLength(200);
    expect(readableProviderError('Groq API error (502): <html>\n bad gateway</html>')).toBe(
      'Groq API error (502): <html> bad gateway</html>',
    );
  });
});
