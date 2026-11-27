import { planes } from './assembly.js';
import { portVolume, wallBox } from './hidden-joints.js';

const intersects = (a, b) => a[0].every((n, i) => n < b[1][i] && a[1][i] > b[0][i]);
const margin = (box, m) => box.map((p, k) => p.map((n) => n + (k ? m : -m)));

export function reinforce(d, board, components) {
	const gussets = [],
		rails = [],
		joint = d.closure;
	const keepouts = [board, ...components].map((p) => margin(p.bounds, 0.18));
	keepouts.push(...d.ports.map((p) => portVolume(p, d)));
	for (const p of d.pads) keepouts.push(p.keeper, p.fence, p.foot);
	if (joint.kind === 'snap') {
		for (const s of joint.sites)
			keepouts.push(
				wallBox(
					s,
					joint.back - Math.max(joint.rootRadius, joint.engagement + 0.3) - 0.15,
					joint.peak + 0.2,
					joint.width + 0.8,
					joint.z - joint.length - 0.3,
					joint.z + 0.15,
				),
			);
	}
	const posts = d.screws.map((h) => {
		const shared = joint.kind === 'bottom' && joint.sites.some((p) => p.id === h.id);
		return { ...h, shared, r: shared ? joint.radius : h.post / 2 };
	});
	const postSpace = (p) => [
		[p.x - p.r, p.y - p.r, d.inner[0][2]],
		[p.x + p.r, p.y + p.r, p.shared ? d.inner[1][2] : board.bounds[1][2] + (p.d ?? p.pilot + 0.5)],
	];
	function postRibs(post, part, z, direction, available) {
		const rise = Math.min(2.6, available - 0.35),
			width = Math.min(1.4, d.wall * 0.65),
			run = Math.min(2.4, post.r * 0.7);
		if (rise < 0.7) {
			d.warnings.push(post.id + ' 柱较短，未布置根部斜筋。');
			return;
		}
		const options = [];
		for (const [dx, dy] of [
			[1, 0],
			[-1, 0],
			[0, 1],
			[0, -1],
		]) {
			const start = post.r - 0.32,
				end = start + run;
			const x = post.x + dx * start,
				y = post.y + dy * start;
			const box = [
				[
					Math.min(x, post.x + dx * end) - (dy * dy * width) / 2,
					Math.min(y, post.y + dy * end) - (dx * dx * width) / 2,
					Math.min(z, z + direction * rise),
				],
				[
					Math.max(x, post.x + dx * end) + (dy * dy * width) / 2,
					Math.max(y, post.y + dy * end) + (dx * dx * width) / 2,
					Math.max(z, z + direction * rise),
				],
			];
			if ([0, 1].some((i) => box[0][i] < d.inner[0][i] + 0.1 || box[1][i] > d.inner[1][i] - 0.1))
				continue;
			if (
				keepouts.some((b) => intersects(box, b)) ||
				posts.some((p) => p.id !== post.id && intersects(box, postSpace(p)))
			)
				continue;
			options.push({ part, x, y, z, dx, dy, run, width, rise, direction, box });
		}
		const chosen =
			options.filter((p) => p.dx !== 0).length === 2
				? options.filter((p) => p.dx !== 0)
				: options.filter((p) => p.dy !== 0).length === 2
					? options.filter((p) => p.dy !== 0)
					: options.slice(0, 2);
		for (const p of chosen) {
			gussets.push(p);
			keepouts.push(p.box);
		}
		if (chosen.length < 2) d.warnings.push(post.id + ' 柱根放不下两条加强筋，需复核受力。');
	}
	for (const post of posts) {
		postRibs(post, 'tray', d.inner[0][2], 1, d.boardZ - d.inner[0][2]);
		if (post.shared) postRibs(post, 'lid', d.inner[1][2], -1, d.inner[1][2] - joint.z0);
	}
	keepouts.push(...posts.map(postSpace));
	for (const [index, p] of d.ports.entries()) {
		for (const q of d.ports.slice(0, index)) {
			if (q.side !== p.side) continue;
			// Distance between two rounded rectangles (a circle has zero straight runs).
			const radii =
				(p.kind === 'circle' ? p.w / 2 : (p.radius ?? 0)) +
				(q.kind === 'circle' ? q.w / 2 : (q.radius ?? 0));
			const du = Math.abs(p.u - q.u) - (p.w + q.w) / 2 + radii,
				dv = Math.abs(p.v - q.v) - (p.h + q.h) / 2 + radii;
			const bridge =
				Math.hypot(Math.max(0, du), Math.max(0, dv)) + Math.min(Math.max(du, dv), 0) - radii;
			if (bridge <= 0)
				d.warnings.push(p.id + ' 与 ' + q.id + ' 的开孔相接或重叠，请确认是否需要共用窗口。');
			else if (bridge < Math.max(1.2, d.wall * 0.7))
				d.warnings.push(
					p.id + ' 与 ' + q.id + ' 之间仅剩 ' + bridge.toFixed(2) + ' mm 窄桥，请复核开槽间距。',
				);
		}
		if (p.kind === 'circle') continue;
		const [a, s, u, v] = planes[p.side],
			side = Number(s > 0),
			edge = d.inner[side][a];
		const along = p.w >= p.h ? u : v,
			across = along === u ? v : u;
		const length = Math.max(p.w, p.h),
			breadth = Math.min(p.w, p.h);
		if (length < 14 || (length < 22 && length < 2.25 * breadth)) continue;
		const part = p.side === 'roof' ? 'lid' : 'tray',
			center = [],
			web = Math.min(1.5, 0.7 * d.wall);
		center[u] = p.u;
		center[v] = p.v;
		const pad = d.fit + d.rim + 0.25;
		let count = 0;
		for (const sign of [-1, 1]) {
			const l = [],
				h = [];
			const from = edge - s * Math.min(1.5, d.wall * 0.75),
				to = edge + s * 0.12;
			l[a] = Math.min(from, to);
			h[a] = Math.max(from, to);
			l[along] = center[along] - length / 2 - 0.5;
			h[along] = center[along] + length / 2 + 0.5;
			const t = center[across] + sign * (breadth / 2 + 0.7 + web / 2);
			l[across] = t - web / 2;
			h[across] = t + web / 2;
			// Clear the locating rim, PCB, connector insertion paths and all fasteners.
			if (
				[along, across].some(
					(i) =>
						l[i] < d.inner[0][i] + pad || h[i] > d.inner[1][i] - (i === 2 ? d.depth + 0.25 : pad),
				)
			)
				continue;
			if (keepouts.some((b) => intersects([l, h], b))) continue;
			rails.push({ part, box: [l, h] });
			keepouts.push([l, h]);
			count++;
		}
		if (count < 2) d.warnings.push(p.id + ' 长槽有边缘缺少加强筋空间，请复核剩余壁厚。');
	}
	return { gussets, rails, rootCount: joint.kind === 'snap' ? joint.sites.length : 0 };
}
