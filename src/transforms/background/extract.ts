import type {
  EnrichedLine,
  EnrichedLineAnnotation,
  EnrichedLineAnnotationRoman,
  EnrichedLineAnnotationTranslation,
  EnrichedLineBackground,
  EnrichedLineContent,
  EnrichedLyric,
  EnrichedWord,
  TextToken,
  TimeRange,
} from '@gondola-lyrics/model'
import type { ContentRange } from '@root/utils'

import {
  EnrichedLineType,
  deriveEnrichedLanguageUsages,
  getEnrichedLineAnnotationRomanText,
  makeEnrichedLineAnnotation,
  makeEnrichedLineBackground,
  makeTimeRange,
  resolveEnrichedWordAnnotationTokenTime,
} from '@gondola-lyrics/model'

import { getRomanVariantKey, hasVisibleText, isNormalWord, preserveAnnotationTime, sliceContent, sliceContents } from '@root/utils'

import { stripBackgroundRomanBrackets } from './brackets'
import { canSliceRoman, isCloseBracket, isOpenBracket, readLineText, reattachRomans, resolveTiming, sliceRoman, sliceTranslation } from './utils'

export interface ExtractBackgroundLinesOptions {
  /**
   * Move fully bracketed lines to the preceding lead when all source fields can be retained.
   *
   * @default true
   */
  fullLine?: boolean
  /**
   * Extract bracketed runs within a line, preserving unmatched annotation text.
   *
   * @default true
   */
  inLine?: boolean
  /**
   * Recognize a bracket spanning two adjacent lines and retain each source as a separate background.
   *
   * @default true
   */
  crossLine?: boolean
}

interface BracketRun extends ContentRange {
  slot: number
  outer: ContentRange
}

interface BackgroundRun {
  run: BracketRun
  background: EnrichedLineBackground
}

/**
 * Offsets use UTF-16 throughout so supplementary characters cannot shift content or annotation slices.
 */
const readRuns = (text: string): BracketRun[] | null => {
  const runs: BracketRun[] = []
  let depth = 0
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index)
    if (isOpenBracket(character)) {
      if (depth === 0) {
        start = index + 1
      }
      depth += 1
    } else if (isCloseBracket(character)) {
      if (depth === 0) {
        return null
      }
      depth -= 1
      if (depth === 0) {
        runs.push({ start, end: index, slot: runs.length, outer: { start: start - 1, end: index + 1 } })
      }
    }
  }
  return depth === 0 ? runs : null
}

const remainingRanges = (text: string, runs: BracketRun[]): ContentRange[] => {
  const ranges: ContentRange[] = []
  let cursor = 0
  for (const run of runs) {
    if (cursor < run.outer.start) {
      ranges.push({ start: cursor, end: run.outer.start })
    }
    cursor = run.outer.end
  }
  if (cursor < text.length) {
    ranges.push({ start: cursor, end: text.length })
  }

  while (ranges.length) {
    const first = ranges[0]!
    while (first.start < first.end && !hasVisibleText(text.charAt(first.start))) {
      first.start += 1
    }
    if (first.start < first.end) {
      break
    }
    ranges.shift()
  }
  while (ranges.length) {
    const last = ranges.at(-1)!
    while (last.end > last.start && !hasVisibleText(text.charAt(last.end - 1))) {
      last.end -= 1
    }
    if (last.end > last.start) {
      break
    }
    ranges.pop()
  }
  return ranges
}

const hasRemainingText = (text: string, runs: BracketRun[]): boolean => {
  return remainingRanges(text, runs).some((range) => hasVisibleText(text.slice(range.start, range.end)))
}

const hasRomanText = (text: string): boolean => {
  return hasVisibleText(text.replace(/[()（）]/g, ''))
}

