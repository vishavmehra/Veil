// Types for scripts/check-bundles.mjs, so the tests can import it under strict TypeScript.
export interface BundleFile {
  file: string;
  raw: number;
  gzip: number;
  firstPaint: boolean;
}
export interface BundleMeasure {
  files: BundleFile[];
  firstPaintRaw: number;
  firstPaintGzip: number;
  totalRaw: number;
}
export const BUDGETS: Record<string, { firstPaintGzip: number; anyChunkGzip?: number }>;
export const NO_PROVER_IN: string[];
export function listFiles(dir: string): string[];
export function htmlFiles(html: string): string[];
export function staticImports(code: string): string[];
export function firstPaintFiles(dir: string): string[];
export function measureBundle(dir: string): BundleMeasure;
export function breaches(name: string, measured: BundleMeasure): string[];
export function main(argv: readonly string[]): number;
