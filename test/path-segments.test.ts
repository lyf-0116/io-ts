import { isLeft } from 'fp-ts/lib/Either'
import { describe, expect, it } from 'vitest'

import { MATRIX_CASES, PERF_GATE_MS, runPathMatrix } from '../repro/pathMatrix'
import * as t from '../src/index'
import { getFormHints, getFormPath, groupFormHints, PathReporter } from '../src/PathReporter'

const report = runPathMatrix()

const pathKeys = (path: ReadonlyArray<{ key: string }>): Array<string> => path.map((segment) => segment.key)

describe('path segment consistency across entries (3000 randomized requests)', () => {
  it('runs exactly 3000 deterministic paired cases', () => {
    expect(MATRIX_CASES).toBe(3000)
    expect(report.total).toBe(3000)
  })

  it('reports zero segment mismatches and zero false positives', () => {
    expect(report.segmentMismatchCases).toBe(0)
    expect(report.pathGroundTruthFailures).toBe(0)
    expect(report.falsePositives).toBe(0)
    expect(report.mismatchSamples).toEqual([])
  })

  it('keeps every union candidate hint on its own branch and one field group', () => {
    expect(report.unionCoverageFailures).toBe(0)
    expect(report.crossSegmentFailures).toBe(0)
    expect(report.unionHintTotal).toBeGreaterThan(3000)
    expect(report.unionGroupCount).toBe(3000)
    expect(report.maxCandidateCount).toBe(5)
  })

  it('keeps every intersection member frame explicit', () => {
    expect(report.intersectionFrameFailures).toBe(0)
  })

  it(`keeps single-validation P99 below the accepted ${PERF_GATE_MS}ms line`, () => {
    expect(report.p99Ms).toBeLessThan(PERF_GATE_MS)
  })

  it('prints the matrix report', () => {
    // eslint-disable-next-line no-console
    console.log(`\n${report.text}\n`)
  })
})

