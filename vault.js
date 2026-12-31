// Encryption for the records file: PBKDF2-SHA-256 turns the password into a key, AES-256-GCM encrypts and detects changes.
(function (root) {
  const ITER = 600000, enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = u => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
  const un = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function key(password, salt, iterations) {
    const raw = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function lock(records, password) {
    if (password.length < 16) throw new Error('Password too short');
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(password, salt, ITER), enc.encode(JSON.stringify(records)));
    return { encrypted: 1, iterations: ITER, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) };
  }
  async function unlock(file, password) {
    const k = await key(password, un(file.salt), file.iterations);
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un(file.iv) }, k, un(file.data))));
  }
  // 16 characters from 32 symbols = 80 random bits
  function password() {
    const a = 'abcdefghjkmnpqrstuvwxyz23456789+';
    return [...crypto.getRandomValues(new Uint8Array(16))].map((x, i) => (i && i % 4 === 0 ? '-' : '') + a[x & 31]).join('');
  }
  root.Vault = { lock, unlock, password };
})(typeof window !== 'undefined' ? window : globalThis);
