import { exportSTEP, measureVolume } from 'replicad';

export function exportSolids(parts, oc, own) {
	const meshes = [],
		files = [];
	for (const { shape, name, color } of parts) {
		const solids = shape.solids,
			check = new oc.BRepCheck_Analyzer(shape.wrapped, true);
		try {
			if (solids.length !== 1 || !check.IsValid() || measureVolume(shape) <= 0)
				throw Error(name + ' 需要是一个连通的有效实体，请检查开孔或零件连接。');
		} finally {
			check.delete();
			solids.forEach((s) => s.delete());
		}
		const { vertices, triangles } = shape.mesh({ tolerance: 0.06, angularTolerance: 0.2 });
		meshes.push({
			xyz: Float32Array.from(vertices),
			indices: Uint32Array.from(triangles),
			color,
			name,
			bounds: own(shape.boundingBox).bounds,
		});
	}
	const step = exportSTEP(
		parts.map(({ shape, name, stepName, color }) => ({ shape, name: stepName ?? name, color })),
	);
	for (const { shape, name, printFace } of parts) {
		// STEP and the viewport retain assembly coordinates. Each STL sits on Z=0.
		const oriented = printFace === 'top' ? own(shape.rotate(180, [0, 0, 0], [1, 0, 0])) : shape;
		const [low] = own(oriented.boundingBox).bounds;
		const printable = own(oriented.translate(low.map((v) => -v)));
		files.push({
			name,
			stl: printable.blobSTL({ binary: true, tolerance: 0.04, angularTolerance: 0.18 }),
		});
	}
	return { meshes, step, files };
}
