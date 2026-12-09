/**
 * @since 1.0.0
 */
import { fold } from 'fp-ts/lib/Either'

import { Context, ContextSegmentKind, getFunctionName, ValidationError } from '.'
import { Reporter } from './Reporter'

function stringify(v: any): string {
  if (typeof v === 'function') {
    return getFunctionName(v)
  }
  if (typeof v === 'number' && !isFinite(v)) {
    if (isNaN(v)) {
      return 'NaN'
    }
    return v > 0 ? 'Infinity' : '-Infinity'
  }
  return JSON.stringify(v)
}

function getContextPath(context: Context): string {
  return context.map(({ key, type }) => `${key}: ${type.name}`).join('/')
}

function getMessage(e: ValidationError): string {
  return e.message !== undefined
    ? e.message
    : `Invalid value ${stringify(e.value)} supplied to ${getContextPath(e.context)}`
}

/**
 * A single segment of the logical field path a frontend form binds a control
 * to. `field` segments are object property or record keys; `index` segments
 * are array or tuple positions.
 *
 * @since 2.2.23
 */
export interface FormPathSegment {
  readonly kind: 'field' | 'index'
  readonly key: string
  readonly typeName: string
}

/**
 * A combinator frame that produced an error but is not part of the data path:
 * a union candidate or an intersection member ordinal. The ordinal stays in
 * this attribution structure instead of being treated as a field name.
 *
 * @since 2.2.23
 */
export interface FormBranch {
  readonly combinator: 'union' | 'intersection'
  readonly index: number
  readonly typeName: string
}

/**
 * A frontend-ready hint derived from a single {@link ValidationError}: the
 * logical form path with uniform segment count across entries, the combinator
 * branches that produced it and the unchanged reporter message.
 *
 * @since 2.2.23
 */
export interface FormHint {
  readonly value: unknown
  readonly path: ReadonlyArray<FormPathSegment>
  readonly branches: ReadonlyArray<FormBranch>
  readonly message: string
}

const isCombinatorSegment = (segment: ContextSegmentKind | undefined): segment is 'candidate' | 'member' =>
  segment === 'candidate' || segment === 'member'

/**
 * Projects the logical form path from a validation error context. Frames
 * tagged as `property` or `index` become path segments; `candidate` and
 * `member` frames are combinator branches and are returned separately by
 * {@link getFormBranches}. Untagged frames carrying a non-empty key (contexts
 * built through the public `appendContext` helper or custom codecs) keep
 * their legacy meaning as field segments; the empty root entry is skipped.
 *
 * @since 2.2.23
 */
export function getFormPath(error: ValidationError): ReadonlyArray<FormPathSegment> {
  const path: Array<FormPathSegment> = []
  for (const entry of error.context) {
    if (entry.segment === 'property' || entry.segment === 'index') {
      path.push({ kind: entry.segment === 'index' ? 'index' : 'field', key: entry.key, typeName: entry.type.name })
    } else if (entry.segment === undefined && entry.key !== '') {
      path.push({ kind: 'field', key: entry.key, typeName: entry.type.name })
    }
  }
  return path
}

/**
 * Returns the union candidate and intersection member frames crossed by an
 * error, ordered from the outermost combinator to the innermost.
 *
 * @since 2.2.23
 */
export function getFormBranches(error: ValidationError): ReadonlyArray<FormBranch> {
  const branches: Array<FormBranch> = []
  for (const entry of error.context) {
    if (isCombinatorSegment(entry.segment)) {
      branches.push({
        combinator: entry.segment === 'candidate' ? 'union' : 'intersection',
        index: Number(entry.key),
        typeName: entry.type.name
      })
    }
  }
  return branches
}

/**
 * Builds the frontend-ready hint for one validation error.
 *
 * @since 2.2.23
 */
export function getFormHint(error: ValidationError): FormHint {
  return {
    value: error.value,
    path: getFormPath(error),
    branches: getFormBranches(error),
    message: getMessage(error)
  }
}

/**
 * Builds frontend-ready hints for every error in a validation failure.
 *
 * @since 2.2.23
 */
export function getFormHints(errors: ReadonlyArray<ValidationError>): Array<FormHint> {
  return errors.map(getFormHint)
}

/**
 * Hints that share one logical form path, for example the per-candidate
 * hints of a union that all fail on the same field.
 *
 * @since 2.2.23
 */
export interface FormFieldGroup {
  readonly path: ReadonlyArray<FormPathSegment>
  readonly hints: Array<FormHint>
}

/**
 * Groups hints by their logical form path, so several union candidates that
 * fail on the same field collapse into one form field group while each
 * candidate keeps its own branch attribution and message.
 *
 * @since 2.2.23
 */
export function groupFormHints(hints: ReadonlyArray<FormHint>): Array<FormFieldGroup> {
  const groups: Array<FormFieldGroup> = []
  const groupByPath = new Map<string, number>()
  for (const hint of hints) {
    const pathKey = hint.path.map((segment) => `${segment.kind}:${segment.key}`).join('/')
    const groupIndex = groupByPath.get(pathKey)
    if (groupIndex === undefined) {
      groupByPath.set(pathKey, groups.length)
      groups.push({ path: hint.path, hints: [hint] })
    } else {
      groups[groupIndex].hints.push(hint)
    }
  }
  return groups
}

/**
 * @since 1.0.0
 */
export function failure(es: Array<ValidationError>): Array<string> {
  return es.map(getMessage)
}

/**
 * @since 1.0.0
 */
export function success(): Array<string> {
  return ['No errors!']
}

/**
 * @since 1.0.0
 */
export const PathReporter: Reporter<Array<string>> = {
  report: fold(failure, success)
}
