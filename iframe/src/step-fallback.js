import { importSTEP } from 'replicad';
import { assembleParts } from './assembly.js';

const BOARD_NAME_RE = /\b(?:pcb|board|fr4|substrate)\b|基板|电路板/i;

export function extractMeta(imported) {
	if (!imported?.meshes?.length) return null;
	const nodeNames = new Map();
	function visit(node, parent) {
		if (!node) return;
		const name = node.name || parent;
		for (const i of node.meshes ?? []) nodeNames.set(i, name);
		for (const child of node.children ?? []) visit(child, name);
	}
	visit(imported.root, '');
	const names = [];
	const colors = [];
	for (let i = 0; i < imported.meshes.length; i++) {
		const m = imported.meshes[i];
		const name = [...new Set([nodeNames.get(i), m?.name].filter(Boolean))].join(' / ').slice(0, 120);
		names.push(name);
		colors.push(Array.isArray(m?.color) ? m.color : null);
	}
	return { names, colors };
}

function extractOrderedParts(oc, rootShape) {
	const solids = [];
	const solidShellCounts = [];
	{
		const exp = new oc.TopExp_Explorer(rootShape, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
		while (exp.More()) {
			const s = oc.TopoDS.Solid(exp.Current());
			solids.push(s);
			let count = 0;
			const sexp = new oc.TopExp_Explorer(s, oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
			while (sexp.More()) {
				count++;
				sexp.Next();
			}
			sexp.delete();
			solidShellCounts.push(count);
			exp.Next();
		}
		exp.delete();
	}

	const freeShells = [];
	{
		const exp = new oc.TopExp_Explorer(rootShape, oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc.TopAbs_ShapeEnum.TopAbs_SOLID);
		while (exp.More()) {
			freeShells.push(oc.TopoDS.Shell(exp.Current()));
			exp.Next();
		}
		exp.delete();
	}

	let ordered;
	if (freeShells.length === 0) {
		ordered = solids;
	} else if (solids.length === 0) {
		ordered = freeShells;
	} else {
		ordered = [];
		let si = 0;
		let fi = 0;
		let skip = 0;
		const allShells = new oc.TopExp_Explorer(
			rootShape,
			oc.TopAbs_ShapeEnum.TopAbs_SHELL,
			oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
		);
		while (allShells.More()) {
			const sh = allShells.Current();
			if (skip > 0) {
				skip--;
			} else if (fi < freeShells.length && sh.IsSame(freeShells[fi])) {
				ordered.push(freeShells[fi++]);
			} else if (si < solids.length) {
				ordered.push(solids[si]);
				skip = Math.max(0, solidShellCounts[si] - 1);
				si++;
			}
			sh.delete();
			allShells.Next();
		}
		allShells.delete();
		while (si < solids.length) ordered.push(solids[si++]);
		while (fi < freeShells.length) ordered.push(freeShells[fi++]);
	}

	// Include any standalone faces not belonging to any shell or solid.
	const freeFaces = [];
	{
		const exp = new oc.TopExp_Explorer(rootShape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHELL);
		while (exp.More()) {
			freeFaces.push(oc.TopoDS.Face(exp.Current()));
			exp.Next();
		}
		exp.delete();
	}
	for (const f of freeFaces) ordered.push(f);
	return ordered;
}

function quickSpan(oc, shape) {
	const box = new oc.Bnd_Box();
	try {
		oc.BRepBndLib.Add(shape, box, false);
		if (box.IsVoid()) return [0, 0, 0];
		const mn = box.CornerMin();
		const mx = box.CornerMax();
		try {
			return [mx.X() - mn.X(), mx.Y() - mn.Y(), mx.Z() - mn.Z()];
		} finally {
			mn.delete();
			mx.delete();
		}
	} catch {
		return [0, 0, 0];
	} finally {
		box.delete();
	}
}

function triangulateShape(oc, shape, linDefl, angDefl) {
	const mesher = new oc.BRepMesh_IncrementalMesh(shape, linDefl, false, angDefl, false);
	mesher.delete();
	const verts = [];
	const indices = [];
	const fexp = new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
	try {
		while (fexp.More()) {
			const face = oc.TopoDS.Face(fexp.Current());
			const loc = new oc.TopLoc_Location();
			try {
				const tri = oc.BRep_Tool.Triangulation(face, loc, 0);
				if (tri) {
					try {
						const nNodes = tri.NbNodes();
						const nTris = tri.NbTriangles();
						if (nNodes > 0 && nTris > 0) {
							const base = verts.length / 3;
							const trsf = loc.Transformation();
							const reversed = face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
							try {
								for (let i = 1; i <= nNodes; i++) {
									const pt = tri.Node(i).Transformed(trsf);
									verts.push(pt.X(), pt.Y(), pt.Z());
									pt.delete();
								}
								for (let i = 1; i <= nTris; i++) {
									const t = tri.Triangle(i);
									const a = t.Value(1) - 1 + base;
									const b = t.Value(2) - 1 + base;
									const c = t.Value(3) - 1 + base;
									if (reversed) indices.push(a, c, b);
									else indices.push(a, b, c);
									t.delete();
								}
							} finally {
								trsf.delete();
							}
						}
					} finally {
						tri.delete();
					}
				}
			} finally {
				loc.delete();
				face.delete();
			}
			fexp.Next();
		}
	} finally {
		fexp.delete();
	}
	return {
		xyz: Float32Array.from(verts),
		indices: Uint32Array.from(indices),
	};
}

function meshPartIsolated(oc, shape, fine) {
	const attempts = fine
		? [
				[0.035, 0.22],
				[0.12, 0.45],
				[0.3, 0.65],
			]
		: [
				[0.12, 0.45],
				[0.3, 0.65],
			];
	for (const [lin, ang] of attempts) {
		try {
			oc.BRepTools.Clean(shape, true);
			const result = triangulateShape(oc, shape, lin, ang);
			if (result.xyz.length >= 9 && result.indices.length >= 3) return result;
		} catch {
			// Retry with coarser deflection so a single bad face never aborts the assembly.
		}
	}
	return null;
}

export async function readStepWithBuilder(sourceBytes, oc, meta, onProgress) {
	onProgress?.('正在使用兼容引擎读取 STEP 装配', 0, 0);
	const assembly = await importSTEP(new Blob([sourceBytes]));
	let shapes = [];
	try {
		shapes = extractOrderedParts(oc, assembly.wrapped);
		if (!shapes.length) throw Error('没有读到 STEP 实体。请导出带器件的 STEP 装配。');

		const metaAligned = meta && meta.names?.length === shapes.length;
		const spans = shapes.map((s) => quickSpan(oc, s));
		const areaRank = spans
			.map(([x, y], i) => [x * y, i])
			.sort((a, b) => b[0] - a[0])
			.slice(0, 5)
			.map(([, i]) => i);
		const topAreaSet = new Set(areaRank);
		const denseAssembly = shapes.length > 80;

		const parts = [];
		let lastReport = 0;
		for (let i = 0; i < shapes.length; i++) {
			const s = shapes[i];
			const name = metaAligned ? meta.names[i] : '';
			const color = metaAligned ? meta.colors[i] : null;
			const [x, y, z] = spans[i];
			const boardLike =
				!denseAssembly ||
				topAreaSet.has(i) ||
				BOARD_NAME_RE.test(name) ||
				(z >= 0.12 && z <= 6.5 && Math.min(x, y) > 2 * z && x * y >= 100);

			const meshed = meshPartIsolated(oc, s, boardLike);
			try {
				oc.BRepTools.Clean(s, true);
			} catch {}

			if (meshed) {
				const { xyz, indices } = meshed;
				const bounds = [
					[Infinity, Infinity, Infinity],
					[-Infinity, -Infinity, -Infinity],
				];
				for (let j = 0; j < xyz.length; j++) {
					const k = j % 3;
					if (xyz[j] < bounds[0][k]) bounds[0][k] = xyz[j];
					if (xyz[j] > bounds[1][k]) bounds[1][k] = xyz[j];
				}
				parts.push({
					id: 'P' + (i + 1),
					name: name || '未命名实体',
					bounds,
					xyz,
					indices,
					color,
				});
			}

			const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
			if (i + 1 === shapes.length || now - lastReport >= 100) {
				lastReport = now;
				onProgress?.('正在逐实体解析复杂 STEP', i + 1, shapes.length);
			}
		}

		const model = assembleParts(parts);
		return { model, assembly };
	} catch (e) {
		assembly.delete();
		throw e;
	} finally {
		for (const s of shapes) {
			try {
				s.delete();
			} catch {}
		}
	}
}
