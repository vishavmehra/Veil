// Ambient types for the Vite import forms the bundles use. (`vite/client` would clash with the `?raw`
// declaration in test/helpers/raw.d.ts, so only what is needed is declared.)
declare module '*?url' {
  const url: string;
  export default url;
}

declare module '*.css';

// vite.base.ts runs in Node while the build starts; @types/node is not installed (see test/helpers/node-*.d.ts).
declare module 'node:url' {
  export function fileURLToPath(url: URL | string): string;
}
