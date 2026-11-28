#!/usr/bin/env node
// Builds qrcodes.pdf: one row per track, a 10 cm x 10 cm QR code of its link
// on the left and its details on the right, two tracks per A4 page.
//
// Reads links.json (from scripts/generate.mjs), and manifest.json + keys.json
// to decrypt each track's title. The PDF contains the keys: it is gitignored.
//
// Usage: node scripts/qrcodes.mjs   (or: npm run qrcodes)

import { readFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { webcrypto as crypto } from 'node:crypto';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';

const OUT = 'qrcodes.pdf';
const cm = 72 / 2.54;                  // PDF points per centimetre
const PAGE = { w: 21 * cm, h: 29.7 * cm };
const QR = 10 * cm;                     // QR code size (modules only; the page margin is the quiet zone)
const LEFT = 1.5 * cm;
const GAP = 1 * cm;
const TEXT_X = LEFT + QR + GAP;
const TEXT_W = PAGE.w - TEXT_X - 1.2 * cm;
const ROWS = [2.6 * cm, 16.4 * cm];     // top of each row on the page

const readJson = async p => {
  try { return JSON.parse(await readFile(p, 'utf8')); }
  catch { console.error(`Cannot read ${p}. Run "node scripts/generate.mjs" first.`); process.exit(1); }
};
const links = await readJson('links.json');
const manifest = await readJson('manifest.json');
const keys = await readJson('keys.json');

async function decryptMeta(id) {
  const key = await crypto.subtle.importKey('raw', Buffer.from(keys[id], 'base64url'), 'AES-GCM', false, ['decrypt']);
  const data = Buffer.from(manifest[id].meta, 'base64');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, key, data.subarray(12));
  return JSON.parse(new TextDecoder().decode(plain));
}

// Draw the QR code as vector squares so it prints sharp at exactly 10 cm.
function drawQr(doc, text, x, y, size) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  const s = size / n;
  doc.save().fillColor('black');
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (modules.get(r, c)) doc.rect(x + c * s, y + r * s, s + 0.01, s + 0.01);
  doc.fill().restore();
  return n;
}

const ids = Object.keys(links).filter(id => manifest[id] && keys[id]);
if (!ids.length) { console.error('No tracks found in links.json.'); process.exit(1); }

const doc = new PDFDocument({ size: [PAGE.w, PAGE.h], margin: 0, info: { Title: 'Noël à Bourdeilles · QR codes' } });
doc.pipe(createWriteStream(OUT));

for (const [i, id] of ids.entries()) {
  const row = i % ROWS.length;
  if (i > 0 && row === 0) doc.addPage();
  const y = ROWS[row];
  const url = links[id];
  const meta = await decryptMeta(id);
  const n = drawQr(doc, url, LEFT, y, QR);

  // Details on the right.
  let ty = y + 0.2 * cm;
  doc.fillColor('#8B1E2D').font('Helvetica').fontSize(10)
     .text('Noël à Bourdeilles', TEXT_X, ty, { width: TEXT_W });
  ty = doc.y + 0.3 * cm;
  doc.fillColor('black').font('Helvetica-Bold').fontSize(24)
     .text(meta.title, TEXT_X, ty, { width: TEXT_W });
  ty = doc.y + 0.5 * cm;

  const field = (label, value, font = 'Helvetica', size = 10) => {
    doc.fillColor('#666').font('Helvetica').fontSize(8).text(label.toUpperCase(), TEXT_X, ty, { width: TEXT_W, characterSpacing: 0.5 });
    doc.fillColor('black').font(font).fontSize(size).text(value, TEXT_X, doc.y + 2, { width: TEXT_W });
    ty = doc.y + 0.35 * cm;
  };
  field('Identifiant', id);
  field('Image', meta.imageType);
  field('Audio', meta.audioType);
  field('QR code', `${n} x ${n} modules · 10 x 10 cm`);
  field('Lien', url, 'Courier', 8);

  // Light cut line between the two rows.
  if (row === 0 && i < ids.length - 1) {
    const cy = (ROWS[0] + QR + ROWS[1]) / 2;
    doc.save().strokeColor('#bbb').lineWidth(0.5).dash(4, { space: 4 })
       .moveTo(1 * cm, cy).lineTo(PAGE.w - 1 * cm, cy).stroke().undash().restore();
  }
}

doc.end();
console.log(`Wrote ${OUT}: ${ids.length} QR code(s) on ${Math.ceil(ids.length / ROWS.length)} page(s).`);
