import { isLeft } from 'fp-ts/lib/Either'

import * as t from '../src/index'
import { getFormHints, groupFormHints, type FormHint } from '../src/PathReporter'

export const MATRIX_CASES = 3000
export const PERF_GATE_MS = 5
export const PERF_TARGET_MS = 3

const FIELD_POOL = [
  'name',
  'age',
  'email',
  'score',
  'title',
  'code',
  'status',
  'count',
  'label',
  'city',
  'role',
  'uid',
  'token',
  'channel',
  'category',
  'price',
  'quantity',
  'active',
  'createdAt'
]

const CORRUPT_VALUES: ReadonlyArray<unknown> = [42, 3.14, true, false, null, [], { unexpected: true }]

interface ExtraDef {
  readonly key: string
  readonly codec: t.Mixed
  readonly value: unknown
}

interface CaseSnapshot {
  readonly seed: number
  readonly wrapperKeys: ReadonlyArray<string>
  readonly outerKey: string
  readonly innerKey: string
  readonly candidateCount: number
  readonly memberCount: number
  readonly corruption: string
  readonly expectedPath: ReadonlyArray<string>
}

export interface MatrixReport {
  readonly total: number
  readonly segmentMismatchCases: number
  readonly falsePositives: number
  readonly unionCoverageFailures: number
  readonly crossSegmentFailures: number
  readonly intersectionFrameFailures: number
  readonly pathGroundTruthFailures: number
  readonly mismatchSamples: ReadonlyArray<string>
  readonly unionHintTotal: number
  readonly unionGroupCount: number
  readonly maxCandidateCount: number
  readonly candidateCountDistribution: Record<number, number>
  readonly p50Ms: number
  readonly p99Ms: number
  readonly p999Ms: number
  readonly maxMs: number
  readonly perfSamples: number
  readonly text: string
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function randomInt(rnd: () => number, min: number, max: number): number {
  return min + Math.floor(rnd() * (max - min + 1))
}

function pick<T>(rnd: () => number, values: ReadonlyArray<T>): T {
  return values[Math.floor(rnd() * values.length)]
}

function drawDistinctKeys(rnd: () => number, count: number, exclude: ReadonlyArray<string> = []): Array<string> {
  const available = FIELD_POOL.filter((key) => exclude.indexOf(key) === -1)
  const result: Array<string> = []
  while (result.length < count) {
    const key = pick(rnd, available)
    if (result.indexOf(key) === -1) {
      result.push(key)
    }
  }
  return result
}

function pathSignature(path: ReadonlyArray<{ readonly kind: string; readonly key: string }>): string {
  return path.map((segment) => `${segment.kind}:${segment.key}`).join('/')
}

function percentile(sorted: ReadonlyArray<number>, quantile: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil(quantile * sorted.length) - 1)]
}

function nowMilliseconds(): number {
  const globalScope = globalThis as unknown as { performance?: { now?: () => number } }
  if (globalScope.performance !== undefined && typeof globalScope.performance.now === 'function') {
    return globalScope.performance.now()
  }
  return Date.now()
}

function benchmarkDecode(schema: t.Any, input: unknown, samples: number, warmup: number) {
  for (let i = 0; i < warmup; i++) {
    schema.decode(input as any)
  }
  const times: Array<number> = []
  for (let i = 0; i < samples; i++) {
    const start = nowMilliseconds()
    schema.decode(input as any)
    times.push(nowMilliseconds() - start)
  }
  times.sort((a, b) => a - b)
  return {
    p50Ms: percentile(times, 0.5),
    p99Ms: percentile(times, 0.99),
    p999Ms: percentile(times, 0.999),
    maxMs: times[times.length - 1],
    samples
  }
}

interface BuiltCase {
  readonly snapshot: CaseSnapshot
  readonly setSchema: t.Any
  readonly unionSchema: t.Any
  readonly intersectionSchema: t.Any
  readonly input: unknown
}

