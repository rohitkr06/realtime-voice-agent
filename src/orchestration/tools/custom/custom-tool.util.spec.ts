import { assertUrlAllowed, isBlockedHost, ssrfSafeLookup } from './custom-tool.util';

/**
 * The connect-time check (DNS rebinding). `localhost` resolves to loopback
 * without the network, which stands in for a rebinding answer.
 */
describe('ssrfSafeLookup', () => {
  const lookup = (host: string, all: boolean) =>
    new Promise<unknown>((resolve, reject) =>
      ssrfSafeLookup(host, { all }, (err, address) => (err ? reject(err) : resolve(address))),
    );

  it('refuses a hostname that resolves to a private address', async () => {
    await expect(lookup('localhost', false)).rejects.toThrow(/private or reserved/);
    await expect(lookup('localhost', true)).rejects.toThrow(/private or reserved/);
  });
});

/**
 * SSRF guard. These are the cases that let a custom tool reach cloud metadata
 * or internal services, so each one is a regression test for a real bypass.
 */
describe('assertUrlAllowed — denylist mode (no allowlist configured)', () => {
  const allow = (url: string) => () => assertUrlAllowed(url, []);

  it('permits ordinary public hosts', () => {
    expect(allow('https://api.stripe.com/v1/charges')).not.toThrow();
    expect(allow('http://example.com:8080/hook')).not.toThrow();
    expect(allow('https://8.8.8.8/resolve')).not.toThrow();
  });

  it('rejects non-http schemes', () => {
    expect(allow('file:///etc/passwd')).toThrow(/http and https/);
    expect(allow('gopher://127.0.0.1:11211/')).toThrow(/http and https/);
  });

  it('blocks loopback and internal hostnames', () => {
    for (const url of [
      'http://localhost/admin',
      'http://api.localhost/',
      'http://db.local/',
      'http://vault.internal/',
    ]) {
      expect(allow(url)).toThrow(/not allowed/);
    }
  });

  it('blocks literal private and reserved IPv4', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.9.9',
      '192.168.1.1',
      '0.0.0.0',
      '169.254.169.254', // AWS/GCP/Azure metadata
      '100.100.100.200', // CGNAT — Alibaba metadata lives here
      '198.18.0.1',
      '224.0.0.1',
    ]) {
      expect(allow(`http://${ip}/latest/meta-data/`)).toThrow(/not allowed/);
    }
  });

  it('blocks decimal-encoded metadata (URL parser normalizes it)', () => {
    // 2852039166 === 169.254.169.254
    expect(allow('http://2852039166/latest/meta-data/')).toThrow(/not allowed/);
  });

  // The bypass this guard previously had: an IPv4-mapped IPv6 literal failed
  // the dotted-quad test and matched no fc/fd/fe8 string prefix, so it passed.
  it('blocks IPv4-mapped IPv6 pointing at metadata or loopback', () => {
    for (const host of [
      '[::ffff:169.254.169.254]',
      '[::ffff:127.0.0.1]',
      '[::ffff:a9fe:a9fe]', // same address, hex form
      '[::ffff:7f00:1]',
      '[0:0:0:0:0:ffff:169.254.169.254]',
    ]) {
      expect(allow(`http://${host}/latest/meta-data/`)).toThrow(/not allowed/);
    }
  });

  it('blocks IPv6 loopback, unique-local, link-local and multicast', () => {
    for (const host of ['[::1]', '[::]', '[fd00::1]', '[fc00::1]', '[fe80::1]', '[ff02::1]']) {
      expect(allow(`http://${host}/`)).toThrow(/not allowed/);
    }
  });

  it('permits ordinary public IPv6', () => {
    expect(allow('http://[2606:4700:4700::1111]/')).not.toThrow();
  });
});

describe('assertUrlAllowed — allowlist mode', () => {
  const hosts = ['api.partner.com'];

  it('permits the host and its subdomains', () => {
    expect(() => assertUrlAllowed('https://api.partner.com/x', hosts)).not.toThrow();
    expect(() => assertUrlAllowed('https://eu.api.partner.com/x', hosts)).not.toThrow();
  });

  it('rejects everything else, including otherwise-public hosts', () => {
    expect(() => assertUrlAllowed('https://evil.com/x', hosts)).toThrow(/allowed-host list/);
    // Suffix confusion: notapi.partner.com.evil.com must not pass.
    expect(() => assertUrlAllowed('https://api.partner.com.evil.com/x', hosts)).toThrow(
      /allowed-host list/,
    );
  });
});

describe('isBlockedHost', () => {
  it('treats an unresolvable-looking hostname as allowed at stage one', () => {
    // Hostnames are judged again after resolution / on each redirect hop.
    expect(isBlockedHost('example.com')).toBe(false);
  });

  it('blocks digits-and-dots that are not a valid IP rather than letting DNS decide', () => {
    expect(isBlockedHost('999.1.1.1')).toBe(true);
    expect(isBlockedHost('0177.0.0.1')).toBe(true); // octal-looking loopback
  });
});
