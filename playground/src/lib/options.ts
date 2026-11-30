import type {
  DeriveWordEmphasisOptions,
  ExtractAgentsOptions,
  ExtractBackgroundLinesOptions,
  ExtractCreditsOptions,
  InsertInstrumentalLinesOptions,
  InsertSpacesOptions,
  InsertSpacesRule,
  LrcGenerateOptions,
  LrcParseOptions,
  LyricifyParseOptions,
  QrcParseOptions,
  RemoveNonLyricLinesOptions,
  TtmlGenerateOptions,
  TtmlParseOptions,
  YrcParseOptions,
} from '@gondola-lyrics/kit'

import { DEFAULT_CREDIT_NAME_SEPARATORS, InsertSpacesRules, NON_LYRIC_CATEGORIES } from '@gondola-lyrics/kit'

const ALL_SPACE_RULES = Object.values(InsertSpacesRules) as InsertSpacesRule[]

export interface PlaygroundOptions {
  parse: {
    lrc: Required<LrcParseOptions>
    lyricify: Required<Omit<LyricifyParseOptions, 'profile'>> & { profile: 'auto' | NonNullable<LyricifyParseOptions['profile']> }
    qrc: Required<QrcParseOptions>
    yrc: Required<YrcParseOptions>
    ttml: Required<TtmlParseOptions>
  }
  transforms: {
    credits: Required<ExtractCreditsOptions> & { enabled: boolean }
    filters: {
      enabled: boolean
      categories: string[]
      musicInfo: RemoveNonLyricLinesOptions['musicInfo']
    }
    agents: Required<Omit<ExtractAgentsOptions, 'bindings'>> & { enabled: boolean; bindings: ExtractAgentsOptions['bindings'] }
    instrumental: Required<Omit<InsertInstrumentalLinesOptions, 'endTime'>> & Pick<InsertInstrumentalLinesOptions, 'endTime'> & { enabled: boolean }
    emphasis: Required<DeriveWordEmphasisOptions> & { enabled: boolean }
    extract: Required<ExtractBackgroundLinesOptions> & { enabled: boolean }
    brackets: { enabled: boolean }
    spaces: Required<Omit<InsertSpacesOptions, 'rules'>> & { enabled: boolean; rules: InsertSpacesRule[] }
  }
  generate: {
    lrc: Required<Omit<LrcGenerateOptions, 'romanScheme'>> & Pick<LrcGenerateOptions, 'romanScheme'>
    ttml: Required<Omit<TtmlGenerateOptions, 'profile' | 'romanScheme'>> &
      Pick<TtmlGenerateOptions, 'romanScheme'> & { profile: 'auto' | NonNullable<TtmlGenerateOptions['profile']> }
  }
}

export type OptionOverrides = {
  [Scope in keyof PlaygroundOptions]?: {
    [Group in keyof PlaygroundOptions[Scope]]?: Partial<PlaygroundOptions[Scope][Group]>
  }
}

/**
 * Leave transforms opt-in and source-dependent TTML defaults to the generator.
 */
export const createOptions = (): PlaygroundOptions => {
  return {
    parse: {
      lrc: { annotationTolerance: 0, wordAnnotationTolerance: 0, wordAnnotationFallback: false },
      lyricify: { profile: 'auto', annotationTolerance: 0, wordAnnotationTolerance: 0, wordAnnotationFallback: false },
      qrc: { annotationTolerance: 0, wordAnnotationTolerance: 0, wordAnnotationFallback: false },
      yrc: { annotationTolerance: 0, wordAnnotationTolerance: 0, wordAnnotationFallback: false },
      ttml: { language: '' },
    },
    transforms: {
      credits: { enabled: false, removeSourceLines: false, matchUnknowns: false, nameSeparators: [...DEFAULT_CREDIT_NAME_SEPARATORS] },
      filters: { enabled: false, categories: [...NON_LYRIC_CATEGORIES], musicInfo: undefined },
      agents: { enabled: false, removePrefixes: true, bindings: undefined },
      instrumental: { enabled: false, minDuration: 10000, minIntroDuration: 5000, endTime: undefined },
      emphasis: { enabled: false, durationThreshold: 3000 },
      extract: { enabled: false, fullLine: true, inLine: true, crossLine: true },
      brackets: { enabled: false },
      spaces: { enabled: false, annotations: true, rules: [...ALL_SPACE_RULES] },
    },
    generate: {
      lrc: {
        wordTiming: 'angle',
        timeFormat: 'mm:ss.SSS',
        includeMeta: true,
        includeWordEnd: false,
        includeInstrumental: true,
        romanScheme: undefined,
      },
      ttml: { profile: 'auto', indent: false, includeMeta: true, romanScheme: undefined },
    },
  }
}

