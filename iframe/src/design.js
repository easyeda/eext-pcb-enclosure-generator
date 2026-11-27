import { combineBounds, contains, planes } from './assembly.js';
import { hiddenLayouts, describeLayout } from './hidden-joints.js';
import { reinforce } from './reinforcement.js';
export const standard = {
	wall: 2,
	gap: 1.2,
	under: 3,
	over: 2,
	fit: 0.25,
	cornerRadius: 4,
	edgeRadius: 0.65,
	closure: 'auto',
	trayColor: '#485e71',
	lidColor: '#9bafbc',
};
export const fasteners = {
	M2: { pass: 2.3, pilot: 1.6, radius: 3, depth: 5 },
	'M2.5': { pass: 2.8, pilot: 2, radius: 3.6, depth: 6 },
	M3: { pass: 3.4, pilot: 2.5, radius: 4.2, depth: 7.5 },
};
export const configLimits = {
	wall: [1, 8],
	gap: [0.5, 8],
	under: [1, 30],
	over: [1, 30],
	fit: [0.1, 0.8],
	lidThickness: [1, 8],
	floorThickness: [1, 8],
	cornerRadius: [0, 30],
	edgeRadius: [0, 3],
};
export const overlaps = (a, b) => a[0].every((v, i) => a[1][i] > b[0][i] + 0.001 && b[1][i] > v + 0.001);
export function screwFor(hole) {
	const screw = [1.6, 2, 2.5, 3, 4, 5, 6, 8].filter((d) => d <= hole.d - 0.08).at(-1) ?? 1.4;
	return { ...hole, pilot: Math.max(1, screw - 0.5), post: screw + 2.4, enabled: false };
}
function seats(board, components, profile, inner) {
	const pads = [];
	for (const face of ['south', 'north', 'west', 'east']) {
		const [a, sign, u] = planes[face],
			side = Number(sign > 0);
		const edge = board.bounds[side][a],
			lo = board.bounds[0][u],
			hi = board.bounds[1][u];
		const placed = [];
		for (const fraction of [0.2, 0.8, 0.34, 0.66, 0.5, 0.1, 0.9]) {
			const t = lo + (hi - lo) * fraction;
			if (placed.some((p) => Math.abs(p - t) < 5)) continue;
			const rect = (inset, outer, z0, z1) => {
				const l = [0, 0, z0],
					h = [0, 0, z1];
				const v = edge - sign * inset;
				l[a] = Math.min(v, outer);
				h[a] = Math.max(v, outer);
				l[u] = t - 1.65;
				h[u] = t + 1.65;
				return [l, h];
			};
			// Both board surfaces must provide bearing near each end of this seat.
			const rests = [-1.55, 0, 1.55].every((offset) =>
				[0.25, 1.25].every((depth) => {
					const xy = [];
					xy[a] = edge - sign * depth;
					xy[u] = t + offset;
					return contains(profile.upper, ...xy) && contains(profile.lower, ...xy);
				}),
			);
			if (!rests) continue;
			const foot = rect(1.45, inner[side][a] + sign * 0.1, inner[0][2] - 0.15, board.bounds[0][2]);
			const fence = rect(-0.18, inner[side][a] + sign * 0.1, inner[0][2] - 0.15, board.bounds[1][2]);
			const keeper = rect(1.45, edge + sign * 0.04, board.bounds[1][2] + 0.22, inner[1][2] + 0.15);
			if (components.some((c) => [foot, fence, keeper].some((b) => overlaps(b, c.bounds)))) continue;
			pads.push({ face, foot, fence, keeper });
			placed.push(t);
			if (placed.length === 2) break;
		}
	}
	if (new Set(pads.map((p) => p.face)).size < 3)
		throw Error('可托持的板边不足三个方向。请检查基板、安装通孔或器件模型。');
	return pads;
}
function coverFasteners(size, outer, inner, wall, ports, components) {
	if (size === 'rim') return { lugs: [], envelope: outer };
	if (!Object.hasOwn(fasteners, size)) throw Error('未知的合盖螺丝规格。');
	const { radius, pass, pilot, depth } = fasteners[size];
	const [lo, hi] = outer;
	const options = new Map();
	for (const face of ['west', 'east', 'south', 'north']) {
		const [axis, sign, u] = planes[face],
			k = Number(sign > 0);
		const start = lo[u] + radius + 1,
			end = hi[u] - radius - 1;
		const locations = [];
		for (let t = start; t <= end; t += 1) {
			const xy = [];
			xy[u] = t;
			xy[axis] = outer[k][axis] + sign * (radius - Math.min(1.6, wall * 0.85));
			const [x, y] = xy;
			const bounds = [
				[x - radius, y - radius, lo[2]],
				[x + radius, y + radius, hi[2]],
			];
			const blocked = ports.some((p) => {
				const [normal, out, uAxis] = planes[p.side];
				if (normal === 2)
					return (
						Math.abs(p.u - x) < p.w / 2 + radius + 0.4 &&
						Math.abs(p.v - y) < p.h / 2 + radius + 0.4
					);
				const closeToOpening = Math.abs(xy[uAxis] - p.u) < p.w / 2 + radius + 1;
				const insideApproach = out * (xy[normal] - inner[Number(out > 0)][normal]) >= -radius;
				return closeToOpening && insideApproach;
			});
			if (!blocked && !components.some((p) => overlaps(p.bounds, bounds)))
				locations.push({ x, y, bounds });
		}
		if (locations.length && locations.at(-1).bounds[0][u] - locations[0].bounds[1][u] >= 1)
			options.set(face, [locations[0], locations.at(-1)]);
	}
	// Put two pairs on opposite walls. Prefer the larger screw spacing.
	const pairs = [
		['west', 'east'],
		['south', 'north'],
	].filter((pair) => pair.every((face) => options.has(face)));
	if (!pairs.length)
		throw Error('两侧均无法放下四个合盖耳且避开接口。可减小螺丝规格、调整开孔或选择仅止口。');
	const score = (pair) =>
		Math.min(
			...pair.map((face) => {
				const [a, b] = options.get(face);
				return Math.hypot(a.x - b.x, a.y - b.y);
			}),
		);
	pairs.sort((a, b) => score(b) - score(a));
	const lugs = pairs[0].flatMap((face) => options.get(face));
	return {
		lugs,
		pass,
		pilot,
		radius,
		depth: Math.min(depth, inner[1][2] - lo[2] - 0.9),
		size,
		envelope: combineBounds([outer, ...lugs.map((l) => l.bounds)]),
	};
}
export function plan(model, board, profile, ports, mounts, cfg) {
	cfg = {
		...standard,
		...cfg,
		lidThickness: cfg.lidThickness ?? cfg.wall,
		floorThickness: cfg.floorThickness ?? cfg.wall,
	};
	for (const [k, [min, max]] of Object.entries(configLimits)) {
		if (!Number.isFinite(cfg[k]) || cfg[k] < min || cfg[k] > max)
			throw Error('外壳参数超出允许范围：' + k + ' (' + min + '–' + max + ' mm)');
	}
	const { wall, gap, under, over, fit } = cfg;
	if (gap - fit < 0.35) throw Error('板边间隙须比止口间隙至少大 0.35 mm。');
	const inner = board.bounds.map((p, s) => [
		p[0] + (s ? gap : -gap),
		p[1] + (s ? gap : -gap),
		model.bounds[s][2] + (s ? over : -under),
	]);
	const outer = inner.map((p, s) =>
		p.map((n, axis) => n + (s ? 1 : -1) * (axis < 2 ? wall : s ? cfg.lidThickness : cfg.floorThickness)),
	);
	const rim = Math.min(1, gap - fit - 0.04),
		depth = Math.min(1.8, over * 0.75);
	const active = ports.filter((p) => p.enabled).map((p) => (p.kind === 'circle' ? { ...p, h: p.w } : p)),
		screws = mounts.filter((h) => h.enabled);
	const components = model.parts.filter((p) => p.id !== board.id);
	for (const p of active) {
		if (!Object.hasOwn(planes, p.side)) throw Error('开孔面无效。');
		const [, , u, v] = planes[p.side];
		if (
			p.kind !== 'circle' &&
			(!Number.isFinite(p.radius ?? 0) ||
				(p.radius ?? 0) < 0 ||
				(p.radius ?? 0) > Math.min(p.w, p.h) / 2)
		)
			throw Error(p.id + ' 槽圆角须在 0 到短边一半之间。');
		if (
			![p.u, p.v, p.w, p.h].every(Number.isFinite) ||
			Math.min(p.w, p.h) < 0.5 ||
			p.u - p.w / 2 < outer[0][u] ||
			p.u + p.w / 2 > outer[1][u] ||
			p.v - p.h / 2 < outer[0][v] ||
			p.v + p.h / 2 > outer[1][v]
		)
			throw Error(p.id + ' 开孔超出外壳表面，请调整中心或尺寸。');
	}
	const warnings = [];
	// A rounded corner tangent to both walls must clear the square PCB corner,
	// projecting components, and the full aperture on each panel.
	let maximum = Math.min(
		...[0, 1].map((i) => (outer[1][i] - outer[0][i]) / 2 - 0.1),
		wall + (gap - 0.15) / (1 - 1 / Math.SQRT2),
	);
	function limitAt(x, y, inset) {
		const dx = Math.max(0, Math.min(x - outer[0][0], outer[1][0] - x) - inset);
		const dy = Math.max(0, Math.min(y - outer[0][1], outer[1][1] - y) - inset);
		maximum = Math.min(maximum, inset + dx + dy + Math.sqrt(2 * dx * dy));
	}
	for (const part of components) {
		for (const x of part.bounds.map((b) => b[0]))
			for (const y of part.bounds.map((b) => b[1])) limitAt(x, y, wall + 0.15);
	}
	for (const p of active) {
		const [axis, , u] = planes[p.side];
		if (axis !== 2) maximum = Math.min(maximum, p.u - p.w / 2 - outer[0][u], outer[1][u] - p.u - p.w / 2);
		else
			for (const x of [p.u - p.w / 2, p.u + p.w / 2])
				for (const y of [p.v - p.h / 2, p.v + p.h / 2]) limitAt(x, y, 0);
	}
	const cornerRadius = Math.max(0, Math.min(cfg.cornerRadius, maximum));
	const edgeRadius = Math.min(
		cfg.edgeRadius,
		wall * 0.7,
		cfg.lidThickness * 0.7,
		cfg.floorThickness * 0.7,
		...(cornerRadius > 0 ? [cornerRadius * 0.85] : []),
	);
	if (cornerRadius + 0.001 < cfg.cornerRadius || edgeRadius + 0.001 < cfg.edgeRadius)
		warnings.push(
			'受装配净空或壁厚限制，实际外角 R' +
				Number(cornerRadius.toFixed(2)) +
				'，外沿 R' +
				Number(edgeRadius.toFixed(2)) +
				' mm。',
		);
	for (const [i, h] of screws.entries()) {
		if (
			![h.x, h.y, h.pilot, h.post].every(Number.isFinite) ||
			h.pilot < 0.6 ||
			h.post < h.pilot + 1.2 ||
			[h.x, h.y].some((v, k) => v - h.post / 2 < inner[0][k] || v + h.post / 2 > inner[1][k]) ||
			screws.slice(0, i).some((o) => Math.hypot(h.x - o.x, h.y - o.y) < (h.post + o.post) / 2)
		)
			throw Error(h.id + ' 柱位太近或尺寸无效。');
		if (!profile.holes.some((o) => Math.hypot(h.x - o.x, h.y - o.y) < 0.15 && o.d > h.pilot))
			warnings.push(h.id + ' 未匹配到实测通孔，请复核安装坐标。');
		const postBounds = [
			[h.x - h.post / 2, h.y - h.post / 2, inner[0][2]],
			[h.x + h.post / 2, h.y + h.post / 2, board.bounds[0][2]],
		];
		if (components.some((c) => overlaps(postBounds, c.bounds)))
			warnings.push(h.id + ' 柱体附近有板底器件，请检查间隙。');
	}
	if (screws.length === 1) warnings.push('仅选中一处固定孔，PCB 可能绕螺钉转动。');
	for (const p of components) {
		for (const face of ['south', 'north', 'east', 'west']) {
			const [a, s, u, v] = planes[face],
				k = Number(s > 0);
			if (s * (p.bounds[k][a] - inner[k][a]) < 0.01) continue;
			if (
				!active.some(
					(o) =>
						o.side === face &&
						o.u - o.w / 2 <= p.bounds[0][u] &&
						o.u + o.w / 2 >= p.bounds[1][u] &&
						o.v - o.h / 2 <= p.bounds[0][v] &&
						o.v + o.h / 2 >= p.bounds[1][v],
				)
			)
				warnings.push(p.id + ' 伸入侧壁，请核对开孔。');
		}
	}
	const d = {
		inner,
		outer,
		wall,
		fit,
		rim,
		depth,
		cornerRadius,
		edgeRadius,
		trayColor: cfg.trayColor,
		lidColor: cfg.lidColor,
		ports: active,
		screws,
		boardZ: board.bounds[0][2],
		pads: screws.length ? [] : seats(board, components, profile, inner),
		warnings,
	};
	const mode = cfg.closure ?? standard.closure;
	if (!['auto', 'bottom', 'snap'].includes(mode)) {
		d.closure = coverFasteners(mode, outer, inner, wall, active, components);
		d.closure.kind = mode === 'rim' ? 'rim' : 'ears';
		d.closure.label = mode === 'rim' ? '止口定位' : '外耳 ' + mode;
		d.strength = reinforce(d, board, components);
		return d;
	}
	const layouts = hiddenLayouts(d, board, profile, components).filter(
		(j) => mode === 'auto' || mode === j.kind,
	);
	if (!layouts.length)
		throw Error(
			'当前开孔、板边净空或板厚不满足此隐藏固定方案。请调整壁厚、板边间隙或选取实际安装孔后再生成。',
		);
	d.choices = layouts.map(describeLayout);
	d.closure = layouts.find((j) => j.key === cfg.autoJoint?.id) ?? layouts[0];
	if (d.closure.key === cfg.autoJoint?.id && d.closure.kind === 'snap') {
		const { width, engagement } = cfg.autoJoint;
		d.closure.width = width;
		d.closure.engagement = engagement;
		d.closure.peak = d.closure.front + fit + engagement;
		for (const key of ['length', 'rootRadius'])
			if (cfg.autoJoint[key] !== undefined) d.closure[key] = cfg.autoJoint[key];
		if (cfg.autoJoint.thickness !== undefined) d.closure.back = d.closure.front - cfg.autoJoint.thickness;
		d.closure.sites.forEach((site, i) => {
			const chosen = site.stations.find((t) => Math.abs(t - cfg.autoJoint.stations?.[i]) < 0.001);
			if (chosen !== undefined) site.t = chosen;
		});
	}
	d.strength = reinforce(d, board, components);
	return d;
}
