# Gondola Lyrics Kit for Node

A Node.js toolkit for detecting, parsing, validating, transforming, and generating lyrics.

## Installation

```bash
npm install @gondola-lyrics/kit
```

Requires Node.js `>=22.12.0`. `@gondola-lyrics/model` is a peer dependency; install it alongside this package if your package manager does not install peer dependencies automatically.

## Supported Formats

| Format | Extensions                | Parse | Generate | Line timing | Word timing | Annotations | Metadata |
| ------ | ------------------------- | ----- | -------- | ----------- | ----------- | ----------- | -------- |
| LRC    | `.lrc`, `.elrc`, `.eslrc` | ✅    | ✅       | ✅          | ✅          | ✅          | ✅       |
| SPL    | `.lrc`                    | ✅    | —        | ✅          | ✅          | ✅          | ✅       |
| QRC    | `.qrc`                    | ✅    | —        | ✅          | ✅          | ✅          | ✅       |
| KRC    | `.krc`                    | ✅    | —        | ✅          | ✅          | ✅          | ✅       |
| KWRC   | `.lrc`, `.txt`            | ✅    | —        | ✅          | ✅          | ✅          | ✅       |
| YRC    | `.yrc`                    | ✅    | —        | ✅          | ✅          | ✅          | ✅       |
| TTML   | `.ttml`                   | ✅    | ✅       | ✅          | ✅          | ✅          | ✅       |

