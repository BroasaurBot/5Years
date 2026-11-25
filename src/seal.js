// AES-GCM for the two fields that hold a person's own words. The user id and
// field name travel as additional data, so a ciphertext lifted from one row
// cannot be replayed onto another.
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const b64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const fromB64url = (text) => {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

export function createSealer(base64Key) {
  let raw;
  try {
    raw = Uint8Array.from(atob(typeof base64Key === 'string' ? base64Key : ''), (c) => c.charCodeAt(0));
  } catch {
    throw new Error('no-key');
  }
  if (raw.length !== 32) throw new Error('no-key');

  let imported;
  const key = () => (imported ??= crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));

  return {
    async seal(text, aad) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
        await key(),
        encoder.encode(String(text)),
      );
      return `v1.${b64url(iv)}.${b64url(new Uint8Array(encrypted))}`;
    },

    async open(payload, aad) {
      if (payload === '') return '';
      const parts = String(payload).split('.');
      if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('sealed');
      try {
        const plain = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: fromB64url(parts[1]), additionalData: encoder.encode(aad) },
          await key(),
          fromB64url(parts[2]),
        );
        return decoder.decode(plain);
      } catch {
        throw new Error('sealed');
      }
    },
  };
}