const projectRomanRuns = (line: EnrichedLine, tokens: TextToken[], runs: BracketRun[]): BracketRun[] | null => {
  let offset = 0
  const targets = (line.content?.words ?? []).map((word) => {
    const start = offset
    offset += word.text.length
    return { word, start, end: offset }
  })
  if (!targets.length) {
    return null
  }
  const text = tokens.map((token) => token.text).join('')
  const main = remainingRanges(text, runs)
  const owners = new Map<number, number>()
  const groups = new Map<number, number[]>()
  let previous = -1
  offset = 0
  for (const token of tokens) {
    const start = offset
    offset += token.text.length
    if (!hasRomanText(token.text)) {
      continue
    }
    const time = token.time
    if (!time || !Number.isSafeInteger(time.start) || !Number.isSafeInteger(time.end) || time.start < 0 || time.end! < time.start) {
      return null
    }
    const candidates = targets.flatMap(({ word }, index) => {
      const range = word.time
      return isNormalWord(word) && range && time.start >= range.start && time.end! <= (range.end ?? Infinity) ? [index] : []
    })
    if (candidates.length !== 1 || candidates[0]! < previous) {
      return null
    }
    const target = candidates[0]!
    previous = target
    const includes = (range: ContentRange): boolean => {
      const from = Math.max(start, range.start)
      const to = Math.min(offset, range.end)
      return from < to && hasRomanText(text.slice(from, to))
    }
    const slots = runs.filter(includes).map((run) => run.slot)
    if (main.some(includes)) {
      slots.push(-1)
    }
    // A token or original word spanning lead and background cannot supply a safe cut.
    if (slots.length !== 1 || (owners.has(target) && owners.get(target) !== slots[0])) {
      return null
    }
    const slot = slots[0]!
    owners.set(target, slot)
    const group = groups.get(slot) ?? []
    group.push(target)
    groups.set(slot, group)
  }

  const mapped: BracketRun[] = []
  let end = 0
  for (const run of runs) {
    if (!hasRomanText(text.slice(run.start, run.end))) {
      continue
    }
    const group = groups.get(run.slot)
    if (!group?.length) {
      return null
    }
    const first = group[0]!
    const last = group.at(-1)!
    const range = { start: targets[first]!.start, end: targets[last]!.end }
    if (range.start < end) {
      return null
    }
    let finish = targets[first]!.word.time!.start
    for (let index = first; index <= last; index += 1) {
      const word = targets[index]!.word
      if (!isNormalWord(word)) {
        continue
      }
      if (
        !word.time ||
        !Number.isSafeInteger(word.time.start) ||
        !Number.isSafeInteger(word.time.end) ||
        word.time.start < finish ||
        word.time.end! < word.time.start ||
        (owners.has(index) && owners.get(index) !== run.slot)
      ) {
        return null
      }
      finish = word.time.end!
    }
    mapped.push({ ...range, slot: run.slot, outer: range })
    end = range.end
  }
  return mapped.length ? mapped : null
}

const readRomanRuns = (line: EnrichedLine): BracketRun[] | null => {
  const tracks = new Map<string, TextToken[]>()
  const explicit = new Set<string>()
  for (const roman of line.annotation?.romans ?? []) {
    const key = getRomanVariantKey(roman)
    explicit.add(key)
    tracks.set(key, roman.content?.tokens ?? [])
  }
  for (const word of line.content?.words ?? []) {
    for (const roman of word.annotation?.romans ?? []) {
      const key = getRomanVariantKey(roman)
      if (explicit.has(key)) {
        continue
      }
      const tokens = tracks.get(key) ?? []
      tokens.push(...roman.tokens.map((token) => ({ ...token, time: resolveEnrichedWordAnnotationTokenTime(token, roman, word) })))
      tracks.set(key, tokens)
    }
  }
  let mapped: BracketRun[] | null = null
  for (const tokens of tracks.values()) {
    const runs = readRuns(tokens.map((token) => token.text).join(''))
    if (!runs?.length) {
      return null
    }
    const candidate = projectRomanRuns(line, tokens, runs)
    if (
      !candidate ||
      (mapped &&
        (mapped.length !== candidate.length ||
          mapped.some((run, index) => {
            const next = candidate[index]!
            return run.start !== next.start || run.end !== next.end || run.slot !== next.slot
          })))
    ) {
      return null
    }
    mapped = candidate
  }
  return mapped
}

const readBackgroundRuns = (line: EnrichedLine): BracketRun[] | null => {
  const runs = readRuns(readLineText(line))
  return runs?.length ? runs : runs ? readRomanRuns(line) : null
}

