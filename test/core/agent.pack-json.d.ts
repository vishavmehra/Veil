// Lets tests import packs/*.json without turning on resolveJsonModule for the whole repository.
// The value is deliberately `unknown`: validatePack is what turns it into a typed Pack.
declare module '*.pack.json' {
  const value: unknown;
  export default value;
}
