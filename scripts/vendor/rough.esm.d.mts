// What archlens uses of the vendored rough.js (its own types are not vendored).
export interface Options {
  roughness?: number; bowing?: number; strokeWidth?: number; seed?: number;
  fill?: string; fillStyle?: string; fillWeight?: number; hachureAngle?: number; hachureGap?: number;
}
/** What a shape gives and toPaths takes. */
export interface Drawable { shape: string; options: Options; sets: unknown[] }
export interface PathInfo { d: string; stroke: string; strokeWidth: number; fill?: string }
export interface Generator {
  line(x1: number, y1: number, x2: number, y2: number, options?: Options): Drawable;
  circle(x: number, y: number, diameter: number, options?: Options): Drawable;
  path(d: string, options?: Options): Drawable;
  toPaths(drawable: Drawable): PathInfo[];
}
declare const rough: { generator(): Generator };
export default rough;
