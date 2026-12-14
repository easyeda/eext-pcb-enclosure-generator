// All measurements in the review model use the assembly's global millimetre frame.
export const round = (n) => Math.round(n * 1000) / 1000;
export const center = (b) => b[0].map((n, i) => (n + b[1][i]) / 2);
export const span = (b) => b[0].map((n, i) => b[1][i] - n);
export const planes = {
	west: [0, -1, 1, 2],
	east: [0, 1, 1, 2],
	south: [1, -1, 0, 2],
	north: [1, 1, 0, 2],
	roof: [2, 1, 0, 1],
	floor: [2, -1, 0, 1],
};
export const titles = {
	west: '左壁 −X',
	east: '右壁 +X',
	south: '前壁 −Y',
	north: '后壁 +Y',
	roof: '上盖 +Z',
	floor: '底板 −Z',
};
export function combineBounds(boxes) {
	const b = [
		[Infinity, Infinity, Infinity],
		[-Infinity, -Infinity, -Infinity],
	];
	for (const box of boxes)
		for (let i = 0; i < 3; i++) {
			b[0][i] = Math.min(b[0][i], box[0][i]);
			b[1][i] = Math.max(b[1][i], box[1][i]);
		}
	return b;
}

export function assembleParts(rawParts) {
	const parts = rawParts.filter((p) => p?.xyz?.length >= 9 && p?.indices?.length >= 3);
	if (!parts.length) throw Error('STEP 实体未能生成有效三角网格。');
	const score = (p) => {
		const [x, y, z] = span(p.bounds);
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return -1;
		const thin = z >= 0.15 && z <= 6 && Math.min(x, y) > 2 * z;
		const boardName = /\b(?:pcb|board|fr4|substrate)\b|基板|电路板/i.test(p.name);
		return x * y * (thin ? 2 : 0.1) * (thin && boardName ? 2 : 1);
	};
	const board = parts.reduce((a, b) => (score(a) > score(b) ? a : b));
	return { parts, bounds: combineBounds(parts.map((p) => p.bounds)), boardId: board.id };
}

export function unpack(data) {
	if (!data.success || !data.meshes?.length) throw Error('没有读到 STEP 实体。请导出带器件的 STEP 装配。');
	const names = new Map();
	function visit(node, parent) {
		const name = node.name || parent;
		for (const i of node.meshes) names.set(i, name);
		for (const child of node.children) visit(child, name);
	}
	visit(data.root, '');
	const parts = data.meshes.map((m, i) => {
		const xyz = Float32Array.from(m.attributes.position.array);
		const bounds = [
			[Infinity, Infinity, Infinity],
			[-Infinity, -Infinity, -Infinity],
		];
		for (let j = 0; j < xyz.length; j++) {
			const k = j % 3;
			bounds[0][k] = Math.min(bounds[0][k], xyz[j]);
			bounds[1][k] = Math.max(bounds[1][k], xyz[j]);
		}
		const name = [...new Set([names.get(i), m.name].filter(Boolean))].join(' / ').slice(0, 120);
		return {
			id: 'P' + (i + 1),
			name: name || '未命名实体',
			bounds,
			xyz,
			indices: Uint32Array.from(m.index.array),
			color: m.color,
		};
	});
	return assembleParts(parts);
}