- **QRC** accepts plaintext or QRC XML.
- **KRC** requires decrypted plaintext.
- **KWRC** requires decoded plaintext (`KWRC` is this kit's name for decoded Kuwo lyrics, commonly saved with `.lrc` or `.txt` extensions).
- **Annotations**: `LRC`, `QRC`, and `YRC` accept either a primary string or `{ original, translations?, romans? }` to attach separate tracks by timestamp; `KRC`, `KWRC`, and `TTML` read embedded annotations directly from the primary source.

## Supported Transforms

| Transform                 | Purpose                                                   |
| ------------------------- | --------------------------------------------------------- |
| `extractAgents`           | Extract colon-prefixed performer names into `agents`      |
| `extractCredits`          | Extract credit lines and unknown tags into `meta.credits` |
| `extractBackgroundLines`  | Move bracketed background vocals into line `backgrounds`  |
| `stripBackgroundBrackets` | Strip outer wrapping brackets from background vocals      |
| `deriveWordEmphasis`      | Mark words exceeding a duration threshold as emphasized   |
| `insertInstrumentalLines` | Insert instrumental lines into uncovered timeline gaps    |
| `insertSpacesInLines`     | Normalize spacing around CJK, Latin, digits, and symbols  |
| `removeNonLyricLines`     | Filter non-lyric notices and first-line song information  |

All transforms are immutable: they return the input `EnrichedLyric` unchanged when nothing updates, or a new copy sharing unchanged nodes. Rule constants (`InsertSpacesRules`, `NON_LYRIC_CATEGORIES`, and `DEFAULT_CREDIT_NAME_SEPARATORS`) are also exported alongside the transform functions.

## Usage

> [!IMPORTANT]
> This package is ESM-only.
> In `tsconfig.json`, use `module: "node20"`, `module: "nodenext"`, or `moduleResolution: "bundler"`.

Parsing produces a canonical `EnrichedLyric` along with its validation diagnostics, ready to pass straight to a player.

### Parse

`parse` detects the format from the primary lyric text and returns `null` when the input is unrecognized. Format-specific parsers such as `parseLrc` never return `null`; an unreadable input still yields a result with `lyric.status === EnrichedLyricStatus.INVALID`.

```ts
import { EnrichedLyricStatus } from '@gondola-lyrics/model'
import { parse, parseLrc } from '@gondola-lyrics/kit'

const content = '[00:01.00]Like the first time tangled by the fishing line'
const parsed = parse(content)

parsed?.lyric.format // => 'lrc'
parsed?.lyric.lines[0]?.time?.start // => 1000
parsed?.diagnostics // => []

parseLrc('no timestamps here').lyric.status // => EnrichedLyricStatus.INVALID
```

For formats with separate track files (`LRC`, `QRC`, and `YRC`), pass `{ original, translations?, romans? }` to attach translations and romanizations by timestamp. Exact timestamp matches are assigned before fuzzy ones; remaining rows attach to the nearest unclaimed line within `annotationTolerance` (in milliseconds), and unmatched rows are dropped.

```ts
import { parseLrc } from '@gondola-lyrics/kit'

const annotated = parseLrc({
  original: `[00:01.00]Like the first time
[00:03.00]tangled by the line`,
  translations: `[00:01.00]就像第一次
[00:03.00]被渔线缠住那样`,
  romans: `[00:01.00]raiku za fasuto taimu
[00:03.00]tanguru do bai za rain`,
})

annotated.lyric.lines[0]?.annotation?.translations[0]?.text // => '就像第一次'
annotated.lyric.lines[0]?.annotation?.romans[0]?.content?.text // => 'raiku za fasuto taimu'

const drifted = {
  original: `[00:01.00]Like the first time
[00:03.00]tangled by the line`,
  translations: `[00:01.30]就像第一次
[00:03.20]被渔线缠住那样`,
}

parseLrc(drifted).lyric.lines[0]?.annotation // => undefined
parseLrc(drifted, { annotationTolerance: 500 }).lyric.lines[0]?.annotation?.translations[0]?.text // => '就像第一次'
```

### Generate

Unlike `parse`, `generate` requires an explicit target format (`'lrc'` or `'ttml'`), allowing conversion across formats. `generateLrc` and `generateTtml` invoke each writer directly without format dispatch.

For `'lrc'`, generation returns separate track fields (`{ original, translations?, romans? }`) so the output can be parsed back directly. For `'ttml'`, it returns a single TTML XML string.

```ts
import { generate, generateLrc, parseLrc } from '@gondola-lyrics/kit'

const { lyric } = parseLrc('[00:01.00]Like the first time')
const output = generate(lyric, 'lrc')
if (output) {
  parseLrc(output)
}

const direct = generateLrc(lyric)
parseLrc(direct)
```

Neither LRC nor either TTML profile (`amll` or `itunes`) stores romanization scheme labels, so export cannot disambiguate multiple schemes for the same language on its own. Scheme matching ignores ASCII case:

- Omit `romanScheme` to export unambiguous schemes; if any language uses multiple schemes across exported lines or TTML backgrounds, generation throws.
- Pass a scheme name to select that scheme, or `''` to select only entries without a scheme label.
- Entries that do not match the selected scheme are omitted from the output, while the source `EnrichedLyric` retains all schemes.

```ts
generate(lyric, 'lrc', { romanScheme: 'hepburn' })
generate(lyric, 'ttml', { profile: 'itunes', romanScheme: 'hepburn' })
```

### Detect

`detectFormat` inspects only the primary lyric text and reports whether the syntax is recognizable, not whether the content is valid. A recognized input can still parse into an `EnrichedLyric` with `INVALID` status.

```ts
import { detectFormat } from '@gondola-lyrics/kit'

detectFormat('[00:01.00]Like the first time') // => 'lrc'
detectFormat('plain text without timestamps') // => undefined
```

### Transforms

All transforms take an `EnrichedLyric` and return an `EnrichedLyric`, so they compose sequentially after parsing or before generation:

```ts
import { InsertSpacesRules, extractCredits, insertInstrumentalLines, insertSpacesInLines, parseLrc, removeNonLyricLines } from '@gondola-lyrics/kit'

const { lyric } = parseLrc('[00:01.00]Lyricist: Alice\n[00:10.00]Hello世界')

const cleaned = removeNonLyricLines(extractCredits(lyric, { removeSourceLines: true }))
const spaced = insertSpacesInLines(cleaned, { rules: [InsertSpacesRules.CJK_ENGLISH] })
const ready = insertInstrumentalLines(spaced, { minIntroDuration: 5000 })

ready.meta?.credits[0]?.names[0]?.text // => 'Alice'
ready.lines[1]?.content?.text // => 'Hello 世界'
```

### Validation

Parsers do not invent custom diagnostics. Every parser canonicalizes the lyric first and returns the exact diagnostics produced by `validateEnrichedLyric` from `@gondola-lyrics/model`, so `diagnostics` deep-equals `validateEnrichedLyric(lyric)`.

```ts
import { validateEnrichedLyric } from '@gondola-lyrics/model'
import { parseLrc } from '@gondola-lyrics/kit'

import assert from 'node:assert/strict'

const { lyric, diagnostics } = parseLrc('[00:01.00]Like the first time')
assert.deepEqual(diagnostics, validateEnrichedLyric(lyric))
```

### Package Entries

| Import                          | Contains                       |
| ------------------------------- | ------------------------------ |
| `@gondola-lyrics/kit`           | Everything                     |
| `@gondola-lyrics/kit/parser`    | Detection, parsing, transforms |
| `@gondola-lyrics/kit/generator` | Generation                     |

## Commands

**Build**

```bash
npm run build
```

**Check**

```bash
npm run check
```

**Format**

```bash
npm run format
```

**Test**

```bash
npm run test
```

## License

[MIT](./LICENSE)
