// Encryption for the records file.
// Every save creates a new records key (AES-256-GCM). Each person has a key pair: the records key is wrapped
// with their public key, and their private key is locked with their own password (PBKDF2-SHA-256).
// So one person can be added or removed without knowing anyone else's password.
(function (root) {
  const ITER = 600000, enc = new TextEncoder(), dec = new TextDecoder(), RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };
  const b64 = b => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s); };
  const un = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const rand = n => crypto.getRandomValues(new Uint8Array(n));
  async function passKey(password, salt, iterations) {
    const raw = await crypto.subtle.importKey('raw', enc.encode(password.trim().normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function person(password) {
    if (password.trim().length < 16) throw new Error('Password too short');
    const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
    const salt = rand(16), iv = rand(12), priv = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
    return { iterations: ITER, salt: b64(salt), iv: b64(iv), pub: b64(await crypto.subtle.exportKey('spki', pair.publicKey)), priv: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await passKey(password, salt, ITER), priv)) };
  }
  // people: { id: result of person() }
  async function lock(records, people) {
    const ids = Object.keys(people); if (!ids.length) throw new Error('Nobody would be able to open this file');
    const raw = rand(32), iv = rand(12), key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    const members = await Promise.all(ids.map(async id => { const { iterations, salt, iv, pub, priv } = people[id]; return { id, iterations, salt, iv, pub, priv, key: b64(await crypto.subtle.encrypt(RSA, await crypto.subtle.importKey('spki', un(pub), RSA, false, ['encrypt']), raw)) }; }));
    return { encrypted: 2, members, iv: b64(iv), data: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(records)))) };
  }
  async function unlock(file, password) {
    const mine = await Promise.any(file.members.map(async m => ({ m, priv: await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un(m.iv) }, await passKey(password, un(m.salt), m.iterations), un(m.priv)) })));
    const raw = await crypto.subtle.decrypt(RSA, await crypto.subtle.importKey('pkcs8', mine.priv, RSA, false, ['decrypt']), un(mine.m.key));
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const records = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un(file.iv) }, key, un(file.data))));
    return { records, id: mine.m.id, people: Object.fromEntries(file.members.map(({ id, key, ...p }) => [id, p])) };
  }
  // 16 characters from 32 symbols = 80 random bits
  function password() { const a = 'abcdefghjkmnpqrstuvwxyz23456789+'; return [...rand(16)].map((x, i) => (i && i % 4 === 0 ? '-' : '') + a[x & 31]).join(''); }
  root.Vault = { person, lock, unlock, password };
})(typeof window !== 'undefined' ? window : globalThis);