const readObject = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  return value as Record<string, unknown>
}

const readString = (value: unknown, fallback: string): string => {
  return typeof value === 'string' ? value : fallback
}

const readBoolean = (value: unknown, fallback: boolean): boolean => {
  return typeof value === 'boolean' ? value : fallback
}

const readAnnotationTolerance = (value: unknown, fallback: number): number => {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : fallback
}

const isMilliseconds = (value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number => {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum
}

const readChoice = <Choice extends string>(value: unknown, choices: readonly Choice[], fallback: Choice): Choice => {
  return choices.find((choice) => choice === value) ?? fallback
}

/**
 * Reports whether a rule list already covers every rule, in which case there is nothing to persist.
 */
const isDefaultRules = (rules: InsertSpacesRule[]) => {
  return rules.length === ALL_SPACE_RULES.length
}

/**
 * Keeps the saved rules that are still known, falling back to every rule when none survive.
 */
const readRules = (value: unknown): InsertSpacesRule[] => {
  if (!Array.isArray(value)) {
    return [...ALL_SPACE_RULES]
  }
  const kept = value.filter((item): item is InsertSpacesRule => {
    return typeof item === 'string' && ALL_SPACE_RULES.includes(item as InsertSpacesRule)
  })
  return kept.length ? kept : [...ALL_SPACE_RULES]
}

/**
 * Reports whether a category list already covers every category, in which case there is nothing to persist.
 */
const isDefaultCategories = (categories: string[]) => {
  return categories.length === NON_LYRIC_CATEGORIES.length
}

/**
 * Keeps the saved categories that are still known, falling back to every category when none survive.
 */
const readCategories = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [...NON_LYRIC_CATEGORIES]
  }
  const kept = value.filter((item): item is string => {
    return typeof item === 'string' && NON_LYRIC_CATEGORIES.includes(item)
  })
  return kept.length ? kept : [...NON_LYRIC_CATEGORIES]
}

const readMusicInfo = (value: unknown): RemoveNonLyricLinesOptions['musicInfo'] => {
  const info = readObject(value)
  const titles = Array.isArray(info.titles) ? info.titles.filter((title): title is string => typeof title === 'string') : undefined
  const artists = Array.isArray(info.artists) ? info.artists.filter((artist): artist is string => typeof artist === 'string') : undefined
  return !titles && !artists ? undefined : { titles, artists }
}

/**
 * Whitespace is significant in literal separators, so only empty or multiline strings are discarded.
 */
const readNameSeparators = (value: unknown, fallback: readonly string[]): string[] => {
  if (!Array.isArray(value)) {
    return [...fallback]
  }
  const separators = [
    ...new Set(
      value.filter((item): item is string => {
        return typeof item === 'string' && !!item && !/[\r\n]/.test(item)
      }),
    ),
  ]
  return value.length && !separators.length ? [...fallback] : separators
}

/**
 * Copies JSON bindings for parse snapshots while leaving identity validation to the kit.
 */
export const readAgentBindings = (value: unknown): ExtractAgentsOptions['bindings'] => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  const entries = Object.entries(value)
  const valid = entries.every(([, target]) => {
    return typeof target === 'string' || (Array.isArray(target) && target.every((id) => typeof id === 'string'))
  })
  if (!valid) {
    return undefined
  }
  return Object.fromEntries(
    entries.map(([label, target]) => {
      return [label, Array.isArray(target) ? [...target] : target]
    }),
  )
}

