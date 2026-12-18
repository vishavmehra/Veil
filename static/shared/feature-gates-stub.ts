// Stand-in for @atlaskit/feature-gate-js-client in the three bundles. Atlaskit's button, lozenge and primitives ask it
// "is this gate on?" through @atlaskit/platform-feature-flags and the React Compiler gate, and importing it pulls the
// whole Statsig client and the Feature Flag Platform client (about 430 kB of the 1.4 MB before minification) into
// every bundle. A Forge frame never initialises that client, and an uninitialised client answers exactly what is below:
// every gate off, every experiment at its default, "initialise" never completed. So the answers do not change; the
// code and the console warning it prints on the first gate check do. The build swaps this file in for the package
// (static/vite.base.ts). test/ui/feature-gates-stub.test.ts fails if an Atlaskit package starts using another method.
const FeatureGates = {
  checkGate: (): boolean => false,
  getExperimentValue: <T>(_experiment: string, _parameter: string, defaultValue: T): T => defaultValue,
  initializeCompleted: (): boolean => false,
};

export default FeatureGates;
