// 쪽지 블라인드 (V8): ||내용|| 으로 감싼 부분만 암호화
// - 보안 영역에 "가림 키" 한 쌍(ECDH P-256)을 둔다. 공개키는 메타에 평문으로(잠겨 있어도 암호화 가능),
//   개인키는 보안 영역 데이터 키(DEK)로 암호화해 메타에 둔다(푸는 것은 보안 영역을 열었을 때만)
// - 암호화: 매번 새 임시 키쌍 → ECDH로 AES-GCM 키 → 암호문. 본문에는 ||!키ID.암호문|| 으로 남는다
// - 키는 기기마다 따로 만들어져도 메타 동기화 때 목록을 합쳐(unionKeys) 어느 암호문도 잃지 않는다
import { b64, unb64 } from './vcrypto.js';
import * as Vault from './vault.js';
import { V } from './vault.js';

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
const ID_CHARS = '23456789abcdefghjkmnpqrstuvwxyz';
const rand = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const b64u = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return unb64(t + '='.repeat((4 - (t.length % 4)) % 4)); };

// 다른 기기에서 아직 암호화하지 못한 부분을 동기화할 때 넣는 자리 표시 (이 내용은 암호화하지 않는다)
export const WAIT = '(암호화 대기)';

// ---------- 본문 나누기 ----------
// 쪽지 본문(또는 한 줄)을 조각으로 나눈다
//  { type: 'text', text } | { type: 'tok', tok } (암호문) | { type: 'ph', n } (편집 중 자리 표시 ||🔒n||)
//  | { type: 'pend', inner } (아직 암호화 안 된 ||내용||) | { type: 'wait' } (다른 기기 암호화 대기)
// 암호문·자리 표시를 먼저 떼어 내고, 그 사이 글에서만 ||…|| 짝을 찾는다 (짝이 암호문을 넘어 이어지지 않도록)
const FIXED_RE = /\|\|(?:!([a-z2-9]{6}\.[A-Za-z0-9_-]{20,})|🔒(\d+))\|\|/g;
const PEND_RE = /\|\|([^|\n]+?)\|\|/g;
export function scan(str) {
  const out = [];
  const pushText = (s, base) => {
    let last = 0, m;
    PEND_RE.lastIndex = 0;
    while ((m = PEND_RE.exec(s))) {
      if (m.index > last) out.push({ type: 'text', text: s.slice(last, m.index), start: base + last, end: base + m.index });
      const part = m[1] === WAIT ? { type: 'wait' } : { type: 'pend', inner: m[1] };
      out.push({ ...part, start: base + m.index, end: base + m.index + m[0].length });
      last = m.index + m[0].length;
    }
    if (last < s.length) out.push({ type: 'text', text: s.slice(last), start: base + last, end: base + s.length });
  };
  let last = 0, m;
  FIXED_RE.lastIndex = 0;
  while ((m = FIXED_RE.exec(str))) {
    if (m.index > last) pushText(str.slice(last, m.index), last);
    out.push(m[1] ? { type: 'tok', tok: m[1], start: m.index, end: m.index + m[0].length } : { type: 'ph', n: +m[2], start: m.index, end: m.index + m[0].length });
    last = m.index + m[0].length;
  }
  if (last < str.length) pushText(str.slice(last), last);
  return out;
}
export const hasPending = str => scan(str).some(p => p.type === 'pend');
// 동기화·백업용: 아직 암호화 안 된 부분은 평문 대신 자리 표시로 (끝나지 않은 ||… 도 그 줄 끝까지 가린다)
export function redact(body) {
  return String(body || '').split('\n').map(line => scan(line).map(p => {
    if (p.type === 'pend' || p.type === 'wait') return `||${WAIT}||`;
    // 짝이 없는 || 뒤(입력 중인 비밀일 수 있음)는 그 조각 끝까지 가린다
    if (p.type === 'text' && p.text.includes('||')) return p.text.slice(0, p.text.indexOf('||')) + `||${WAIT}||`;
    return line.slice(p.start, p.end);
  }).join('')).join('\n');
}
// 평문(미리보기·검색·작업 이력 초안)용: 가린 부분은 [가림] 또는 풀어 둔 값
export function plainOf(str, { reveal = false } = {}) {
  return scan(String(str || '')).map(p => {
    if (p.type === 'text') return p.text;
    if (reveal && p.type === 'tok' && cache.has(p.tok)) return cache.get(p.tok);
    return '[가림]';
  }).join('');
}

