import { planes, span } from './assembly.js';
export const snapRanges = { width: [3.4, 5.2], engagement: [0.22, 0.38] };

function intersects(a, b) {
	return a[0].every((v, i) => v < b[1][i] && a[1][i] > b[0][i]);
}
function radialBox(x, y, r, z0, z1) {
	return [
		[x - r, y - r, z0],
		[x + r, y + r, z1],
	];
}
export function portVolume(p, d) {
	const [axis, sign, u, v] = planes[p.side],
		side = Number(sign > 0);
	const a = [],
		b = [];
	const inside = d.inner[side][axis] - sign * (d.fit + d.rim + d.depth + 0.5);
	const outside = d.outer[side][axis] + sign * 1;
	a[axis] = Math.min(inside, outside);
	b[axis] = Math.max(inside, outside);
	a[u] = p.u - p.w / 2 - 0.4;
	b[u] = p.u + p.w / 2 + 0.4;
	a[v] = p.v - p.h / 2 - 0.4;
	b[v] = p.v + p.h / 2 + 0.4;
	return [a, b];
}

// Local r increases toward the outside of the selected wall; t runs along it.
export function wallBox(site, r0, r1, width, z0, z1) {
	const [axis, sign, u] = planes[site.face];
	const a = [0, 0, z0],
		b = [0, 0, z1],
		r = site.edge + sign * r0,
		s = site.edge + sign * r1;
	a[axis] = Math.min(r, s);
	b[axis] = Math.max(r, s);
	a[u] = site.t - width / 2;
	b[u] = site.t + width / 2;
	return [a, b];
}
function snapLayouts(d, board, obstacles) {
	const z = d.inner[1][2],
		length = Math.min(7, z - d.inner[0][2] - 0.7);
	const flex = 0.85,
		front = Math.min(0.35, Math.max(0, d.wall - 1.55)),
		engagement = 0.32;
	const ranges = {
		...snapRanges,
		length: [4.8, Math.floor(length * 100) / 100],
		thickness: [0.65, flex],
		rootRadius: [0.4, 0.8],
	};
	const peak = front + d.fit + engagement,
		back = front - flex,
		width = 4.2,
		rootRadius = 0.65;
	if (length < 4.8 || d.wall - front - d.fit - snapRanges.engagement[1] - 0.12 < 0.68) return [];
	const occupied = [...obstacles, board.bounds];
	for (const h of d.screws)
		occupied.push(
			radialBox(h.x, h.y, h.post / 2 + 0.3, d.outer[0][2], board.bounds[1][2] + (h.d ?? h.pilot + 0.5)),
		);
	for (const p of d.pads) occupied.push(p.foot, p.fence, p.keeper);
	const byFace = {};
	for (const face of ['west', 'east', 'south', 'north']) {
		const [axis, sign, u] = planes[face],
			edge = d.inner[Number(sign > 0)][axis];
		const maxWidth = snapRanges.width[1],
			maxBite = snapRanges.engagement[1];
		const margin = maxWidth / 2 + Math.max(2, d.cornerRadius - d.wall + 0.7);
		const lo = d.inner[0][u] + margin,
			hi = d.inner[1][u] - margin;
		const allowed = [];
		for (let t = lo; t <= hi; t += 1) {
			const site = { face, edge, t };
			// Include deflection toward the PCB plus assembly clearance.
			const sweep = wallBox(
				site,
				back - maxBite - 0.25,
				front + d.fit + maxBite + 0.18,
				maxWidth + 0.8,
				z - length - 0.25,
				z + 0.1,
			);
			const root = wallBox(
				site,
				back - ranges.rootRadius[1] - 0.18,
				front + 0.18,
				maxWidth + 0.8,
				z - ranges.rootRadius[1] - 0.18,
				z + 0.12,
			);
			if (!occupied.some((b) => intersects(sweep, b) || intersects(root, b))) allowed.push(site);
		}
		if (allowed.length && allowed.at(-1).t - allowed[0].t >= Math.max(maxWidth * 2, (hi - lo) * 0.35)) {
			const first = allowed[0].t,
				last = allowed.at(-1).t,
				quarter = (last - first) / 4;
			byFace[face] = [
				allowed.filter((p) => p.t <= first + quarter),
				allowed.filter((p) => p.t >= last - quarter).reverse(),
			].map((group) => {
				const stations = [
					...new Set([0, 0.5, 1].map((f) => group[Math.round((group.length - 1) * f)].t)),
				];
				return { ...group[0], stations };
			});
		}
	}
	const layouts = [];
	for (const [a, b] of [
		['west', 'east'],
		['south', 'north'],
	]) {
		if (!byFace[a] || !byFace[b]) continue;
		layouts.push({
			key: 'snap-' + a,
			kind: 'snap',
			label: '内藏卡扣（' + (a === 'west' ? '左右壁' : '前后壁') + '）',
			sites: [...byFace[a], ...byFace[b]],
			z,
			length,
			width,
			back,
			front,
			peak,
			engagement,
			rootRadius,
			fit: d.fit,
			envelope: d.outer,
			lugs: [],
			ranges,
		});
	}
	return layouts;
}
function undersideLayouts(d, board, profile, obstacles) {
	const [lo, hi] = board.bounds,
		layouts = [];
	for (const [size, shaft, pass, pilot, head, headDepth] of [
		['M2.5', 2.5, 2.8, 2, 5.2, 2],
		['M3', 3, 3.3, 2.5, 6.2, 2.4],
		['M2', 2, 2.3, 1.6, 4.3, 1.7],
	]) {
		const z0 = hi[2] + 0.1,
			depth = Math.min(shaft * 2.5, d.outer[1][2] - z0 - 1);
		if (depth < shaft * 1.4 || lo[2] - d.outer[0][2] - headDepth < 0.85) continue;
		const radius = head / 2 + 0.85;
		const eligible = d.screws.filter((h) => {
			if (
				!profile.holes.some(
					(p) => Math.hypot(p.x - h.x, p.y - h.y) < 0.1 && p.d >= pass - 0.12 && p.d <= shaft + 1.1,
				)
			)
				return false;
			const column = radialBox(h.x, h.y, radius + 0.25, d.outer[0][2], d.outer[1][2]);
			if ([0, 1].some((k) => column[0][k] < d.inner[0][k] || column[1][k] > d.inner[1][k]))
				return false;
			return (
				!obstacles.some((b) => intersects(column, b)) &&
				!d.screws.some(
					(o) =>
						o !== h &&
						Math.hypot(h.x - o.x, h.y - o.y) < radius + Math.max(radius, o.post / 2) + 0.4,
				)
			);
		});
		if (eligible.length < 3) continue;
		const sites = [
			...new Set(
				[lo, [hi[0], lo[1]], hi, [lo[0], hi[1]]].map(([x, y]) =>
					eligible.reduce((a, b) =>
						Math.hypot(x - a.x, y - a.y) < Math.hypot(x - b.x, y - b.y) ? a : b,
					),
				),
			),
		];
		const area =
			Math.abs(
				sites.reduce((sum, p, i) => {
					const q = sites[(i + 1) % sites.length];
					return sum + p.x * q.y - p.y * q.x;
				}, 0),
			) / 2;
		if (sites.length < 3 || area < span(board.bounds)[0] * span(board.bounds)[1] * 0.12) continue;
		layouts.push({
			key: 'bottom-' + size,
			kind: 'bottom',
			label: '底面沉孔 ' + size,
			sites: sites.map(({ x, y, id }) => ({ x, y, id })),
			size,
			pass,
			pilot,
			head,
			headDepth,
			radius,
			depth,
			z0,
			envelope: d.outer,
			lugs: [],
		});
	}
	return layouts;
}
export function hiddenLayouts(d, board, profile, components) {
	const obstacles = [...components.map((p) => p.bounds), ...d.ports.map((p) => portVolume(p, d))];
	return [...undersideLayouts(d, board, profile, obstacles), ...snapLayouts(d, board, obstacles)];
}
export function describeLayout(j) {
	if (j.kind === 'bottom')
		return {
			id: j.key,
			method: '经已选 PCB 安装通孔从底面锁入上盖盲柱',
			top: '无孔',
			bottom: '沉孔',
			service: '可用螺丝刀重复拆装',
			holes: j.sites,
			size: j.size,
			headPocketDiameter: j.head,
			headPocketDepth: j.headDepth,
			pilotDepth: j.depth,
		};
	return {
		id: j.key,
		method: '上盖弹臂与底壳内壁凹槽咬合',
		top: '无孔',
		bottom: '无孔',
		service: '弹性拆装，取决于打印材料和公差',
		sites: j.sites.map(({ face, t, stations }) => ({
			face,
			t,
			stations: stations.map((n) => Number(n.toFixed(3))),
		})),
		armLength: j.length,
		armWidth: j.width,
		engagement: j.engagement,
		ranges: j.ranges,
	};
}
