// PKCE (RFC 7636) helpers: code verifier and S256 code challenge.

// RFC 7636 section 4.1 "unreserved" characters: A-Z a-z 0-9 - . _ ~
const CHARSET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

// Largest multiple of CHARSET.length that fits in a byte (66 * 3 = 198).
// Bytes at or above it are discarded: `byte % 66` over all 256 values would
// favour the first 58 characters (rejection sampling avoids that bias).
const UNBIASED_LIMIT = 256 - (256 % CHARSET.length);

const MIN_LENGTH = 43;
const MAX_LENGTH = 128;

export function generateCodeVerifier(length = 64) {
  if (!Number.isInteger(length) || length < MIN_LENGTH || length > MAX_LENGTH) {
    throw new RangeError(
      `Code verifier length must be an integer between ${MIN_LENGTH} and ${MAX_LENGTH}, got ${length}`
    );
  }

  let verifier = '';
  while (verifier.length < length) {
    // Request the shortfall; rejected bytes just cost another pass.
    const bytes = crypto.getRandomValues(new Uint8Array(length - verifier.length));
    for (const byte of bytes) {
      if (byte < UNBIASED_LIMIT) {
        verifier += CHARSET[byte % CHARSET.length];
      }
    }
  }
  return verifier;
}

export async function generateCodeChallenge(verifier) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier)
  );
  // base64url: standard base64, padding stripped, + -> - and / -> _
  let binary = '';
  for (const byte of new Uint8Array(digest)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}
