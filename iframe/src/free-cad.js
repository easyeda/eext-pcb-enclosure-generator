import { draw, Plane, makeBox, makeCylinder, measureVolume } from 'replicad';
import { combineBounds } from './assembly.js';
import { exportSolids } from './export-solids.js';

const frames = {
	XY: { axis: 2, x: [1, 0, 0], normal: [0, 0, 1] },
	XZ: { axis: 1, x: [1, 0, 0], normal: [0, -1, 0] },
	YZ: { axis: 0, x: [0, 1, 0], normal: [1, 0, 0] },
};
const number = (v) => Number.isFinite(v) && Math.abs(v) <= 1e7;
const point = (p, n) => Array.isArray(p) && p.length === n && p.every(number);
const demand = (ok, why) => {
	if (!ok) throw Error(why);
};
function frame(name, at) {
	demand(number(at), '草图偏移无效');
	if (name && typeof name === 'object') {
		const { origin, x, normal } = name;
		demand(point(origin, 3) && point(x, 3) && point(normal, 3), '自定义平面需要原点、横轴和法向量');
		const n = Math.hypot(...normal),
			u = Math.hypot(...x);
		demand(
			n > 1e-6 && u > 1e-6 && Math.abs(x.reduce((sum, v, i) => sum + v * normal[i], 0)) < n * u * 1e-5,
			'自定义平面轴线须非零且正交',
		);
		return new Plane(
			origin.map((v, i) => v + (at * normal[i]) / n),
			x,
			normal,
		);
	}
	demand(Object.hasOwn(frames, name), '草图平面无效');
	const { axis, x, normal } = frames[name],
		origin = [0, 0, 0];
	origin[axis] = at;
	return new Plane(origin, x, normal);
}
function sketch(s, at) {
	demand(
		point(s.start, 2) && Array.isArray(s.edges) && s.edges.length >= 1 && s.edges.length <= 256,
		'草图缺少有效的起点或边',
	);
	const pen = draw(s.start);
	for (const edge of s.edges) {
		if (point(edge, 2)) pen.lineTo(edge);
		else if (point(edge?.via, 2) && point(edge.to, 2)) pen.threePointsArcTo(edge.to, edge.via);
		else if (
			point(edge?.to, 2) &&
			Array.isArray(edge.controls) &&
			[1, 2].includes(edge.controls.length) &&
			edge.controls.every((p) => point(p, 2))
		)
			pen.bezierCurveTo(edge.to, edge.controls);
		else throw Error('草图直线、圆弧或贝塞尔曲线的控制点无效');
	}
	const plane = frame(s.plane, at);
	try {
		return pen.close().sketchOnPlane(plane);
	} finally {
		plane.delete();
	}
}
function tool(op) {
	if (op.type === 'box') {
		demand(
			point(op.min, 3) && point(op.max, 3) && op.max.every((v, i) => v > op.min[i]),
			'长方体尺寸无效',
		);
		return makeBox(op.min, op.max);
	}
	if (op.type === 'cylinder') {
		demand(
			point(op.base, 3) &&
				point(op.dir, 3) &&
				Math.hypot(...op.dir) > 0.001 &&
				number(op.radius) &&
				op.radius > 0 &&
				number(op.height) &&
				op.height > 0,
			'柱面尺寸或方向无效',
		);
		return makeCylinder(op.radius, op.height, op.base, op.dir);
	}
	if (op.type === 'extrude') {
		demand(number(op.depth) && Math.abs(op.depth) > 0.001, '拉伸深度无效');
		return sketch(op, op.at).extrude(op.depth);
	}
	if (op.type === 'loft') {
		demand(
			Array.isArray(op.sections) && op.sections.length >= 2 && op.sections.length <= 12,
			'放样需要 2–12 个截面',
		);
		const sections = op.sections.map((s) => sketch({ ...s, plane: op.plane }, s.at));
		return sections[0].loftWith(sections.slice(1), { ruled: op.ruled === true });
	}
	throw Error('未知的几何运算');
}
function bounds(s) {
	const b = s.boundingBox;
	try {
		return b.bounds;
	} finally {
		b.delete();
	}
}
function intersects(a, b) {
	return a[0].every((v, i) => v < b[1][i] - 0.001 && a[1][i] > b[0][i] + 0.001);
}