// Stitch the exposed edges of all coplanar triangles. Separately triangulated
// STEP faces can duplicate the same vertex, so key by position, not mesh index.
function planeLoops(part, z) {
	const edges = new Map(),
		points = new Map();
	const { xyz, indices } = part;
	for (let i = 0; i < indices.length; i += 3) {
		const ids = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
		if (!ids.every((j) => Math.abs(xyz[j + 2] - z) < 0.003)) continue;
		const keys = ids.map((j) => {
			const pt = [xyz[j], xyz[j + 1]];
			const key = pt.map((v) => Math.round(v * 10000)).join(',');
			points.set(key, pt);
			return key;
		});
		for (let j = 0; j < 3; j++) {
			const a = keys[j],
				b = keys[(j + 1) % 3],
				key = [a, b].sort().join('|');
			if (!edges.delete(key)) edges.set(key, [a, b]);
		}
	}
	const adjacent = new Map();
	for (const [a, b] of edges.values()) {
		for (const [u, v] of [
			[a, b],
			[b, a],
		]) {
			if (!adjacent.has(u)) adjacent.set(u, []);
			adjacent.get(u).push(v);
		}
	}
	const loops = [];
	for (const start of [...adjacent.keys()]) {
		if (!adjacent.has(start)) continue;
		let prev,
			current = start;
		const loop = [];
		while (adjacent.has(current)) {
			const next = adjacent.get(current).find((v) => v !== prev);
			adjacent.delete(current);
			loop.push(points.get(current));
			prev = current;
			current = next;
		}
		if (current === start && loop.length >= 3) loops.push(loop);
	}
	return loops;
}

export function contains(loops, x, y) {
	let inside = false;
	for (const ring of loops)
		for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
			const [a, b] = ring[i],
				[c, d] = ring[j];
			if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside;
		}
	return inside;
}
function circle(ring) {
	if (ring.length < 8) return;
	const box = combineBounds(
		ring.map(([x, y]) => [
			[x, y, 0],
			[x, y, 0],
		]),
	);
	const [x, y] = center(box),
		[w, h] = span(box),
		d = (w + h) / 2;
	if (d < 1.6 || d > 10 || Math.abs(w - h) > d * 0.035) return;
	if (ring.some(([a, b]) => Math.abs(Math.hypot(a - x, b - y) - d / 2) > Math.max(0.05, d * 0.025))) return;
	return { x: round(x), y: round(y), d: round(d) };
}
export function boardFeatures(board) {
	const [lower, upper] = board.bounds.map((p) => planeLoops(board, p[2]));
	if (!upper.length || !lower.length) throw Error('此实体缺少水平板面。请选择位于 XY 平面的基板。');
	const bottom = lower.map(circle).filter(Boolean);
	const holes = upper
		.map(circle)
		.filter(Boolean)
		.filter(
			(h) =>
				!contains(upper, h.x, h.y) &&
				bottom.some((b) => Math.hypot(b.x - h.x, b.y - h.y) < 0.08 && Math.abs(b.d - h.d) < 0.1),
		)
		.map((h, i) => ({ ...h, id: 'H' + (i + 1) }));
	return { upper, lower, holes };
}
export function portFor(part, board, side) {
	const b = part.bounds,
		mid = center(b);
	const lateral = Object.keys(planes)
		.slice(0, 4)
		.map((face) => {
			const [axis, sign] = planes[face],
				k = Number(sign > 0);
			return [face, sign * (board.bounds[k][axis] - b[k][axis])];
		})
		.sort((a, b) => a[1] - b[1]);
	side ??= lateral[0][1] <= 1.5 ? lateral[0][0] : mid[2] < center(board.bounds)[2] ? 'floor' : 'roof';
	const [, , u, v] = planes[side];
	const [width, height] = [span(b)[u], span(b)[v]],
		radius = (width + height) / 4;
	let circular = radius > 0.1 && Math.abs(width - height) < 0.04 * radius;
	if (circular) {
		const sectors = new Set();
		for (let i = 0; i < part.xyz.length; i += 3) {
			const x = part.xyz[i + u] - mid[u],
				y = part.xyz[i + v] - mid[v],
				r = Math.hypot(x, y);
			if (r > radius * 1.025) {
				circular = false;
				break;
			}
			if (r > radius * 0.975)
				sectors.add(Math.floor(((Math.atan2(y, x) + Math.PI) * 16) / (2 * Math.PI)) % 16);
		}
		circular = circular && sectors.size >= 14;
	}
	return {
		id: part.id,
		label: part.name,
		side,
		kind: circular ? 'circle' : 'rect',
		u: round(mid[u]),
		v: round(mid[v]),
		w: round(Math.max(0.8, span(b)[u] + 0.8)),
		h: round(Math.max(0.8, span(b)[v] + 0.8)),
		enabled: false,
	};
}