const readWordRange = (words: EnrichedWord[], fallback: TimeRange | undefined): TimeRange | null => {
  let start = Infinity
  let end = 0
  for (const word of words) {
    if (!isNormalWord(word) || !word.time) {
      continue
    }
    start = Math.min(start, word.time.start)
    end = Math.max(end, word.time.end ?? Infinity)
  }
  return start === Infinity ? (fallback ?? null) : makeTimeRange({ start, end: end === Infinity ? undefined : end })
}

const mapSpan = (range: TimeRange | undefined, text: string, run: BracketRun): TimeRange | null => {
  if (!range || range.end === undefined) {
    return range ?? null
  }
  const length = [...text].length
  const span = range.end - range.start
  const start = range.start + Math.round((span * [...text.slice(0, run.start)].length) / length)
  const end = range.start + Math.round((span * [...text.slice(0, run.end)].length) / length)
  return makeTimeRange({ start, end: Math.max(start, end) })
}

/**
 * A background inherits its parent's section, so a different source declaration must remain a lead line.
 */
const canMovePart = (source: EnrichedLine, parent: EnrichedLine): boolean => {
  const part = source.part
  return !part || (part.type === parent.part?.type && (part.id ?? '') === (parent.part.id ?? '') && (part.raw ?? '') === (parent.part.raw ?? ''))
}

const makeBackground = (
  source: EnrichedLine,
  content: EnrichedLineContent,
  whole: boolean,
  time: TimeRange | null = source.time ?? null,
): EnrichedLineBackground => {
  return makeEnrichedLineBackground({
    id: whole ? source.id : '',
    time: time ?? undefined,
    agentIds: source.agentIds,
    languages: source.languages,
    content,
    annotation: whole ? source.annotation : undefined,
  })
}

/**
 * Only newly attached backgrounds affect the range; unknown ends are never shortened or guessed.
 */
const attach = (line: EnrichedLine, backgrounds: EnrichedLineBackground[], canOpen: boolean): EnrichedLine | null => {
  const merged = [...line.backgrounds, ...backgrounds]
  merged.sort((first, second) => (first.time?.start ?? Infinity) - (second.time?.start ?? Infinity))

  let time = line.time
  if (time) {
    let end = time.end ?? Infinity
    for (const background of merged) {
      if (background.time) {
        end = Math.max(end, background.time.end ?? Infinity)
      }
    }
    if (end === Infinity && !canOpen) {
      return null
    }
    const finish = end === Infinity ? undefined : end
    if (finish !== time.end) {
      time = makeTimeRange({ start: time.start, end: finish })
    }
  }
  return { ...line, time, annotation: preserveAnnotationTime(line, time) ?? undefined, backgrounds: merged }
}

/**
 * Source slots include empty pairs so an empty annotation cannot shift later background assignments.
 * Draft backgrounds are owned by the caller and discarded together when a split cannot retain its timing.
 */
const splitAnnotation = (line: EnrichedLine, backgrounds: BackgroundRun[]): { annotation: EnrichedLineAnnotation | null } | null => {
  const annotation = line.annotation
  if (!annotation) {
    return { annotation: null }
  }
  const targets = new Map(backgrounds.map(({ run, background }) => [run.slot, background]))
  let changed = false
  const move = <Item extends EnrichedLineAnnotationRoman | EnrichedLineAnnotationTranslation>(
    items: Item[],
    read: (item: Item) => string,
    slice: (item: Item, ranges: ContentRange[], time: TimeRange | undefined) => Item | null,
    append: (background: EnrichedLineBackground, item: Item) => void,
    canSlice: ((item: Item, selections: ContentRange[][]) => boolean) | null = null,
  ): Item[] | null => {
    const remaining: Item[] = []
    for (const item of items) {
      const text = read(item)
      const runs = readRuns(text)
      const matched =
        runs?.filter((run) => {
          return targets.has(run.slot) && hasVisibleText(text.slice(run.start, run.end))
        }) ?? []
      if (!matched.length) {
        remaining.push(item)
        continue
      }
      const main = remainingRanges(text, matched)
      if (canSlice && !canSlice(item, [main, ...matched.map((run) => [run])])) {
        return null
      }
      // Empty main text is a successful move; a failed slice of visible text must keep the source.
      if (main.some((range) => hasVisibleText(text.slice(range.start, range.end)))) {
        const retained = slice(item, main, line.time)
        if (retained === null) {
          return null
        }
        remaining.push(retained)
      }
      for (const run of matched) {
        const background = targets.get(run.slot)!
        const selected = slice(item, [run], background.time)
        if (selected === null) {
          return null
        }
        append(background, selected)
      }
      changed = true
    }
    return remaining
  }

  const romans = move(
    annotation.romans,
    getEnrichedLineAnnotationRomanText,
    (item, ranges, time) => sliceRoman(item, ranges, line, time),
    (background, item) => {
      background.annotation ??= makeEnrichedLineAnnotation()
      background.annotation.romans.push(item)
    },
    canSliceRoman,
  )
  if (!romans) {
    return null
  }
  const translations = move(
    annotation.translations,
    (item) => item.text,
    (item, ranges) => sliceTranslation(item, ranges),
    (background, item) => {
      background.annotation ??= makeEnrichedLineAnnotation()
      background.annotation.translations.push(item)
    },
  )
  if (!translations) {
    return null
  }
  return {
    annotation: !changed ? annotation : romans.length || translations.length ? { ...annotation, romans, translations } : null,
  }
}

