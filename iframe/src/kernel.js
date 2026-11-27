import createOC from 'replicad-opencascadejs';
import { setOC } from 'replicad';
export async function kernel(bytes) {
	const module = await WebAssembly.compile(bytes);
	const oc = await createOC({
		instantiateWasm: (imports, ready) => ready(new WebAssembly.Instance(module, imports)),
	});
	setOC(oc);
	return oc;
}
