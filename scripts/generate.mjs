#!/usr/bin/env node
// Encrypts every track in raw_data/ with AES-256-GCM, rebuilds assets/ and
// manifest.json, and prints the link to share for each track.
//
// A track is an image + an audio file sharing the same name, e.g.
// raw_data/sylvie.jpg + raw_data/sylvie.mp3 -> id "sylvie", title "Sylvie".
//
// Titles come from titles.json (gitignored), one per id, e.g.
// { "abbe-miane": "Abbé Christian Miane" }. Tracks missing from it are added
// with the id capitalised as title, ready to edit. Editing a title and
// re-running updates the manifest with the same key, so the link stays the same.
//
// Keys live in keys.json (gitignored), one per id. Full links for every track
// are written to links.json (gitignored too, as it contains the keys), using
// the domain in CNAME, or the github.io address if there is no CNAME.
//
// Usage: node scripts/generate.mjs              encrypt only tracks not done yet
//                                               (no key, no manifest entry or
//                                               missing files); others untouched
//        node scripts/generate.mjs --force-all  rotate: new keys for every track,
//                                               re-encrypt everything. All links
//                                               shared before stop working.

import { readFile, writeFile, readdir, rm, mkdir, access } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';
import { extname, basename, join } from 'node:path';
import { execSync } from 'node:child_process';

const SRC = 'raw_data';
const OUT = 'assets';
const KEYS = 'keys.json';
const MANIFEST = 'manifest.json';
const LINKS = 'links.json';
const TITLES = 'titles.json';
const forceAll = process.argv.includes('--force-all');

// Detect the real format from the file's first bytes (sylvie.mp3 is actually M4A).
function mimeOf(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buf.subarray(4, 8).toString() === 'ftyp') return 'audio/mp4';
  if (buf.subarray(0, 3).toString() === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (buf.subarray(0, 4).toString() === 'OggS') return 'audio/ogg';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WAVE') return 'audio/wav';
  return null;
}

// Output format: 12-byte random IV followed by the ciphertext (with GCM tag).
async function encrypt(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv); out.set(ct, iv.length);
  return out;
}

// Group raw_data/ files by name, sorted into image and audio by content.
const tracks = {};
for (const file of (await readdir(SRC)).sort()) {
  const id = basename(file, extname(file));
  const path = join(SRC, file);
  const bytes = await readFile(path);
  const type = mimeOf(bytes);
  if (!type) { console.warn(`Skipped ${path}: unrecognised format.`); continue; }
  if (!/^[A-Za-z0-9_-]+$/.test(id)) { console.warn(`Skipped ${path}: name may only use letters, digits, - and _.`); continue; }
  const kind = type.startsWith('image/') ? 'image' : 'audio';
  (tracks[id] ??= {})[kind] = { bytes, type };
}

let keys = {};
let manifest = {};
let titles = {};
try { titles = JSON.parse(await readFile(TITLES, 'utf8')); } catch {}
if (forceAll) {
  await rm(OUT, { recursive: true, force: true });
} else {
  try { keys = JSON.parse(await readFile(KEYS, 'utf8')); } catch {}
  try { manifest = JSON.parse(await readFile(MANIFEST, 'utf8')); } catch {}
}
await mkdir(OUT, { recursive: true });
const exists = p => access(p).then(() => true, () => false);
const links = [];
const newIds = [];
const retitled = [];
let skipped = 0;

async function decryptMeta(key, b64) {
  const buf = Buffer.from(b64, 'base64');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12) }, key, buf.subarray(12));
  return JSON.parse(new TextDecoder().decode(pt));
}

for (const [id, t] of Object.entries(tracks)) {
  if (!t.image || !t.audio) { console.warn(`Skipped ${id}: needs both an image and an audio file.`); continue; }
  const title = (titles[id] ??= id.charAt(0).toUpperCase() + id.slice(1));
  const metaObj = { title, imageType: t.image.type, audioType: t.audio.type };
  const meta = new TextEncoder().encode(JSON.stringify(metaObj));
  const m = manifest[id];
  const key = keys[id]
    ? await crypto.subtle.importKey('raw', Buffer.from(keys[id], 'base64url'), 'AES-GCM', true, ['encrypt', 'decrypt'])
    : await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  if (!forceAll && keys[id] && m && await exists(m.image) && await exists(m.audio)) {
    // Already encrypted: only refresh the title if it changed in titles.json.
    const old = await decryptMeta(key, m.meta).catch(() => null);
    if (old && old.title !== title) {
      m.meta = Buffer.from(await encrypt(key, new TextEncoder().encode(JSON.stringify({ ...old, title })))).toString('base64');
      retitled.push(id);
    } else skipped++;
    continue;
  }

  const entry = {
    meta: Buffer.from(await encrypt(key, meta)).toString('base64'),
    image: `${OUT}/${id}.image.enc`,
    audio: `${OUT}/${id}.audio.enc`,
  };
  await writeFile(entry.image, await encrypt(key, t.image.bytes));
  await writeFile(entry.audio, await encrypt(key, t.audio.bytes));
  manifest[id] = entry;

  const raw = Buffer.from(await crypto.subtle.exportKey('raw', key)).toString('base64url');
  keys[id] = raw;
  links.push(id);
  newIds.push(id);
}

await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
await writeFile(KEYS, JSON.stringify(keys, null, 2) + '\n');
await writeFile(TITLES, JSON.stringify(Object.fromEntries(Object.entries(titles).sort()), null, 2) + '\n');
// Site address: custom domain from CNAME, else https://<user>.github.io/<repo>/.
async function siteUrl() {
  try {
    const domain = (await readFile('CNAME', 'utf8')).trim();
    if (domain) return `https://${domain}/`;
  } catch {}
  try {
    const remote = execSync('git remote get-url origin', { encoding: 'utf8' }).trim();
    const [, user, repo] = remote.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/);
    return `https://${user.toLowerCase()}.github.io/${repo}/`;
  } catch {}
  return '';
}

const base = await siteUrl();
const all = Object.fromEntries(Object.keys(manifest).filter(id => keys[id]).sort()
  .map(id => [id, `${base}?t=${id}#${keys[id]}`]));
await writeFile(LINKS, JSON.stringify(all, null, 2) + '\n');

console.log(`Encrypted ${links.length} track(s)` + (forceAll ? ' with new keys. Old links no longer work.' : `, skipped ${skipped} already done.`));
for (const id of newIds) console.log(`  ${id.padEnd(12)} ${all[id]}`);
if (retitled.length) console.log(`Updated the title of ${retitled.join(', ')} (links unchanged).`);
console.log(`All ${Object.keys(all).length} link(s) written to ${LINKS}.`);