const restoreBackgroundRomans = (background: EnrichedLineBackground): EnrichedLineBackground => {
  const stripped = stripBackgroundRomanBrackets({ content: background.content, time: background.time })
  return reattachRomans(stripped.content === background.content ? background : { ...background, content: stripped.content })
}

const readFullBackgrounds = (line: EnrichedLine, runs: BracketRun[]): EnrichedLineBackground[] | null => {
  const text = readLineText(line)
  const visible = runs.filter((run) => hasVisibleText(text.slice(run.start, run.end)))
  if (!visible.length || (visible.length > 1 && line.id)) {
    return null
  }
  const contents = sliceContents(
    line.content!,
    visible.map((run) => [run]),
  )
  if (!contents || contents.some((content) => !content)) {
    return null
  }
  if (visible.length === 1) {
    const background = makeBackground(line, contents[0]!, true)
    const inferred = visible[0]!.outer.start === visible[0]!.start
    return [inferred ? reattachRomans(stripBackgroundRomanBrackets(background)) : background, ...line.backgrounds]
  }
  const backgrounds = visible.map((run, index) => {
    return { run, background: makeBackground(line, contents[index]!, false) }
  })
  const split = splitAnnotation(line, backgrounds)
  if (!split || split.annotation) {
    return null
  }
  return [...backgrounds.map((entry) => restoreBackgroundRomans(entry.background)), ...line.backgrounds]
}

const readInline = (line: EnrichedLine, runs: BracketRun[], canOpen: boolean): EnrichedLine | null => {
  const text = readLineText(line)
  const visible = runs.filter((run) => hasVisibleText(text.slice(run.start, run.end)))
  if (!visible.length) {
    return null
  }
  const selections = [remainingRanges(text, visible), ...visible.map((run) => [run])]
  const contents = sliceContents(line.content!, selections)
  const main = contents?.[0] ?? null
  if (!contents || !main) {
    return null
  }
  const backgrounds: BackgroundRun[] = []
  for (const [index, run] of visible.entries()) {
    const content = contents[index + 1] ?? null
    if (!content) {
      return null
    }
    const time = content.words.length ? readWordRange(content.words, line.time) : mapSpan(line.time, text, run)
    backgrounds.push({ run, background: makeBackground(line, content, false, time) })
  }
  const split = splitAnnotation(line, backgrounds)
  if (!split) {
    return null
  }
  return attach(
    reattachRomans({ ...line, content: main, annotation: split.annotation ?? undefined }),
    backgrounds.map((entry) => restoreBackgroundRomans(entry.background)),
    canOpen,
  )
}

const isBracketOnlyLine = (line: EnrichedLine): boolean => {
  if (line.type !== EnrichedLineType.NORMAL) {
    return false
  }
  const text = readLineText(line)
  const runs = readBackgroundRuns(line)
  return !!runs?.length && !hasRemainingText(text, runs)
}

const findParentIndex = (lines: EnrichedLine[]): number => {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!
    if (line.type === EnrichedLineType.NORMAL && !isBracketOnlyLine(line)) {
      return index
    }
  }
  return -1
}

