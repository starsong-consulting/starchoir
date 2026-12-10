import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// The toolkit is a source-only devDependency (TypeScript in node_modules, which Node will
// not strip). Bundle it so built files have no unpublished or untranspiled import.
export const bundleToolkit = { name: 'bundle-toolkit', setup(b) { b.onResolve({ filter: /^@starsong\/agentic-toolkit(\/|$)/ }, args => ({ path: require.resolve(args.path) })); } };
