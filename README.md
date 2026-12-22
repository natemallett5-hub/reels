# NM Creatives reels

Instagram Reels for [NM Creatives](https://nmcreatives.com): short, informative videos for small business owners, plus weekly tech updates.

Every reel is **9:16, 1080x1920, 60fps**, H.264 + AAC, about 20 to 34 seconds, with a voiceover, word-by-word captions, a soft music bed and sound effects, mixed to -14 LUFS (Instagram's level).

## What's in a reel folder

```
reels/001-homepage-checklist/
  reel.json      the script and scene layout (edit this to change a reel)
  reel.mp4       the finished video, ready to upload
  cover.png      1080x1920 cover, text kept inside the centre 3:4 area for the grid
  caption.md     caption, hashtags, pinned comment, sources (tech updates) and script
  voiceover.wav  the voice on its own, in case you want to re-edit
```

## The batch so far

| # | Reel | Type | Length |
|---|------|------|--------|
| 001 | 5 things your homepage needs | Website tip (checklist) | 22.6s |
| 002 | Update your Google Business Profile before Christmas | Local tip (checklist) | 22.2s |
| 003 | How much does a website cost? (real NM prices) | Client question | 23.7s |
| 004 | 2 website myths costing you customers | Myth vs truth | 20.7s |
| 005 | 3 signs your brand is costing you customers | 3 signs + fixes | 26.7s |
| 006 | Scam alert: fake IT support calls on Teams | Tech update | 33.9s |
| 007 | Google's December updates, what it means for you | Tech update | 26.0s |
| 008 | 4 cyber checks before you close for Christmas | Tech update | 23.0s |
| 009 | 3 mistakes killing your website traffic | Website tip (3 mistakes) | 30.5s |
| 010 | What you get in a $500 website | Client question | 25.8s |
| 011 | 5 things to fill in on your Google Business Profile | Local tip | 24.5s |
| 012 | What's in a brand pack? | Client question | 23.8s |
| 013 | Rewrite your About page in 3 steps | Copy tip | 19.4s |
| 014 | Do this, not that: your website's first words | Do this, not that | 19.0s |
| 015 | What is SEO? | Jargon buster | 23.1s |
| 016 | Google now shows your AI search clicks | Tech update | 25.7s |

See [CONTENT_PLAN.md](CONTENT_PLAN.md) for what comes next.

## Making a new reel

1. Copy a folder in `reels/`, rename it (`009-your-topic`) and edit `reel.json`.
2. Run `engine/build.sh reels/009-your-topic` (or `engine/build.sh all`).

First time on a machine: `engine/setup.sh`.

### reel.json in short

- `accent`: `sky`, `mint` or `coral` (coral for warnings and scams).
- `series`: the small label top right, e.g. `WEBSITE TIPS`, `TECH UPDATE`.
- `scenes`: played in order. Each scene has `lines`, the sentences the voice reads. A line can be a plain string or `{"show": "...", "say": "...", "tone": "mint"}` where `say` is how it's pronounced (e.g. "N M Creatives dot com") and `tone` colours the caption highlight.

Scene types:

| type | use | key fields |
|------|-----|-----------|
| `hook` | first scene, text on screen from frame one | `kicker`, `headline` (lines of `[text, colour]`), `sub`, `visual` (`closed`, `price`, `alert`, `call`, `search`, `shield`), `live` |
| `checklist` | items tick off as they're read | `label`, `items`, `tone`, `foot` |
| `point` | numbered mistake/sign with its fix | `num`, `label`, `title`, `problem`, `fix` (fix appears on the last line) |
| `compare` | myth vs truth, don't vs do | `a: {label, text}`, `b: {label, text}` |
| `rows` | prices or options with a value on the right | `label`, `rows: [{label, detail, value}]` |
| `news` | tech update headline with facts | `source`, `date`, `headline`, `facts: [{text, at}]`, `foot` |
| `outro` | logo, call to action, follow | `cta`, `url`, `tagline`, `followAt` |

## How it's built

- `engine/voice.py`: Kokoro TTS, voice **am_adam** ("Deep Voice B"), one sentence at a time with small pauses and slight speed changes so it sounds less robotic, then light EQ and compression. Writes the line and word timings used for the captions.
- `engine/render.mjs`: draws every frame with `@napi-rs/canvas` (Poppins font, NM navy palette, Blue Mountains ridgelines) and pipes them into ffmpeg.
- `engine/mix.py`: synthesises the music bed and sound effects, ducks the music under the voice, and normalises to -14 LUFS.

Rules for content: no made-up statistics or results, no fake client stories, and every tech-update fact is checked against the official source listed in that reel's `caption.md`. NM Creatives no longer runs Meta Ads, so it isn't promoted.