const readCrossRanges = (line: EnrichedLine, next: EnrichedLine): [ContentRange, ContentRange] | null => {
  if (line.type !== EnrichedLineType.NORMAL || next.type !== EnrichedLineType.NORMAL || !line.content || !next.content) {
    return null
  }
  const first = readLineText(line)
  const second = readLineText(next)
  const text = first + second
  const runs = readRuns(text)
  const run = runs?.[0] ?? null
  if (!run || runs?.length !== 1 || run.start > first.length || run.end < first.length || hasRemainingText(text, runs)) {
    return null
  }
  return [
    { start: run.start, end: first.length },
    { start: 0, end: run.end - first.length },
  ]
}

const moveCrossLines = (
  parent: EnrichedLine,
  line: EnrichedLine,
  next: EnrichedLine,
  ranges: [ContentRange, ContentRange],
  canOpen: boolean,
): EnrichedLine | null => {
  if (!canMovePart(line, parent) || !canMovePart(next, parent)) {
    return null
  }
  const first = sliceContent(line.content!, [ranges[0]])
  const second = sliceContent(next.content!, [ranges[1]])
  if (!first || !second) {
    return null
  }
  const backgrounds = [makeBackground(line, first, true), ...line.backgrounds, makeBackground(next, second, true), ...next.backgrounds]
  return attach(parent, backgrounds, canOpen)
}

/**
 * Extracts bracketed vocals without discarding source words, annotations, identities, or background lines.
 *
 * Fully bracketed lines move only when every field can be retained; ambiguous splits leave their sources unchanged.
 * When original brackets are absent, complete roman brackets can identify whole words through unique, ordered timing matches.
 * A pair spanning two adjacent lines yields two backgrounds with their original ranges and annotations.
 * Unknown ends remain open, and existing roman timing survives any extension of the parent line.
 *
 * @returns The input when unchanged, or a new lyric sharing all unchanged nodes.
 */
export const extractBackgroundLines = (lyric: EnrichedLyric, options: ExtractBackgroundLinesOptions = {}): EnrichedLyric => {
  const fullLine = options.fullLine ?? true
  const inLine = options.inLine ?? true
  const crossLine = options.crossLine ?? true
  if (!lyric.lines.length || (!fullLine && !inLine && !crossLine)) {
    return lyric
  }

  const lines: EnrichedLine[] = []
  let changed = false
  for (let index = 0; index < lyric.lines.length; index += 1) {
    const line = lyric.lines[index]!
    if (line.type !== EnrichedLineType.NORMAL || !line.content) {
      lines.push(line)
      continue
    }
    const parentIndex = findParentIndex(lines)
    const parent = lines[parentIndex] ?? null
    const next = lyric.lines[index + 1] ?? null
    const cross = crossLine && next ? readCrossRanges(line, next) : null
    if (cross && next && parent) {
      const canOpen = index + 2 === lyric.lines.length && parentIndex === lines.length - 1
      const moved = moveCrossLines(parent, line, next, cross, canOpen)
      if (moved) {
        lines[parentIndex] = moved
        changed = true
      } else {
        lines.push(line, next)
      }
      index += 1
      continue
    }

    const text = readLineText(line)
    const runs = readBackgroundRuns(line)
    if (!runs?.length) {
      lines.push(line)
      continue
    }
    if (!hasRemainingText(text, runs)) {
      const backgrounds = fullLine && parent && canMovePart(line, parent) ? readFullBackgrounds(line, runs) : null
      const canOpen = index + 1 === lyric.lines.length && parentIndex === lines.length - 1
      const moved = parent && backgrounds ? attach(parent, backgrounds, canOpen) : null
      if (moved) {
        lines[parentIndex] = moved
        changed = true
      } else {
        lines.push(line)
      }
      continue
    }
    const extracted = inLine ? readInline(line, runs, index + 1 === lyric.lines.length) : null
    lines.push(extracted ?? line)
    changed ||= !!extracted
  }

  return changed ? { ...lyric, lines, timing: resolveTiming(lyric, lines), languageUsages: deriveEnrichedLanguageUsages(lines) } : lyric
}
