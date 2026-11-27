import loadReader from 'occt-import-js';
import { unpack } from './assembly.js';
import { buildShell } from './solid.js';
import { importSTEP } from 'replicad';
import { buildFreeCAD } from './free-cad.js';
import { kernel } from './kernel.js';
let reader, builder, assembly, assemblyId;
self.onmessage = async ({ data }) => {
	try {
		let value;
		if (data.op === 'read') {
			reader ??= await loadReader({ wasmBinary: data.wasm });
			const imported = reader.ReadStepFile(new Uint8Array(data.source), {
				linearUnit: 'millimeter',
				linearDeflectionType: 'absolute_value',
				linearDeflection: 0.035,
				angularDeflection: 0.22,
			});
			value = unpack(imported);
		} else {
			builder ??= await kernel(data.wasm);
			if (data.op === 'free') {
				if (assemblyId !== data.assemblyId) {
					const next = await importSTEP(data.file);
					assembly?.delete();
					assembly = next;
					assemblyId = data.assemblyId;
				}
				let lastUpdate = 0;
				value = buildFreeCAD(data.program, builder, assembly, (label, done, total) => {
					const now = performance.now();
					if (done > 0 && done < total && now - lastUpdate < 80) return;
					lastUpdate = now;
					self.postMessage({ progress: { label, done, total } });
				});
			} else value = buildShell(data.design, builder);
		}
		const meshes = value.parts ?? [...value.meshes, ...(value.overlaps ?? [])];
		self.postMessage(
			{ value },
			meshes.flatMap((m) => [m.xyz.buffer, m.indices.buffer]),
		);
	} catch (e) {
		self.postMessage({
			error: e instanceof Error ? e.message : 'CAD 运算失败，请检查 STEP 或开孔尺寸。',
		});
	}
};