// ---------- 키 ----------
const keys = () => (Array.isArray(V.meta?.blind_keys) ? V.meta.blind_keys : []);
export const canEncrypt = () => keys().length > 0;
export const canDecrypt = () => V.unlocked && !!V.dek;
const kid = () => Array.from(rand(6), b => ID_CHARS[b % ID_CHARS.length]).join('');
// 보안 영역이 열려 있고 가림 키가 없으면 만든다 (메타가 바뀌어 동기화로 다른 기기에 전해진다)
export async function ensureKey() {
  if (canEncrypt() || !V.unlocked || !V.dek || !V.meta) return false;
  const kp = await subtle.generateKey(CURVE, true, ['deriveKey']);
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const pk8 = new Uint8Array(await subtle.exportKey('pkcs8', kp.privateKey));
  const id = kid(), iv = rand(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('tm2-blind-priv:' + id) }, V.dek, pk8);
  pk8.fill(0);
  const k = { kid: id, pub: b64(pub), priv: { iv: b64(iv), ct: b64(new Uint8Array(ct)) }, created_at: new Date().toISOString() };
  if (canEncrypt()) return false; // 그 사이 동기화로 키가 들어왔으면 그것을 쓴다
  await Vault.adoptMeta({ ...V.meta, updated_at: new Date().toISOString(), blind_keys: [...keys(), k] });
  return true;
}
// 두 메타의 가림 키 목록 합치기: base에 없는 other의 키를 더한다. 바뀐 것이 없으면 base 그대로
export function unionKeys(base, other) {
  if (!base || !other || base.vault_id !== other.vault_id) return base;
  const have = new Set((base.blind_keys || []).map(k => k.kid));
  const add = (other.blind_keys || []).filter(k => k && k.kid && !have.has(k.kid));
  if (!add.length) return base;
  return { ...base, blind_keys: [...(base.blind_keys || []), ...add].sort((a, b) => (a.created_at < b.created_at ? -1 : 1)) };
}

// ---------- 암호화·복호화 ----------
export async function encrypt(text) {
  const all = keys();
  const k = all[all.length - 1];
  if (!k) throw new Error('no-key');
  const pub = await subtle.importKey('raw', unb64(k.pub), CURVE, false, []);
  const eph = await subtle.generateKey(CURVE, true, ['deriveKey']);
  const aes = await subtle.deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const epk = new Uint8Array(await subtle.exportKey('raw', eph.publicKey)); // 65바이트
  const iv = rand(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('tm2-blind:' + k.kid) }, aes, enc.encode(text)));
  const payload = new Uint8Array(epk.length + iv.length + ct.length);
  payload.set(epk, 0); payload.set(iv, epk.length); payload.set(ct, epk.length + iv.length);
  const tok = `${k.kid}.${b64u(payload)}`;
  if (canDecrypt()) cache.set(tok, text); // 열려 있는 동안 직접 쓴 값은 바로 다시 볼 수 있게
  return tok;
}
const cache = new Map(); // 암호문 → 평문 (보안 영역이 열려 있는 동안만)
const privs = new Map(); // 키ID → 개인키
export const cached = tok => (cache.has(tok) ? cache.get(tok) : null);
async function privOf(id) {
  if (privs.has(id)) return privs.get(id);
  const k = keys().find(x => x.kid === id);
  if (!k) throw new Error('unknown-key');
  const pk8 = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(k.priv.iv), additionalData: enc.encode('tm2-blind-priv:' + id) }, V.dek, unb64(k.priv.ct));
  const key = await subtle.importKey('pkcs8', pk8, CURVE, false, ['deriveKey']);
  privs.set(id, key);
  return key;
}
export async function decrypt(tok) {
  if (cache.has(tok)) return cache.get(tok);
  if (!canDecrypt()) throw new Error('locked');
  const [id, data] = tok.split('.');
  const raw = unb64u(data);
  const epk = await subtle.importKey('raw', raw.slice(0, 65), CURVE, false, []);
  const aes = await subtle.deriveKey({ name: 'ECDH', public: epk }, await privOf(id), { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(65, 77), additionalData: enc.encode('tm2-blind:' + id) }, aes, raw.slice(77));
  const text = dec.decode(pt);
  cache.set(tok, text);
  return text;
}
// 본문의 ||내용||(암호화 대기)을 모두 암호화한다. { body, changed }
export async function encryptBody(body) {
  if (!canEncrypt() || !hasPending(body)) return { body, changed: false };
  const lines = String(body).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const parts = scan(lines[i]);
    if (!parts.some(p => p.type === 'pend')) continue;
    const out = [];
    for (const p of parts) out.push(p.type === 'pend' ? `||!${await encrypt(p.inner)}||` : lines[i].slice(p.start, p.end));
    lines[i] = out.join('');
  }
  return { body: lines.join('\n'), changed: true };
}

// 보안 영역을 잠그면 풀어 둔 값과 개인키를 모두 버린다
Vault.onVaultChange(what => { if (what === 'lock') { cache.clear(); privs.clear(); } });