function buildCase(seed: number): BuiltCase {
  const rnd = mulberry32(seed)
  const wrapperDepth = randomInt(rnd, 0, 2)
  const wrapperKeys = drawDistinctKeys(rnd, wrapperDepth)
  const [outerKey, innerKey] = drawDistinctKeys(rnd, 2, wrapperKeys)
  const extraKeys = drawDistinctKeys(rnd, randomInt(rnd, 0, 3), [...wrapperKeys, outerKey, innerKey])

  const extraDefs: Array<ExtraDef> = extraKeys.map((key) => {
    const kind = randomInt(rnd, 0, 2)
    if (kind === 0) {
      return { key, codec: t.string, value: pick(rnd, ['alpha', 'beta', 'gamma', 'delta', 'epsilon']) }
    }
    if (kind === 1) {
      return { key, codec: t.number, value: randomInt(rnd, 1, 9999) }
    }
    return { key, codec: t.boolean, value: rnd() > 0.5 }
  })

  const targetCodec = t.string
  const innerProps: Record<string, t.Mixed> = { [innerKey]: targetCodec }
  for (const extra of extraDefs) {
    innerProps[extra.key] = extra.codec
  }
  const innerSet = t.type(innerProps)
  const holderSet = t.type({ [outerKey]: innerSet })

  const candidateCount = randomInt(rnd, 2, 5)
  const candidates: Array<t.Mixed> = []
  for (let candidate = 0; candidate < candidateCount; candidate++) {
    const props: Record<string, t.Mixed> = { [innerKey]: targetCodec }
    for (const extra of extraDefs) {
      if (candidate === 0 || rnd() > 0.35) {
        props[extra.key] = extra.codec
      }
    }
    candidates.push(t.type(props))
  }
  const holderUnion = t.type({
    [outerKey]: t.union(candidates as any)
  })

  const members: Array<t.Mixed> = [t.type({ [innerKey]: targetCodec })]
  for (const extra of extraDefs) {
    members.push(t.type({ [extra.key]: extra.codec }))
  }
  const holderIntersection = t.type({
    [outerKey]: t.intersection(members as any)
  })

  const wrap = (node: t.Any): t.Any => wrapperKeys.reduceRight<t.Any>((child, key) => t.type({ [key]: child }), node)

  const corruption = rnd() > 0.25 ? 'value' : 'missing'
  const targetInner: Record<string, unknown> = {}
  for (const extra of extraDefs) {
    targetInner[extra.key] = extra.value
  }
  if (corruption === 'value') {
    targetInner[innerKey] = pick(rnd, CORRUPT_VALUES)
  }

  let input: unknown = { [outerKey]: targetInner }
  for (let i = wrapperKeys.length - 1; i >= 0; i--) {
    input = { [wrapperKeys[i]]: input }
  }

  const expectedPath = [...wrapperKeys, outerKey, innerKey].map((key) => `field:${key}`)
  return {
    snapshot: {
      seed,
      wrapperKeys,
      outerKey,
      innerKey,
      candidateCount,
      memberCount: members.length,
      corruption,
      expectedPath
    },
    setSchema: wrap(holderSet),
    unionSchema: wrap(holderUnion),
    intersectionSchema: wrap(holderIntersection),
    input
  }
}

interface CaseCounters {
  segmentMismatch: number
  falsePositives: number
  unionCoverage: number
  crossSegment: number
  intersectionFrame: number
  groundTruth: number
  unionHintTotal: number
  unionGroupCount: number
  maxCandidateCount: number
  candidateDistribution: Record<number, number>
  samples: Array<string>
}

function recordSample(counters: CaseCounters, message: string): void {
  if (counters.samples.length < 12) {
    counters.samples.push(message)
  }
}

