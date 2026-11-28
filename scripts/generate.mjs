#!/usr/bin/env node
// Encrypts every track in raw_data/ with AES-256-GCM, rebuilds assets/ and
// manifest.json, and prints the link to share for each track.
//
// A track is an image + an audio file sharing the same name, e.g.
// raw_data/sylvie.jpg + raw_data/sylvie.mp3 -> id "sylvie", title "Sylvie".
//
// Keys live in keys.json (gitignored), one per id.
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

const SRC = 'raw_data';
const OUT = 'assets';
const KEYS = 'keys.json';
const MANIFEST = 'manifest.json';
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
if (forceAll) {
  await rm(OUT, { recursive: true, force: true });
} else {
  try { keys = JSON.parse(await readFile(KEYS, 'utf8')); } catch {}
  try { manifest = JSON.parse(await readFile(MANIFEST, 'utf8')); } catch {}
}
await mkdir(OUT, { recursive: true });
const exists = p => access(p).then(() => true, () => false);
const links = [];
let skipped = 0;

for (const [id, t] of Object.entries(tracks)) {
  if (!t.image || !t.audio) { console.warn(`Skipped ${id}: needs both an image and an audio file.`); continue; }
  const m = manifest[id];
  if (!forceAll && keys[id] && m && await exists(m.image) && await exists(m.audio)) { skipped++; continue; }
  const title = id.charAt(0).toUpperCase() + id.slice(1);
  const key = keys[id]
    ? await crypto.subtle.importKey('raw', Buffer.from(keys[id], 'base64url'), 'AES-GCM', true, ['encrypt'])
    : await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const meta = new TextEncoder().encode(JSON.stringify({ title, imageType: t.image.type, audioType: t.audio.type }));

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
  links.push(`${title.padEnd(12)} ?t=${id}#${raw}`);
}

await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
await writeFile(KEYS, JSON.stringify(keys, null, 2) + '\n');
console.log(`Encrypted ${links.length} track(s)` + (forceAll ? ' with new keys. Old links no longer work.' : `, skipped ${skipped} already done.`));
if (links.length) console.log(`Links (put the site URL in front):\n\n${links.join('\n')}`);
