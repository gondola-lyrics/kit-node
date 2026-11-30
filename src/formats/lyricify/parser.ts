import type { EnrichedLine, EnrichedWord, TimeRange } from '@gondola-lyrics/model'
import type { LrcContent, LrcMetaTag, LrcParseOptions } from '../lrc'
import type { ParseResult } from '../result'
import type { LyricifyProfile } from './common'

import {
  Alignment,
  EnrichedLineType,
  EnrichedLyricStatus,
  TimingLevel,
  deriveEnrichedLanguageUsages,
  getEnrichedLineContentText,
  makeEnrichedLineBackground,
  makeEnrichedLineContentText,
  makeEnrichedLineContentWords,
  makeEnrichedLineInstrumental,
  makeEnrichedLineNormal,
  makeEnrichedLyric,
  makeTimeRange,
} from '@gondola-lyrics/model'

import { attachAnnotations, sliceContent } from '@root/utils'

import { readLrc, readLrcMetaTags } from '../lrc'
import { readQrcWords } from '../qrc'
import { finalizeLyric } from '../result'
import { FORMAT, LINE_PATTERN, SYLLABLE_PATTERN, WORD_PATTERN, readLyricifyContent, readLyricifyRow } from './common'

export type LyricifyParseInput = string | LrcContent

export interface LyricifyParseOptions extends LrcParseOptions {
  /**
   * Selects the syntax when a Lines source omits its type declaration.
   * Omission uses the declaration or syllable syntax in the original track.
   */
  profile?: LyricifyProfile
}

interface LineDraft {
  line: EnrichedLine
  property?: number
  bracketed: boolean
}

const VISIBLE_TEXT = /[^\p{White_Space}]/u
const ALIGNMENTS = [undefined, Alignment.LEFT, Alignment.RIGHT] as const

const readRange = (start: number, end: number): TimeRange | null => {
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) ? makeTimeRange({ start, end }) : null
}

const readLinesLine = (body: string): EnrichedLine | null => {
  const header = LINE_PATTERN.exec(body)
  if (!header) {
    return null
  }
  const time = readRange(Number(header[1]), Number(header[2])) ?? undefined
  const text = body.slice(header[0].length)
  return VISIBLE_TEXT.test(text)
    ? makeEnrichedLineNormal({ time, content: makeEnrichedLineContentText(text) })
    : makeEnrichedLineInstrumental({ time })
}

const readSyllableLine = (body: string): LineDraft | null => {
  const header = SYLLABLE_PATTERN.exec(body)
  if (!header) {
    return null
  }
  const content = body.slice(header[0].length)
  const parsed = readQrcWords(content)
  if (!parsed) {
    return null
  }

  const words: EnrichedWord[] = parsed.map((word) => {
    if (!word.time) {
      return word
    }
    const time = readRange(word.time.start, word.time.end!)
    if (!time) {
      return { ...word, time: undefined }
    }
    return word
  })

  let start = Infinity
  let end = 0
  // Empty timed fragments still contribute to the row's range after whitespace becomes untimed separators.
  for (const match of content.matchAll(WORD_PATTERN)) {
    const begin = Number(match[1])
    const time = readRange(begin, begin + Number(match[2]))
    if (time) {
      start = Math.min(start, time.start)
      end = Math.max(end, time.end!)
    }
  }
  const time = start === Infinity ? undefined : makeTimeRange({ start, end })
  const text = words.map((word) => word.text).join('')

  const property = Number(header[1])
  if (property >= 6 && !VISIBLE_TEXT.test(text)) {
    return null
  }

  const line = VISIBLE_TEXT.test(text)
    ? makeEnrichedLineNormal({ time, content: makeEnrichedLineContentWords(words), alignment: ALIGNMENTS[property % 3] })
    : makeEnrichedLineInstrumental({ time })
  return { line, property, bracketed: /^[(（][\s\S]+[)）]$/.test(text.trim()) }
}

