import type { CodedError } from './coded-error.ts';
import type { ModelElement } from './model.ts';
import type { C4Kind } from './registry.ts';

export function viewError(code: string, message: string, hint?: string): CodedError {
  const err: CodedError = new Error(`${code}: ${message}${hint ? ` (${hint})` : ''}`);
  err.code = code;
  err.hint = hint;
  return err;
}

/** Filter patterns: "<id>", "tag:<tag>", "type:<archimate type | c4 kind>", "layer:<layer>", "external". */
export function matchesPattern(el: ModelElement | null | undefined, pattern: string, kindOf: (el: ModelElement) => C4Kind | null = () => null): boolean {
  if (!el) return false;
  if (pattern === 'external') return !!el.c4?.external;
  const [k, v] = pattern.includes(':') ? pattern.split(':', 2) : [null, pattern];
  if (k === 'tag') return el.tags.some(t => t.toLowerCase() === v!.toLowerCase());
  if (k === 'type') return el.type === v || kindOf(el) === v || el.c4?.kind === v;
  if (k === 'layer') return el.layer === v;
  return el.id === pattern;
}
