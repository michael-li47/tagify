import { generateCodeVerifier, generateCodeChallenge } from '../../app/auth/pkce';

// The jsdom bundled with jest 27 (pinned by react-scripts 5.0.1) provides
// neither crypto.getRandomValues nor crypto.subtle. Expose Node's WebCrypto.
//
// Temporary. The Vite/Vitest migration removes the need for it — see FE #18.
const { webcrypto } = require('crypto');

Object.defineProperty(global, 'crypto', {
  value: webcrypto,
  configurable: true,
});

const CHARSET_PATTERN = /^[A-Za-z0-9\-._~]+$/;

describe('generateCodeVerifier', () => {
  it('defaults to 64 characters', () => {
    expect(generateCodeVerifier()).toHaveLength(64);
  });

  it('accepts the minimum length of 43', () => {
    expect(generateCodeVerifier(43)).toHaveLength(43);
  });

  it('accepts the maximum length of 128', () => {
    expect(generateCodeVerifier(128)).toHaveLength(128);
  });

  it('throws a RangeError below 43', () => {
    expect(() => generateCodeVerifier(42)).toThrow(RangeError);
  });

  it('throws a RangeError above 128', () => {
    expect(() => generateCodeVerifier(129)).toThrow(RangeError);
  });

  it('only uses RFC 7636 unreserved characters', () => {
    for (let i = 0; i < 50; i++) {
      expect(generateCodeVerifier(128)).toMatch(CHARSET_PATTERN);
    }
  });

  it('returns a different verifier on each call', () => {
    expect(generateCodeVerifier()).not.toBe(generateCodeVerifier());
  });
});

describe('generateCodeChallenge', () => {
  it('matches the RFC 7636 Appendix B known vector', async () => {
    const challenge = await generateCodeChallenge(
      'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    );
    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});
