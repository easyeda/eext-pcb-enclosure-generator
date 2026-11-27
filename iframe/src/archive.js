import JSZip from 'jszip/dist/jszip.min.js';

export function filenameStem(name) {
	return (
		Array.from(name.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_'))
			.slice(0, 64)
			.join('')
			.trim()
			.replace(/[. ]+$/, '') || 'PCB'
	);
}

export async function designArchive(output, stem) {
	const zip = new JSZip();
	zip.file(stem + '.step', await output.step.arrayBuffer());
	for (const [i, part] of output.files.entries()) {
		const prefix = String(i + 1).padStart(2, '0');
		zip.file(prefix + '-' + filenameStem(part.name) + '.stl', await part.stl.arrayBuffer());
	}
	return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } });
}
