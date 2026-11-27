import type { LrcMetaTag } from '../lrc/common'

import { parseTime } from '@root/utils'

import { META_FIELDS, readLrcMetaTag } from '../lrc'

export const FORMAT = 'spl'
export const WORD_TAG_PATTERN = /\[([^\]]*)\]|<([^>]*)>/g

export interface SplPiece {
  text: string
  start?: number
}

const LINE_TAG_PATTERN = /^\[([^\]]*)\]/
const CLOCK_PATTERN = /^\d{1,3}:\d{1,2}(?:\.\d{1,6})?$/
const COMPATIBILITY_PATTERN = /^\[awlrc:([^\]]+)\]$/i
const FIELD_PATTERN = /^([^:,\s[\]]+):[A-Za-z0-9+/]+={0,2}$/
const TRACK_NAMES = new Set(['lrc', 'awlrc', 'tlrc', 'rlrc'])

/**
 * Restricts clocks to SPL digit widths before converting to the model's millisecond precision.
 * Whole seconds remain readable for LRC compatibility.
 */
export const readSplTime = (value: string): number | undefined => {
  return CLOCK_PATTERN.test(value) ? parseTime(value) : undefined
}

/**
 * Recognizes standalone LX Music containers by field names and Base64 character form.
 * Recognition depends only on the container syntax, including values with omitted padding.
 */
export const isSplCompatibilityField = (line: string): boolean => {
  const container = COMPATIBILITY_PATTERN.exec(line)
  if (!container) {
    return false
  }

  let hasTrack = false
  for (const field of container[1]!.split(',')) {
    const match = FIELD_PATTERN.exec(field)
    if (!match) {
      return false
    }
    hasTrack ||= TRACK_NAMES.has(match[1]!.toLowerCase())
  }
  return hasTrack
}

/**
 * Shares prefix handling between detection and parsing so metadata interrupts translation adjacency consistently.
 */
export const readSplRow = (row: string) => {
  const starts = new Set<number>()
  const metaTags: LrcMetaTag[] = []
  let body = row
  let tag: RegExpExecArray | null

  while ((tag = LINE_TAG_PATTERN.exec(body))) {
    const start = readSplTime(tag[1]!)
    if (start === undefined) {
      const meta = starts.size ? null : readLrcMetaTag(tag[1]!)
      if (!meta || !META_FIELDS.has(meta.key)) {
        break
      }
      metaTags.push(meta)
    } else {
      starts.add(start)
    }
    body = body.slice(tag[0].length)
    if (!starts.size) {
      body = body.trimStart()
    }
  }

  return { body, starts: [...starts], metaTags }
}

/**
 * Preserves empty timed pieces because they can close a line or delay its first word.
 */
export const readSplPieces = (text: string): SplPiece[] => {
  const pieces: SplPiece[] = []
  let start: number | undefined
  let cursor = 0

  for (const match of text.matchAll(WORD_TAG_PATTERN)) {
    const next = readSplTime(match[1] ?? match[2]!)
    if (next === undefined) {
      continue
    }
    pieces.push({ text: text.slice(cursor, match.index), start })
    start = next
    cursor = match.index + match[0].length
  }
  pieces.push({ text: text.slice(cursor), start })
  return pieces
}
