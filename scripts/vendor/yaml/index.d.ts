// What archlens uses of the vendored yaml library (its own types are not vendored).
export function parse(src: string): unknown;
export function stringify(value: unknown, options?: { lineWidth?: number }): string;
export interface Scalar { value: unknown; type?: string }
export class Document {
  constructor(value: unknown);
  toString(options?: { lineWidth?: number }): string;
}
export function visit(doc: Document, visitor: { Scalar(key: unknown, node: Scalar): void }): void;
export class LineCounter { linePos(offset: number): { line: number; col: number } }
/** `range` is missing on a node that did not come from a text. */
export interface Node { range?: [number, number, number] | null }
export interface ParsedDocument {
  errors: Error[]; contents: Node | null;
  toJS(options?: { maxAliasCount?: number }): unknown;
  getIn(path: Iterable<unknown>, keepScalar: true): Node | null | undefined;
}
export function parseAllDocuments(src: string, options?: { lineCounter?: LineCounter; uniqueKeys?: boolean }): Iterable<ParsedDocument>;
