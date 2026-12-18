// Vite (inside Vitest) inlines `import text from './file?raw'` as the file's text. Declared here so tests can read
// demo files without Node type definitions, which the workspace does not install.
declare module '*?raw' {
  const content: string;
  export default content;
}