/**
 * Restore older or partial saved settings and isolate in-flight work from subsequent edits.
 * Empty or invalid numeric inputs use their defaults; an unknown outro end stays unset.
 */
export const readOptions = (value: unknown): PlaygroundOptions => {
  const defaults = createOptions()
  const saved = readObject(value)
  const parse = readObject(saved.parse)
  const transforms = readObject(saved.transforms)
  const generate = readObject(saved.generate)
  const lrcParse = readObject(parse.lrc)
  const lyricifyParse = readObject(parse.lyricify)
  const qrcParse = readObject(parse.qrc)
  const yrcParse = readObject(parse.yrc)
  const ttmlParse = readObject(parse.ttml)
  const credits = readObject(transforms.credits)
  const filters = readObject(transforms.filters)
  const agents = readObject(transforms.agents)
  const instrumental = readObject(transforms.instrumental)
  const emphasis = readObject(transforms.emphasis)
  const extract = readObject(transforms.extract)
  const brackets = readObject(transforms.brackets)
  const spaces = readObject(transforms.spaces)
  const lrcGenerate = readObject(generate.lrc)
  const ttmlGenerate = readObject(generate.ttml)
  const timeFormat = readString(lrcGenerate.timeFormat, defaults.generate.lrc.timeFormat)

  return {
    parse: {
      lrc: {
        annotationTolerance: readAnnotationTolerance(lrcParse.annotationTolerance, defaults.parse.lrc.annotationTolerance),
        wordAnnotationTolerance: readAnnotationTolerance(lrcParse.wordAnnotationTolerance, defaults.parse.lrc.wordAnnotationTolerance),
        wordAnnotationFallback: readBoolean(lrcParse.wordAnnotationFallback, defaults.parse.lrc.wordAnnotationFallback),
      },
      lyricify: {
        profile: readChoice(lyricifyParse.profile, ['auto', 'lines', 'syllable'], defaults.parse.lyricify.profile),
        annotationTolerance: readAnnotationTolerance(lyricifyParse.annotationTolerance, defaults.parse.lyricify.annotationTolerance),
        wordAnnotationTolerance: readAnnotationTolerance(lyricifyParse.wordAnnotationTolerance, defaults.parse.lyricify.wordAnnotationTolerance),
        wordAnnotationFallback: readBoolean(lyricifyParse.wordAnnotationFallback, defaults.parse.lyricify.wordAnnotationFallback),
      },
      qrc: {
        annotationTolerance: readAnnotationTolerance(qrcParse.annotationTolerance, defaults.parse.qrc.annotationTolerance),
        wordAnnotationTolerance: readAnnotationTolerance(qrcParse.wordAnnotationTolerance, defaults.parse.qrc.wordAnnotationTolerance),
        wordAnnotationFallback: readBoolean(qrcParse.wordAnnotationFallback, defaults.parse.qrc.wordAnnotationFallback),
      },
      yrc: {
        annotationTolerance: readAnnotationTolerance(yrcParse.annotationTolerance, defaults.parse.yrc.annotationTolerance),
        wordAnnotationTolerance: readAnnotationTolerance(yrcParse.wordAnnotationTolerance, defaults.parse.yrc.wordAnnotationTolerance),
        wordAnnotationFallback: readBoolean(yrcParse.wordAnnotationFallback, defaults.parse.yrc.wordAnnotationFallback),
      },
      ttml: { language: readString(ttmlParse.language, defaults.parse.ttml.language).trim() },
    },
    transforms: {
      credits: {
        enabled: readBoolean(credits.enabled, defaults.transforms.credits.enabled),
        removeSourceLines: readBoolean(credits.removeSourceLines, defaults.transforms.credits.removeSourceLines),
        matchUnknowns: readBoolean(credits.matchUnknowns, defaults.transforms.credits.matchUnknowns),
        nameSeparators: readNameSeparators(credits.nameSeparators, defaults.transforms.credits.nameSeparators),
      },
      filters: {
        enabled: readBoolean(filters.enabled, defaults.transforms.filters.enabled),
        categories: readCategories(filters.categories),
        musicInfo: readMusicInfo(filters.musicInfo),
      },
      agents: {
        enabled: readBoolean(agents.enabled, defaults.transforms.agents.enabled),
        removePrefixes: readBoolean(agents.removePrefixes, defaults.transforms.agents.removePrefixes),
        bindings: agents.bindings === undefined ? undefined : (readAgentBindings(agents.bindings) ?? {}),
      },
      instrumental: {
        enabled: readBoolean(instrumental.enabled, defaults.transforms.instrumental.enabled),
        minDuration: isMilliseconds(instrumental.minDuration) ? instrumental.minDuration : defaults.transforms.instrumental.minDuration,
        minIntroDuration: isMilliseconds(instrumental.minIntroDuration)
          ? instrumental.minIntroDuration
          : defaults.transforms.instrumental.minIntroDuration,
        endTime: isMilliseconds(instrumental.endTime, 2 ** 31 - 1) ? instrumental.endTime : undefined,
      },
      emphasis: {
        enabled: readBoolean(emphasis.enabled, defaults.transforms.emphasis.enabled),
        durationThreshold: isMilliseconds(emphasis.durationThreshold) ? emphasis.durationThreshold : defaults.transforms.emphasis.durationThreshold,
      },
      extract: {
        enabled: readBoolean(extract.enabled, defaults.transforms.extract.enabled),
        fullLine: readBoolean(extract.fullLine, defaults.transforms.extract.fullLine),
        inLine: readBoolean(extract.inLine, defaults.transforms.extract.inLine),
        crossLine: readBoolean(extract.crossLine, defaults.transforms.extract.crossLine),
      },
      brackets: {
        enabled: readBoolean(brackets.enabled, defaults.transforms.brackets.enabled),
      },
      spaces: {
        enabled: readBoolean(spaces.enabled, defaults.transforms.spaces.enabled),
        annotations: readBoolean(spaces.annotations, defaults.transforms.spaces.annotations),
        rules: readRules(spaces.rules),
      },
    },
    generate: {
      lrc: {
        wordTiming: readChoice(lrcGenerate.wordTiming, ['angle', 'bracket', 'none'], defaults.generate.lrc.wordTiming),
        timeFormat: timeFormat.trim() ? timeFormat : defaults.generate.lrc.timeFormat,
        includeMeta: readBoolean(lrcGenerate.includeMeta, defaults.generate.lrc.includeMeta),
        includeWordEnd: readBoolean(lrcGenerate.includeWordEnd, defaults.generate.lrc.includeWordEnd),
        includeInstrumental: readBoolean(lrcGenerate.includeInstrumental, defaults.generate.lrc.includeInstrumental),
        romanScheme: typeof lrcGenerate.romanScheme === 'string' ? lrcGenerate.romanScheme : undefined,
      },
      ttml: {
        profile: readChoice(ttmlGenerate.profile, ['auto', 'amll', 'itunes'], defaults.generate.ttml.profile),
        indent: readBoolean(ttmlGenerate.indent, defaults.generate.ttml.indent),
        includeMeta: readBoolean(ttmlGenerate.includeMeta, defaults.generate.ttml.includeMeta),
        romanScheme: typeof ttmlGenerate.romanScheme === 'string' ? ttmlGenerate.romanScheme : undefined,
      },
    },
  }
}