const attachBackgrounds = (drafts: LineDraft[], annotated: EnrichedLine[]): EnrichedLine[] => {
  const lines: EnrichedLine[] = []
  let parent: EnrichedLine | undefined

  for (const [index, draft] of drafts.entries()) {
    const line = annotated[index]!
    if (line.type === EnrichedLineType.INSTRUMENTAL) {
      lines.push(line)
      parent = undefined
      continue
    }

    const property = draft.property!
    const inferred = property < 3 && draft.bracketed && !drafts[index - 1]?.bracketed && !drafts[index + 1]?.bracketed
    const background = property >= 6 || inferred
    if (!background || !parent) {
      lines.push(line)
      if (!background) {
        parent = line
      }
      continue
    }

    let content = line.content
    if (draft.bracketed && content) {
      const text = getEnrichedLineContentText(content)
      const start = text.length - text.trimStart().length + 1
      const end = text.trimEnd().length - 1
      content = sliceContent(content, [{ start, end }]) ?? content
    }
    parent.backgrounds.push(
      makeEnrichedLineBackground({
        id: line.id,
        time: line.time,
        agentIds: line.agentIds,
        languages: line.languages,
        content,
        annotation: line.annotation,
        alignment: line.alignment,
      }),
    )
  }
  return lines
}

/**
 * Parses Lines with absolute end times or Syllable with suffix word times and source-order backgrounds.
 *
 * Offset stays in metadata, and auxiliary LRC tracks are matched before backgrounds move to their parent.
 *
 * @param input Original plaintext and optional translation or romanization tracks.
 * @param options Explicit profile and auxiliary-track matching tolerances.
 *
 * @returns Canonical lyrics and model diagnostics, with INVALID status when no readable rows match the profile.
 */
export const parseLyricify = (input: LyricifyParseInput, options: LyricifyParseOptions = {}): ParseResult => {
  let profile = options.profile

  const source = readLyricifyContent(input)
  if (!source || (profile && profile !== 'lines' && profile !== 'syllable')) {
    return finalizeLyric(makeEnrichedLyric({ format: FORMAT, status: EnrichedLyricStatus.INVALID }))
  }

  const drafts: LineDraft[] = []
  const tags: LrcMetaTag[] = []

  const original = source.original.replace(/^\uFEFF/, '')
  let header = true
  for (const row of original.split(/\r\n?|\n/)) {
    const { body, metaTags } = readLyricifyRow(row)
    tags.push(...metaTags)

    if (
      !profile &&
      header &&
      metaTags.some((tag) => {
        return tag.key === 'type' && tag.value.toLowerCase() === 'lyricifylines'
      })
    ) {
      profile = 'lines'
    }

    if (!body.trim()) {
      continue
    }

    header = false
    if (profile === 'lines') {
      const line = readLinesLine(body)
      if (line) {
        drafts.push({ line, bracketed: false })
      }
    } else {
      const draft = readSyllableLine(body)
      if (draft) {
        profile ??= 'syllable'
        drafts.push(draft)
      }
    }
  }

  if (!profile) {
    return finalizeLyric(makeEnrichedLyric({ format: FORMAT, status: EnrichedLyricStatus.INVALID }))
  }

  const annotated = attachAnnotations(
    drafts.map((draft) => draft.line),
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
  const lines = profile === 'syllable' ? attachBackgrounds(drafts, annotated) : annotated
  const metadata = tags.filter((tag) => {
    return tag.key !== 'type' || tag.value.toLowerCase() !== 'lyricifylines'
  })

  return finalizeLyric(
    makeEnrichedLyric({
      format: FORMAT,
      profile,
      status: lines.length ? EnrichedLyricStatus.VALID : EnrichedLyricStatus.INVALID,
      timing: profile === 'syllable' ? TimingLevel.WORD : TimingLevel.LINE,
      meta: readLrcMetaTags(metadata),
      lines,
      languageUsages: deriveEnrichedLanguageUsages(lines),
    }),
  )
}
