const { register } = require('node:module');
const { pathToFileURL } = require('node:url');
const { isMainThread } = require('node:worker_threads');

// Older Node versions need a loader to run the SDK's TypeScript ES modules.
if (isMainThread && !process.features.typescript) {
	register('ts-node/esm/transpile-only', pathToFileURL(__filename));
}
