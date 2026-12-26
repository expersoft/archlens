// What archlens uses of the vendored yaml library (its own types are not vendored).
export function parse(src: string): unknown;
export function stringify(value: unknown, options?: { lineWidth?: number }): string;
export interface Scalar { value: unknown; type?: string }
export class Document {
  constructor(value: unknown);
  toString(options?: { lineWidth?: number }): string;
}
export function visit(doc: Document, visitor: { Scalar(key: unknown, node: Scalar): void }): void;