function checkCase(build: BuiltCase, counters: CaseCounters): void {
  const { snapshot } = build
  counters.candidateDistribution[snapshot.candidateCount] =
    (counters.candidateDistribution[snapshot.candidateCount] ?? 0) + 1
  counters.maxCandidateCount = Math.max(counters.maxCandidateCount, snapshot.candidateCount)

  const setResult = build.setSchema.decode(build.input as any)
  const unionResult = build.unionSchema.decode(build.input as any)
  const intersectionResult = build.intersectionSchema.decode(build.input as any)

  if (!isLeft(setResult) || !isLeft(unionResult) || !isLeft(intersectionResult)) {
    counters.falsePositives++
    recordSample(
      counters,
      `seed=${snapshot.seed} false-positive set=${isLeft(setResult) ? 'left' : 'right'} union=${
        isLeft(unionResult) ? 'left' : 'right'
      } intersection=${isLeft(intersectionResult) ? 'left' : 'right'}`
    )
    return
  }

  const setHints = getFormHints(setResult.left)
  const unionHints = getFormHints(unionResult.left)
  const intersectionHints = getFormHints(intersectionResult.left)
  counters.unionHintTotal += unionHints.length
  counters.unionGroupCount += groupFormHints(unionHints).length

  const expectedSignature = snapshot.expectedPath.join('/')
  let caseMismatch = false

  for (const hint of setHints) {
    if (pathSignature(hint.path) !== expectedSignature) {
      counters.groundTruth++
      caseMismatch = true
      recordSample(counters, `seed=${snapshot.seed} set path=${pathSignature(hint.path)} expected=${expectedSignature}`)
    }
  }

  for (const hint of unionHints) {
    if (pathSignature(hint.path) !== expectedSignature) {
      caseMismatch = true
      recordSample(
        counters,
        `seed=${snapshot.seed} union path=${pathSignature(hint.path)} expected=${expectedSignature} message=${
          hint.message
        }`
      )
    }
    const unionBranches = hint.branches.filter((branch) => branch.combinator === 'union')
    for (const branch of unionBranches) {
      if (hint.path.some((segment) => segment.key === String(branch.index))) {
        counters.crossSegment++
        caseMismatch = true
        recordSample(
          counters,
          `seed=${snapshot.seed} candidate index ${branch.index} leaked into path ${pathSignature(hint.path)}`
        )
      }
    }
  }

  const coveredIndices = new Set<number>()
  for (const hint of unionHints) {
    for (const branch of hint.branches) {
      if (branch.combinator === 'union') {
        coveredIndices.add(branch.index)
      }
    }
  }
  for (let index = 0; index < snapshot.candidateCount; index++) {
    if (!coveredIndices.has(index)) {
      counters.unionCoverage++
      caseMismatch = true
      recordSample(counters, `seed=${snapshot.seed} union candidate ${index} has no hint`)
    }
  }

  const unionGroups = groupFormHints(unionHints)
  const targetGroup = unionGroups.find((group) => pathSignature(group.path) === expectedSignature)
  if (targetGroup === undefined || targetGroup.hints.length !== snapshot.candidateCount) {
    counters.unionCoverage++
    caseMismatch = true
    recordSample(
      counters,
      `seed=${snapshot.seed} union field group hints=${targetGroup?.hints.length ?? 0} expected=${
        snapshot.candidateCount
      }`
    )
  }

  for (const hint of intersectionHints) {
    if (pathSignature(hint.path) !== expectedSignature) {
      caseMismatch = true
      recordSample(
        counters,
        `seed=${snapshot.seed} intersection path=${pathSignature(hint.path)} expected=${expectedSignature}`
      )
    }
    if (!hint.branches.some((branch) => branch.combinator === 'intersection' && branch.index === 0)) {
      counters.intersectionFrame++
      caseMismatch = true
      recordSample(counters, `seed=${snapshot.seed} intersection member frame missing in hint`)
    }
  }
  const rawMemberFrame = intersectionResult.left.some((error) =>
    error.context.some((entry) => entry.segment === 'member' && entry.key === '0')
  )
  if (!rawMemberFrame) {
    counters.intersectionFrame++
    caseMismatch = true
    recordSample(counters, `seed=${snapshot.seed} intersection raw context has no member:0 frame`)
  }

  if (caseMismatch) {
    counters.segmentMismatch++
  }
}