export function buildFreeCAD(program, oc, assembly, onProgress) {
	const owned = new Set(),
		own = (s) => {
			owned.add(s);
			return s;
		};
	const release = (s) => {
		s.delete();
		owned.delete(s);
	};
	const warnings = [],
		overlaps = [];
	function checkOverlap(a, b, label, detail = '') {
		let common;
		try {
			common = own(a.intersect(b, { simplify: false }));
			const volume = common.isNull ? 0 : Math.abs(measureVolume(common));
			if (volume <= 0.01) return;
			warnings.push(label + '重叠 ' + volume.toFixed(2) + ' mm³' + detail + '。');
			const { vertices, triangles } = common.mesh({ tolerance: 0.06, angularTolerance: 0.2 });
			if (triangles.length)
				overlaps.push({ xyz: Float32Array.from(vertices), indices: Uint32Array.from(triangles) });
		} catch {
			warnings.push(label + '的干涉几何未能完整计算。');
		} finally {
			if (common) release(common);
		}
	}
	const create = ({ ops }, label) => {
		demand(Array.isArray(ops) && ops.length > 0 && ops.length <= 160, label + ' 运算数须为 1–160');
		let shape;
		onProgress?.('正在构建' + label, 0, ops.length);
		for (const [i, op] of ops.entries()) {
			try {
				let next;
				if (op?.op === 'fillet' && shape) {
					demand(number(op.radius) && op.radius > 0, '圆角半径无效');
					const plane = frame(op.plane, op.at);
					try {
						next = own(shape.fillet(op.radius, (f) => f.inPlane(plane)));
					} finally {
						plane.delete();
					}
				} else {
					demand(
						op?.op === 'add' || (shape && op?.op === 'cut'),
						'首项必须是 add，其后可增材、减材或圆角',
					);
					const solid = own(tool(op));
					next = shape ? own(op.op === 'add' ? shape.fuse(solid) : shape.cut(solid)) : solid;
					if (shape) {
						if (op.op === 'cut')
							demand(measureVolume(shape) - measureVolume(next) > 0.00001, '切削体未切到材料');
						release(solid);
					}
				}
				if (shape) release(shape);
				shape = next;
				onProgress?.('正在构建' + label, i + 1, ops.length);
			} catch (e) {
				throw Error(label + ' 第 ' + (i + 1) + ' 项：' + (e.message || '轮廓或布尔运算失败'));
			}
		}
		return shape;
	};
	try {
		const parts = program.parts.map((part) => ({ ...part, shape: create(part, part.name) }));
		const boxes = parts.map((p) => bounds(p.shape)),
			envelope = combineBounds(boxes);
		const solids = assembly.solids;
		try {
			demand(solids.length, '原 STEP 中没有可用于装配干涉检查的实体');
			onProgress?.('正在检查 STEP 装配干涉', 0, solids.length);
			for (const [i, solid] of solids.entries()) {
				const box = bounds(solid);
				for (const [j, part] of parts.entries()) {
					if (!intersects(box, boxes[j])) continue;
					checkOverlap(
						part.shape,
						solid,
						part.name + '与 STEP 实体',
						'，实体范围 ' +
							JSON.stringify(box.map((row) => row.map((v) => +v.toFixed(2)))) +
							'（序号 ' +
							(i + 1) +
							'）',
					);
				}
				onProgress?.('正在检查 STEP 装配干涉', i + 1, solids.length);
			}
		} finally {
			solids.forEach((s) => s.delete());
		}
		for (const [i, part] of parts.entries()) {
			onProgress?.('正在检查零件间干涉', i, parts.length);
			for (let j = 0; j < i; j++) {
				if (intersects(boxes[i], boxes[j]))
					checkOverlap(part.shape, parts[j].shape, part.name + '与' + parts[j].name);
			}
		}
		onProgress?.('正在校验零件并生成 STEP、STL…');
		return { ...exportSolids(parts, oc, own), envelope, warnings, overlaps };
	} finally {
		for (const item of owned) item.delete();
	}
}