const pickOverrides = <Options extends object>(value: Options, defaults: Options): Partial<Options> | undefined => {
  const overrides: Partial<Options> = {}
  for (const key of Object.keys(defaults) as (keyof Options)[]) {
    if (value[key] !== defaults[key]) {
      overrides[key] = value[key]
    }
  }
  return Object.keys(overrides).length ? overrides : undefined
}

/**
 * Persist only overrides so untouched settings continue to follow the API defaults.
 */
export const getOptionOverrides = (value: PlaygroundOptions): OptionOverrides | undefined => {
  const options = readOptions(value)
  const defaults = createOptions()
  const lrcParse = pickOverrides(options.parse.lrc, defaults.parse.lrc)
  const lyricifyParse = pickOverrides(options.parse.lyricify, defaults.parse.lyricify)
  const qrcParse = pickOverrides(options.parse.qrc, defaults.parse.qrc)
  const yrcParse = pickOverrides(options.parse.yrc, defaults.parse.yrc)
  const ttmlParse = pickOverrides(options.parse.ttml, defaults.parse.ttml)
  const credits = pickOverrides(
    { ...options.transforms.credits, nameSeparators: undefined },
    { ...defaults.transforms.credits, nameSeparators: undefined },
  )
  const separators = options.transforms.credits.nameSeparators
  const defaultSeparators = defaults.transforms.credits.nameSeparators
  const isDefaultSeparators =
    separators.length === defaultSeparators.length && separators.every((separator, index) => separator === defaultSeparators[index])
  const creditSeparators = isDefaultSeparators ? undefined : { nameSeparators: separators }
  const filters = pickOverrides({ ...options.transforms.filters, categories: undefined }, { ...defaults.transforms.filters, categories: undefined })
  const filterCategories = isDefaultCategories(options.transforms.filters.categories)
    ? undefined
    : { categories: options.transforms.filters.categories }
  const agents = pickOverrides(options.transforms.agents, defaults.transforms.agents)
  const instrumental = pickOverrides(options.transforms.instrumental, defaults.transforms.instrumental)
  const emphasis = pickOverrides(options.transforms.emphasis, defaults.transforms.emphasis)
  const extract = pickOverrides(options.transforms.extract, defaults.transforms.extract)
  const brackets = pickOverrides(options.transforms.brackets, defaults.transforms.brackets)
  const spaces = pickOverrides({ ...options.transforms.spaces, rules: undefined }, { ...defaults.transforms.spaces, rules: undefined })
  const spaceRules = isDefaultRules(options.transforms.spaces.rules) ? undefined : { rules: options.transforms.spaces.rules }
  const lrcGenerate = pickOverrides(options.generate.lrc, defaults.generate.lrc)
  const ttmlGenerate = pickOverrides(options.generate.ttml, defaults.generate.ttml)
  const overrides: OptionOverrides = {}
  const transformOverrides = {
    ...(credits || creditSeparators ? { credits: { ...credits, ...creditSeparators } } : {}),
    ...(filters || filterCategories ? { filters: { ...filters, ...filterCategories } } : {}),
    ...(agents ? { agents } : {}),
    ...(instrumental ? { instrumental } : {}),
    ...(emphasis ? { emphasis } : {}),
    ...(extract ? { extract } : {}),
    ...(brackets ? { brackets } : {}),
    ...(spaces || spaceRules ? { spaces: { ...spaces, ...spaceRules } } : {}),
  }

  if (lrcParse || lyricifyParse || qrcParse || yrcParse || ttmlParse) {
    overrides.parse = {
      ...(lrcParse ? { lrc: lrcParse } : {}),
      ...(lyricifyParse ? { lyricify: lyricifyParse } : {}),
      ...(qrcParse ? { qrc: qrcParse } : {}),
      ...(yrcParse ? { yrc: yrcParse } : {}),
      ...(ttmlParse ? { ttml: ttmlParse } : {}),
    }
  }
  if (Object.keys(transformOverrides).length > 0) {
    overrides.transforms = transformOverrides
  }
  if (lrcGenerate || ttmlGenerate) {
    overrides.generate = {
      ...(lrcGenerate ? { lrc: lrcGenerate } : {}),
      ...(ttmlGenerate ? { ttml: ttmlGenerate } : {}),
    }
  }
  return Object.keys(overrides).length ? overrides : undefined
}
