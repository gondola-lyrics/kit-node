import type { EnrichedLyric } from '@gondola-lyrics/model'
import type { LyricFormat } from './format'
import type { KrcParseInput } from './krc'
import type { KwrcParseInput } from './kwrc'
import type { LrcGenerateOptions, LrcGenerateResult, LrcParseInput, LrcParseOptions } from './lrc'
import type { LyricifyParseInput, LyricifyParseOptions } from './lyricify'
import type { QrcParseInput, QrcParseOptions } from './qrc'
import type { ParseResult } from './result'
import type { SplParseInput } from './spl'
import type { TtmlGenerateOptions, TtmlGenerateResult, TtmlParseOptions } from './ttml'
import type { YrcParseInput, YrcParseOptions } from './yrc'

import { detectKrc, parseKrc } from './krc'
import { detectKwrc, parseKwrc } from './kwrc'
import { detectLrc, generateLrc, parseLrc } from './lrc'
import { detectLyricify, parseLyricify } from './lyricify'
import { detectQrc, parseQrc } from './qrc'
import { detectSpl, parseSpl } from './spl'
import { detectTtml, generateTtml, parseTtml } from './ttml'
import { detectYrc, parseYrc } from './yrc'

/**
 * Recognition reads only the original text; the annotation tracks never decide the format.
 * Adjacent untimed translations select SPL before the shared LRC timestamp syntax.
 *
 * Unrecognized text returns `undefined`.
 */
export const detectFormat = (input: unknown): LyricFormat | undefined => {
  if (detectTtml(input)) {
    return 'ttml'
  }
  if (detectKrc(input)) {
    return 'krc'
  }
  if (detectYrc(input)) {
    return 'yrc'
  }
  if (detectLyricify(input)) {
    return 'lyricify'
  }
  if (detectQrc(input)) {
    return 'qrc'
  }
  if (detectKwrc(input)) {
    return 'kwrc'
  }
  if (detectSpl(input)) {
    return 'spl'
  }
  if (detectLrc(input)) {
    return 'lrc'
  }
  return undefined
}

/**
 * Unrecognized text returns `null`; a recognized format returns its canonical lyric and diagnostics.
 * Annotation tracks travel with the source and are attached by the format's parser.
 */
export const parse = (
  input: unknown,
  options: LrcParseOptions & LyricifyParseOptions & QrcParseOptions & TtmlParseOptions & YrcParseOptions = {},
): ParseResult | null => {
  const format = detectFormat(input)
  if (!format) {
    return null
  }

  switch (format) {
    case 'krc':
      return parseKrc(input as string | KrcParseInput)
    case 'kwrc':
      return parseKwrc(input as string | KwrcParseInput)
    case 'lrc':
      return parseLrc(input as string | LrcParseInput, options)
    case 'lyricify':
      return parseLyricify(input as LyricifyParseInput, options)
    case 'qrc':
      return parseQrc(input as string | QrcParseInput, options)
    case 'spl':
      return parseSpl(input as SplParseInput, options)
    case 'ttml':
      return parseTtml(input as string, options)
    case 'yrc':
      return parseYrc(input as string | YrcParseInput, options)
  }
}

interface GenerateOptions {
  lrc: LrcGenerateOptions
  ttml: TtmlGenerateOptions
}

interface GenerateResults {
  lrc: LrcGenerateResult
  ttml: TtmlGenerateResult
}

export type GenerateFormat = keyof GenerateOptions

const GENERATORS: {
  [Target in GenerateFormat]: (lyric: EnrichedLyric, options: GenerateOptions[Target]) => GenerateResults[Target]
} = {
  lrc: generateLrc,
  ttml: generateTtml,
}

/**
 * Generates text in the requested format, which need not match `lyric.format`.
 *
 * The writer map pairs options with results only for formats that have an implemented writer.
 * An unknown target returns `null`.
 */
export const generate = <Target extends GenerateFormat>(
  lyric: EnrichedLyric,
  target: Target,
  options: GenerateOptions[Target] = {},
): GenerateResults[Target] | null => {
  if (!Object.hasOwn(GENERATORS, target)) {
    return null
  }

  return GENERATORS[target](lyric, options)
}

export type { ParseResult } from './result'

export type { LyricFormat } from './format'

export { FORMAT } from './lrc'

export * from './krc'
export * from './kwrc'
export * from './lrc'
export * from './lyricify'
export * from './qrc'
export * from './spl'
export * from './ttml'
export * from './yrc'
