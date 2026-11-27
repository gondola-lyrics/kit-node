import { META_PATTERN } from './utils'

export const FORMAT = 'lrc'

type LrcMetaField = 'duration' | 'offset' | 'titles' | 'artists' | 'albums' | 'authors' | 'isrcs'

export const META_FIELDS: ReadonlyMap<string, LrcMetaField> = new Map([
  ['length', 'duration'],
  ['duration', 'duration'],
  ['offset', 'offset'],
  ['ti', 'titles'],
  ['title', 'titles'],
  ['ar', 'artists'],
  ['artist', 'artists'],
  ['al', 'albums'],
  ['album', 'albums'],
  ['by', 'authors'],
  ['author', 'authors'],
  ['isrc', 'isrcs'],
])

export interface LrcMetaTag {
  key: string
  value: string
}

export interface LrcContent {
  original: string
  translations?: string
  romans?: string
}

/**
 * Normalizes metadata keys and values before format-specific field selection.
 */
export const readLrcMetaTag = (body: string): LrcMetaTag | null => {
  const match = META_PATTERN.exec(body)
  if (!match) {
    return null
  }
  return { key: match[1]!.toLowerCase(), value: match[2]!.trim() }
}

/**
 * Accepts plain lyrics or separate tracks while rejecting an unreadable original payload.
 */
export const readLrcContent = (input: unknown): LrcContent | null => {
  if (typeof input === 'string') {
    return { original: input }
  }
  if (!input || typeof input !== 'object') {
    return null
  }

  const source = input as Partial<LrcContent>
  if (typeof source.original !== 'string') {
    return null
  }

  return {
    original: source.original,
    translations: typeof source.translations === 'string' ? source.translations : undefined,
    romans: typeof source.romans === 'string' ? source.romans : undefined,
  }
}