function buildPerfSchema(): { schema: t.Any; input: unknown } {
  const target = t.type({ id: t.string, label: t.string })
  const candidates = [
    t.type({ order: target, age: t.number, active: t.boolean }),
    t.type({ order: target, age: t.number }),
    t.type({ order: target, active: t.boolean }),
    t.type({ order: target })
  ]
  const schema = t.type({
    gateway: t.type({
      request: t.type({ body: t.union(candidates as any) })
    })
  })
  const input = {
    gateway: { request: { body: { order: { id: 7, label: true }, age: 'x', active: 'yes' } } }
  }
  return { schema, input }
}

export function runPathMatrix(cases: number = MATRIX_CASES): MatrixReport {
  const counters: CaseCounters = {
    segmentMismatch: 0,
    falsePositives: 0,
    unionCoverage: 0,
    crossSegment: 0,
    intersectionFrame: 0,
    groundTruth: 0,
    unionHintTotal: 0,
    unionGroupCount: 0,
    maxCandidateCount: 0,
    candidateDistribution: {},
    samples: []
  }

  for (let seed = 1; seed <= cases; seed++) {
    checkCase(buildCase(seed * 2654435761), counters)
  }

  const perf = buildPerfSchema()
  const timing = benchmarkDecode(perf.schema, perf.input, 3000, 500)

  const gatePass = timing.p99Ms < PERF_GATE_MS
  const targetPass = timing.p99Ms <= PERF_TARGET_MS
  const lines = [
    '[path-matrix] cases=' + cases + ' seeds=deterministic',
    `[parity] segment-mismatch-cases=${counters.segmentMismatch} false-positives=${counters.falsePositives} ground-truth-path-failures=${counters.groundTruth}`,
    `[union] total-candidate-hints=${counters.unionHintTotal} logical-field-groups=${counters.unionGroupCount} max-candidates=${counters.maxCandidateCount} coverage-failures=${counters.unionCoverage} index-leak-into-path=${counters.crossSegment}`,
    `[intersection] member-frame-failures=${counters.intersectionFrame}`,
    `[perf] single-decode samples=${timing.samples} warmup=500 p50=${timing.p50Ms.toFixed(
      4
    )}ms p99=${timing.p99Ms.toFixed(4)}ms p999=${timing.p999Ms.toFixed(4)}ms max=${timing.maxMs.toFixed(
      4
    )}ms gate<${PERF_GATE_MS}ms=${gatePass ? 'PASS' : 'FAIL'} target<=${PERF_TARGET_MS}ms=${
      targetPass ? 'PASS' : 'INFO'
    }`,
    counters.samples.length > 0
      ? `[samples]\n${counters.samples.map((sample) => '  ' + sample).join('\n')}`
      : '[samples] none'
  ]

  return {
    total: cases,
    segmentMismatchCases: counters.segmentMismatch,
    falsePositives: counters.falsePositives,
    unionCoverageFailures: counters.unionCoverage,
    crossSegmentFailures: counters.crossSegment,
    intersectionFrameFailures: counters.intersectionFrame,
    pathGroundTruthFailures: counters.groundTruth,
    mismatchSamples: counters.samples,
    unionHintTotal: counters.unionHintTotal,
    unionGroupCount: counters.unionGroupCount,
    maxCandidateCount: counters.maxCandidateCount,
    candidateCountDistribution: counters.candidateDistribution,
    p50Ms: timing.p50Ms,
    p99Ms: timing.p99Ms,
    p999Ms: timing.p999Ms,
    maxMs: timing.maxMs,
    perfSamples: timing.samples,
    text: lines.join('\n')
  }
}

export type { FormHint }