describe('same error through the set, union and intersection entries', () => {
  const badRequest = {
    form: { name: 42, age: 'x', extra: 1 }
  }

  const setSchema = t.type({
    form: t.type({ name: t.string, age: t.number })
  })
  const unionSchema = t.type({
    form: t.union([t.type({ name: t.string }), t.type({ name: t.string, extra: t.number })])
  })
  const intersectionSchema = t.type({
    form: t.intersection([t.type({ name: t.string }), t.type({ age: t.number })])
  })

  const setResult = setSchema.decode(badRequest as any)
  const unionResult = unionSchema.decode(badRequest as any)
  const intersectionResult = intersectionSchema.decode(badRequest as any)

  const requireLeft = <A>(result: t.Validation<A>): t.Errors => {
    if (isLeft(result)) {
      return result.left
    }
    throw new Error('expected the request to fail validation')
  }
  const setErrors = requireLeft(setResult)
  const unionErrors = requireLeft(unionResult)
  const intersectionErrors = requireLeft(intersectionResult)

  it('decodes all three entries as failures', () => {
    expect(isLeft(setResult)).toBe(true)
    expect(isLeft(unionResult)).toBe(true)
    expect(isLeft(intersectionResult)).toBe(true)
  })

  it('gives the name error the same two logical segments on every entry', () => {
    const setNameHint = getFormHints(setErrors).find((hint) => pathKeys(hint.path).join('.') === 'form.name')
    const unionNameHints = getFormHints(unionErrors).filter((hint) => pathKeys(hint.path).join('.') === 'form.name')
    const intersectionNameHint = getFormHints(intersectionErrors).find(
      (hint) => pathKeys(hint.path).join('.') === 'form.name'
    )

    expect(setNameHint).toBeDefined()
    expect(intersectionNameHint).toBeDefined()
    expect(unionNameHints).toHaveLength(2)

    const expectedPath = [
      { kind: 'field', key: 'form' },
      { kind: 'field', key: 'name' }
    ]
    expect(getFormPath(setErrors[0]).map((segment) => ({ kind: segment.kind, key: segment.key }))).toEqual(expectedPath)
    for (const hint of [setNameHint, intersectionNameHint, ...unionNameHints]) {
      expect(hint?.path.map((segment) => ({ kind: segment.kind, key: segment.key }))).toEqual(expectedPath)
      expect(hint?.path).toHaveLength(2)
    }

    expect(pathKeys(setNameHint!.path)).toEqual(['form', 'name'])
    expect(pathKeys(intersectionNameHint!.path)).toEqual(['form', 'name'])
    for (const hint of unionNameHints) {
      expect(pathKeys(hint.path)).toEqual(['form', 'name'])
    }
  })

  it('attributes each union candidate without putting its ordinal in the field path', () => {
    const hints = getFormHints(unionErrors)
    const branches = hints.map((hint) => hint.branches.find((branch) => branch.combinator === 'union'))
    expect(branches.map((branch) => branch?.index)).toEqual([0, 1])
    for (const hint of hints) {
      for (const branch of hint.branches) {
        expect(hint.path.some((segment) => segment.key === String(branch.index))).toBe(false)
      }
    }

    const groups = groupFormHints(hints)
    const nameGroup = groups.find((group) => pathKeys(group.path).join('.') === 'form.name')
    expect(nameGroup?.hints).toHaveLength(2)
  })

  it('keeps the intersection member frames explicit for both fields', () => {
    const hints = getFormHints(intersectionErrors)
    const nameHint = hints.find((hint) => pathKeys(hint.path).join('.') === 'form.name')!
    const ageHint = hints.find((hint) => pathKeys(hint.path).join('.') === 'form.age')!
    expect(nameHint.branches).toEqual([{ combinator: 'intersection', index: 0, typeName: '{ name: string }' }])
    expect(ageHint.branches).toEqual([{ combinator: 'intersection', index: 1, typeName: '{ age: number }' }])
    expect(intersectionErrors.some((error) => error.context.some((entry) => entry.segment === 'member'))).toBe(true)
  })

  it('keeps the legacy reporter wording and slash segments unchanged', () => {
    expect(PathReporter.report(setResult)).toEqual([
      'Invalid value 42 supplied to : { form: { name: string, age: number } }/form: { name: string, age: number }/name: string',
      'Invalid value "x" supplied to : { form: { name: string, age: number } }/form: { name: string, age: number }/age: number'
    ])
    expect(PathReporter.report(unionResult)).toEqual([
      'Invalid value 42 supplied to : { form: ({ name: string } | { name: string, extra: number }) }/form: ({ name: string } | { name: string, extra: number })/0: { name: string }/name: string',
      'Invalid value 42 supplied to : { form: ({ name: string } | { name: string, extra: number }) }/form: ({ name: string } | { name: string, extra: number })/1: { name: string, extra: number }/name: string'
    ])
    expect(PathReporter.report(intersectionResult)).toEqual([
      'Invalid value 42 supplied to : { form: ({ name: string } & { age: number }) }/form: ({ name: string } & { age: number })/0: { name: string }/name: string',
      'Invalid value "x" supplied to : { form: ({ name: string } & { age: number }) }/form: ({ name: string } & { age: number })/1: { age: number }/age: number'
    ])
  })
})

describe('shared skeleton copy-on-write and item collection', () => {
  it('returns the original object reference when a field-set decode changes nothing', () => {
    const input = { a: 'x' }
    const result = t.type({ a: t.string }).decode(input)
    expect(isLeft(result)).toBe(false)
    if (!isLeft(result)) {
      expect(result.right).toBe(input)
    }
  })

  it('returns the original array reference when an array decode changes nothing', () => {
    const input = ['a', 'b']
    const result = t.array(t.string).decode(input)
    expect(isLeft(result)).toBe(false)
    if (!isLeft(result)) {
      expect(result.right).toBe(input)
    }
  })

  it('strips extra tuple components while keeping validated positions', () => {
    const result = t.tuple([t.string]).decode(['a', 'b'] as any)
    expect(isLeft(result)).toBe(false)
    if (!isLeft(result)) {
      expect(result.right).toEqual(['a'])
    }
  })

  it('accepts a missing optional partial field without collecting its undefined error', () => {
    const result = t.partial({ a: t.string }).decode({})
    expect(isLeft(result)).toBe(false)
    if (!isLeft(result)) {
      expect(result.right).toEqual({})
    }
  })

  it('still collects a present but invalid partial field with its path', () => {
    const result = t.partial({ a: t.string }).decode({ a: 1 } as any)
    expect(isLeft(result)).toBe(true)
    if (isLeft(result)) {
      expect(PathReporter.report(result)).toEqual(['Invalid value 1 supplied to : Partial<{ a: string }>/a: string'])
    }
  })

  it('collects record codomain errors with the record key segment', () => {
    const result = t.record(t.string, t.number).decode({ a: 'x' } as any)
    expect(isLeft(result)).toBe(true)
    if (isLeft(result)) {
      expect(PathReporter.report(result)).toEqual([
        'Invalid value "x" supplied to : { [K in string]: number }/a: number'
      ])
    }
  })
})
