import type { LrcContent, LrcMetaTag } from '../lrc'

import { isTime } from '@root/utils'

import { readLrcContent, readLrcMetaTag } from '../lrc'

export const FORMAT = 'lyricify'
export const LINE_PATTERN = /^\[(\d+),(\d+)\]/
export const SYLLABLE_PATTERN = /^\[([0-8])\]/
export const WORD_PATTERN = /\((\d+),(\d+)\)/g

export type LyricifyProfile = 'lines' | 'syllable'

/**
 * Accepts standalone Lyricify tracks while reserving XML and Quick Export containers for their own readers.
 */
export const readLyricifyContent = (input: unknown): LrcContent | null => {
  const source = Array.isArray(input) ? null : readLrcContent(input)
  if (!source || /^\s*</.test(source.original) || /^\s*\[Lyricify Quick Export\]\s*$/im.test(source.original)) {
    return null
  }
  return source
}

/**
 * Limits metadata to the prefix so bracketed text after a lyric header remains literal.
 */
export const readLyricifyRow = (row: string) => {
  const metaTags: LrcMetaTag[] = []
  let body = row.trimStart()
  let match: RegExpExecArray | null

  while ((match = /^\[([^\]]*)\]/.exec(body))) {
    if (isTime(match[1]!)) {
      break
    }
    const tag = readLrcMetaTag(match[1]!)
    if (!tag) {
      break
    }
    metaTags.push(tag)
    body = body.slice(match[0].length).trimStart()
  }
  return { body, metaTags }
}
