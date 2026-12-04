# Noël à Bourdeilles

A small static page that plays one audio track with its photo, hosted on GitHub Pages:
https://noelbourdeilles.martingrogan.org/ (custom domain set in `CNAME`)

Each track is encrypted. Only someone with the track's link can see the photo and title or play the audio. The key is the part of the link after `#`, which browsers never send to the server.

```
https://noelbourdeilles.martingrogan.org/?t=<id>#<key>
```

## Adding a track

1. Put the photo and the audio in `raw_data/` with the **same file name**. That name becomes the track's id (the `?t=` part of the link):

   ```
   raw_data/jean.jpg
   raw_data/jean.mp3
   ```

   - Title: set in `titles.json` (see below). By default, the file name with a capital first letter (`jean` → "Jean").
   - Names may only use letters, digits, `-` and `_` (no spaces or accents).
   - Images: JPEG, PNG or WebP. Audio: MP3, M4A/AAC, OGG or WAV. The format is read from the file content, so a wrong extension doesn't matter.

2. Encrypt it:

   ```
   node scripts/generate.mjs
   ```

   This only encrypts tracks that aren't done yet, prints their links, and writes the links of all tracks to `links.json`:

   ```
   Encrypted 1 track(s), skipped 1 already done.
     jean         https://noelbourdeilles.martingrogan.org/?t=jean#AbC...xyz
   All 2 link(s) written to links.json.
   ```

3. Publish it:

   ```
   git add assets manifest.json
   git commit -m "Add Jean"
   git push
   ```

   GitHub Pages updates within a minute or two.

4. Share the link from `links.json`, e.g. by message or QR code.

## Titles

The title shown on the page is set per track id in `titles.json`, and can use accents, spaces and punctuation:

```json
{
  "abbe-miane": "Abbé Christian Miane",
  "julie-ete": "Julie, l'été"
}
```

New tracks are added to it automatically with the default title. To change a title, edit it and run `node scripts/generate.mjs`, then commit and push `manifest.json`. The link stays the same.

Titles are encrypted in `manifest.json`, so only someone with the link can read them. `titles.json` itself is gitignored, since it lists everyone's names in plain text.

## QR codes to print

```
npm install            # once
npm run qrcodes        # or: node scripts/qrcodes.mjs
```

This writes `qrcodes.pdf`: two tracks per A4 page, each with a 10 × 10 cm QR code of its link on the left and its details on the right (title, id, formats, link). It uses `links.json`, so run `node scripts/generate.mjs` first. Print at **100% / actual size** so the QR codes stay 10 cm. The PDF contains the keys, so it's gitignored.

## Keys

- Keys are stored in `keys.json` (one per track id). It is gitignored and is **the only copy**: back it up somewhere safe.
- `links.json` lists the full link of every track. It's rebuilt from `keys.json` on each run and is gitignored too, since the links contain the keys.
- The links use the domain in `CNAME`. Without a `CNAME` file, they use `https://<user>.github.io/<repo>/`, from the git remote.
- Links to the old `mogrogan.github.io/noel-bourdeilles/` address redirect to the custom domain, so they keep working.
- If `keys.json` is lost, the next run creates new keys and every link shared before stops working.

## Replacing a track's photo or audio

The default run skips tracks that are already done. To redo one track:

1. Replace the file in `raw_data/`.
2. Delete that track's line from `keys.json`.
3. Run `node scripts/generate.mjs`, then commit and push.

That track gets a new key, so **its link changes**. Other tracks keep theirs.

## Rotating all keys

```
node scripts/generate.mjs --force-all
```

This gives every track a new key and re-encrypts everything. **All links shared before stop working**, so re-send the new ones.

## Removing a track

Delete its files from `raw_data/`, then run `node scripts/generate.mjs --force-all`. This rotates every key. Or, to keep the other links working, remove its entry from `manifest.json` and `keys.json` and delete `assets/<id>.image.enc` and `assets/<id>.audio.enc` by hand.

## Trying it locally

```
python -m http.server 8000
```

Then open `http://localhost:8000/?t=<id>#<key>`. Opening `index.html` directly from disk doesn't work: the browser blocks reading `manifest.json`.

## Files

| Path | What it is | In git |
|---|---|---|
| `index.html` | The page: layout, player, decryption | yes |
| `manifest.json` | Per track: encrypted title and formats (`meta`), paths to encrypted files | yes |
| `assets/*.enc` | Encrypted photos and audio | yes |
| `scripts/generate.mjs` | Encrypts `raw_data/` into `assets/` and `manifest.json` | yes |
| `raw_data/` | Original photos and audio, unencrypted | **no** |
| `keys.json` | The keys | **no** |
| `titles.json` | Title of every track | **no** |
| `links.json` | Full link of every track (generated) | **no** |
| `CNAME` | Custom domain for GitHub Pages | yes |
| `scripts/qrcodes.mjs` | Builds `qrcodes.pdf` from `links.json` | yes |
| `qrcodes.pdf` | Printable QR codes (generated) | **no** |

Requires Node.js. `npm install` is only needed for the QR code PDF (`qrcode` and `pdfkit`); `generate.mjs` has no dependencies.
