import type { EnrichedLine, EnrichedWord } from '@gondola-lyrics/model'
import type { LrcMetaTag, LrcParseOptions } from '../lrc'
import type { LrcContent } from '../lrc/common'
import type { ParseResult } from '../result'
import type { SplPiece } from './common'

import {
  EnrichedLyricStatus,
  TimingLevel,
  deriveEnrichedLanguageUsages,
  hasEnrichedLineWords,
  makeEnrichedLineAnnotation,
  makeEnrichedLineAnnotationTranslation,
  makeEnrichedLineContentText,
  makeEnrichedLineContentWords,
  makeEnrichedLineNormal,
  makeEnrichedLyric,
  makeEnrichedWordNormal,
  makeEnrichedWordSpace,
  makeTimeRange,
} from '@gondola-lyrics/model'

import { attachAnnotations } from '@root/utils'

import { readLrc, readLrcMetaTags } from '../lrc'
import { readLrcContent } from '../lrc/common'
import { finalizeLyric } from '../result'
import { FORMAT, isSplCompatibilityField, readSplPieces, readSplRow } from './common'

export type SplParseInput = string | LrcContent
export type SplParseOptions = LrcParseOptions

interface LineDraft {
  start: number
  end?: number
  pieces: SplPiece[]
  translations: string[]
}

const SEPARATORS = /^\p{White_Space}+$/u

const readSource = (input: string) => {
  // Source order decides which row owns a timestamp before playback order is applied.
  const originals = new Map<number, LineDraft>()
  const metaTags: LrcMetaTag[] = []
  const plain: string[] = []
  let adjacent: LineDraft[] = []
  let previous: LineDraft[] = []

  for (const raw of input.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const row = raw.trim()
    if (isSplCompatibilityField(row)) {
      continue
    }
    if (!row) {
      adjacent = []
      continue
    }
    const { body, starts, metaTags: tags } = readSplRow(row)
    if (tags.length) {
      metaTags.push(...tags)
      adjacent = []
    }

    if (!starts.length) {
      if (body) {
        plain.push(body)
        for (const line of adjacent) {
          line.translations.push(body)
        }
      }
      continue
    }

    const pieces = readSplPieces(body)
    const text = pieces.map((piece) => piece.text).join('')
    if (!text.trim()) {
      const ends = [...starts].sort((first, second) => first - second)
      for (const line of previous) {
        line.end ??= ends.find((end) => end >= line.start)
      }
      adjacent = []
      continue
    }

    adjacent = []
    const tail = pieces.at(-1)!
    const end = tail.text.trim() ? undefined : tail.start
    for (const start of starts) {
      const existing = originals.get(start)
      if (existing) {
        existing.translations.push(text)
        adjacent.push(existing)
        continue
      }
      const line: LineDraft = { start, end: end !== undefined && end >= start ? end : undefined, pieces, translations: [] }
      originals.set(start, line)
      adjacent.push(line)
    }
    previous = adjacent
  }

  return { drafts: [...originals.values()].sort((first, second) => first.start - second.start), metaTags, plain }
}

const readContent = ({ pieces, start, end }: LineDraft) => {
  const segments: { text: string; start: number; end?: number; tagged: boolean }[] = []
  let segment = { text: '', start, tagged: false }

  for (const piece of pieces) {
    if (piece.start !== undefined && piece.start >= segment.start && (end === undefined || piece.start <= end)) {
      if (segment.text) {
        segments.push({ ...segment, end: piece.start })
      }
      segment = { text: piece.text, start: piece.start, tagged: true }
    } else {
      segment.text += piece.text
    }
  }
  if (segment.text) {
    segments.push({ ...segment, end })
  }

  const wordTimed = segments.some((segment) => {
    return segment.tagged && segment.text.trim().length > 0
  })
  if (!wordTimed) {
    return makeEnrichedLineContentText(pieces.map((piece) => piece.text).join(''))
  }

  const words: EnrichedWord[] = []
  for (const segment of segments) {
    const time = makeTimeRange({ start: segment.start, end: segment.end })
    for (const text of segment.text.split(/(\p{White_Space}+)/u)) {
      if (text) {
        words.push(SEPARATORS.test(text) ? makeEnrichedWordSpace({ text }) : makeEnrichedWordNormal({ text, time }))
      }
    }
  }
  return makeEnrichedLineContentWords(words)
}

/**
 * Parses SPL with explicit line ends, word boundaries and translations embedded in source order.
 *
 * Standalone compatibility containers are skipped before matching adjacent translations.
 * Translation rows retain their order as one text with line breaks and an unspecified language.
 * Plain text uses NONE timing.
 * Input containing only metadata, compatibility fields or end markers is INVALID.
 *
 * @param input SPL plaintext or an original track with optional LRC translation and romanization tracks.
 * @param options Matching tolerances for the optional auxiliary tracks.
 *
 * @returns Canonical lyrics and model diagnostics with the source format set to spl.
 */
export const parseSpl = (input: SplParseInput, options: SplParseOptions = {}): ParseResult => {
  const source = readLrcContent(input) ?? { original: '' }
  const { drafts, metaTags, plain } = readSource(source.original)
  const originals: EnrichedLine[] = drafts.map((draft, index) => {
    const end = draft.end ?? drafts[index + 1]?.start
    return makeEnrichedLineNormal({
      time: makeTimeRange({ start: draft.start, end }),
      content: readContent({ ...draft, end }),
    })
  })
  if (!drafts.length) {
    for (const text of plain) {
      originals.push(makeEnrichedLineNormal({ content: makeEnrichedLineContentText(text) }))
    }
  }
  const lines = attachAnnotations(
    originals,
    {
      translations: source.translations ? readLrc(source.translations).lines : [],
      romans: source.romans ? readLrc(source.romans).lines : [],
    },
    {
      tolerance: options.annotationTolerance,
      wordTolerance: options.wordAnnotationTolerance,
      wordFallback: options.wordAnnotationFallback,
    },
  )
  for (const [index, draft] of drafts.entries()) {
    if (!draft.translations.length) {
      continue
    }
    const line = lines[index]!
    const translations = [...draft.translations, ...(line.annotation?.translations ?? []).map((item) => item.text)]
    line.annotation = makeEnrichedLineAnnotation({
      ...line.annotation,
      translations: [makeEnrichedLineAnnotationTranslation({ text: translations.join('\n') })],
    })
  }
  const timing = drafts.length ? (lines.some(hasEnrichedLineWords) ? TimingLevel.WORD : TimingLevel.LINE) : TimingLevel.NONE

  return finalizeLyric(
    makeEnrichedLyric({
      format: FORMAT,
      status: lines.length ? EnrichedLyricStatus.VALID : EnrichedLyricStatus.INVALID,
      timing,
      meta: readLrcMetaTags(metaTags),
      lines,
      languageUsages: deriveEnrichedLanguageUsages(lines),
    }),
  )
}
