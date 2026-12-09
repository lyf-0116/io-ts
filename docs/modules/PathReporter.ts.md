---
title: PathReporter.ts
nav_order: 10
parent: Modules
---

## PathReporter overview

Added in v1.0.0

---

<h2 class="text-delta">Table of contents</h2>

- [utils](#utils)
  - [FormBranch (interface)](#formbranch-interface)
  - [FormFieldGroup (interface)](#formfieldgroup-interface)
  - [FormHint (interface)](#formhint-interface)
  - [FormPathSegment (interface)](#formpathsegment-interface)
  - [PathReporter](#pathreporter)
  - [failure](#failure)
  - [getFormBranches](#getformbranches)
  - [getFormHint](#getformhint)
  - [getFormHints](#getformhints)
  - [getFormPath](#getformpath)
  - [groupFormHints](#groupformhints)
  - [success](#success)

---

# utils

## FormBranch (interface)

A combinator frame that produced an error but is not part of the data path:
a union candidate or an intersection member ordinal. The ordinal stays in
this attribution structure instead of being treated as a field name.

**Signature**

```ts
export interface FormBranch {
  readonly combinator: 'union' | 'intersection'
  readonly index: number
  readonly typeName: string
}
```

Added in v2.2.23

## FormFieldGroup (interface)

Hints that share one logical form path, for example the per-candidate
hints of a union that all fail on the same field.

**Signature**

```ts
export interface FormFieldGroup {
  readonly path: ReadonlyArray<FormPathSegment>
  readonly hints: Array<FormHint>
}
```

Added in v2.2.23

## FormHint (interface)

A frontend-ready hint derived from a single {@link ValidationError}: the
logical form path with uniform segment count across entries, the combinator
branches that produced it and the unchanged reporter message.

**Signature**

```ts
export interface FormHint {
  readonly value: unknown
  readonly path: ReadonlyArray<FormPathSegment>
  readonly branches: ReadonlyArray<FormBranch>
  readonly message: string
}
```

Added in v2.2.23

## FormPathSegment (interface)

A single segment of the logical field path a frontend form binds a control
to. `field` segments are object property or record keys; `index` segments
are array or tuple positions.

**Signature**

```ts
export interface FormPathSegment {
  readonly kind: 'field' | 'index'
  readonly key: string
  readonly typeName: string
}
```

Added in v2.2.23

## PathReporter

**Signature**

```ts
export declare const PathReporter: Reporter<string[]>
```

Added in v1.0.0

## failure

**Signature**

```ts
export declare function failure(es: Array<ValidationError>): Array<string>
```

Added in v1.0.0

## getFormBranches

Returns the union candidate and intersection member frames crossed by an
error, ordered from the outermost combinator to the innermost.

**Signature**

```ts
export declare function getFormBranches(error: ValidationError): ReadonlyArray<FormBranch>
```

Added in v2.2.23

## getFormHint

Builds the frontend-ready hint for one validation error.

**Signature**

```ts
export declare function getFormHint(error: ValidationError): FormHint
```

Added in v2.2.23

## getFormHints

Builds frontend-ready hints for every error in a validation failure.

**Signature**

```ts
export declare function getFormHints(errors: ReadonlyArray<ValidationError>): Array<FormHint>
```

Added in v2.2.23

## getFormPath

Projects the logical form path from a validation error context. Frames
tagged as `property` or `index` become path segments; `candidate` and
`member` frames are combinator branches and are returned separately by
{@link getFormBranches}. Untagged frames carrying a non-empty key (contexts
built through the public `appendContext` helper or custom codecs) keep
their legacy meaning as field segments; the empty root entry is skipped.

**Signature**

```ts
export declare function getFormPath(error: ValidationError): ReadonlyArray<FormPathSegment>
```

Added in v2.2.23

## groupFormHints

Groups hints by their logical form path, so several union candidates that
fail on the same field collapse into one form field group while each
candidate keeps its own branch attribution and message.

**Signature**

```ts
export declare function groupFormHints(hints: ReadonlyArray<FormHint>): Array<FormFieldGroup>
```

Added in v2.2.23

## success

**Signature**

```ts
export declare function success(): Array<string>
```

Added in v1.0.0
