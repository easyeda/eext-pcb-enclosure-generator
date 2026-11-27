import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const out = 'dist/iframe';
await mkdir(out, { recursive: true });
await mkdir('build/dist', { recursive: true });

const options = {
	bundle: true,
	format: 'iife',
	platform: 'browser',
	target: 'chrome120',
	minify: true,
	legalComments: 'inline',
	external: ['node:*', 'fs', 'path', 'crypto'],
	define: { 'import.meta.url': 'globalThis.location.href' },
};

const [panel, template, css] = await Promise.all([
	build({ ...options, entryPoints: ['iframe/src/studio.js'], write: false }),
	readFile('iframe/index.html', 'utf8'),
	readFile('iframe/studio.css', 'utf8'),
	build({ ...options, entryPoints: ['iframe/src/worker.js'], outfile: out + '/engine.js' }),
	copyFile('node_modules/occt-import-js/dist/occt-import-js.wasm', out + '/reader.wasm'),
	copyFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')), out + '/builder.wasm'),
]);

// Keep the panel self-contained when opened by the EDA host.
const js = panel.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const styleTag = /<link\s+rel="stylesheet"\s+href="studio\.css"\s*\/?>/;
const scriptTag = /<script\s+type="module"\s+src="\.\/src\/studio\.js"\s*><\/script>/;
if (!styleTag.test(template) || !scriptTag.test(template)) {
	throw new Error('The iframe template is missing its stylesheet or module entry.');
}
const html = template
	.replace(styleTag, () => '<style>' + css + '</style>')
	.replace(scriptTag, () => '<script>' + js + '</script>');
await writeFile(out + '/index.html', html);

const notices = [
	['three', 'three/LICENSE'],
	['replicad', 'replicad/LICENSE'],
	['replicad-opencascadejs', 'replicad-opencascadejs/LICENSE'],
	['flatbush', 'flatbush/LICENSE'],
	['flatqueue', 'flatqueue/LICENSE'],
	['opentype.js', 'opentype.js/LICENSE'],
	['occt-import-js', 'occt-import-js/dist/license.occt-import-js.txt'],
	['Open CASCADE Technology', 'occt-import-js/dist/license.occt.txt'],
	['JSZip', 'jszip/LICENSE.markdown'],
	['pako', 'pako/LICENSE'],
];
const texts = await Promise.all(
	notices.map(async ([name, file]) => name + '\n\n' + (await readFile('node_modules/' + file, 'utf8'))),
);
await writeFile('dist/THIRD-PARTY-NOTICES.txt', texts.join('\n\n'));
