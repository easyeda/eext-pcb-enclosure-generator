import { measureVolume, makeBox, makeCylinder, Plane, draw, drawRoundedRectangle } from 'replicad';
import { exportSolids } from './export-solids.js';
import { planes } from './assembly.js';
import { wallBox } from './hidden-joints.js';

export function buildShell(d, oc) {
	const owned = new Set();
	const own = (s) => {
		owned.add(s);
		return s;
	};
	const box = (l, h) => own(makeBox(l, h));
	const cylinder = (r, h, pt) => own(makeCylinder(r, h, pt));
	const merged = (a, b, method) => {
		const result = own(a[method](b));
		a.delete();
		owned.delete(a);
		return result;
	};
	const [l, h] = d.inner,
		[L, H] = d.outer;
	function slab(a, b, r, edgeZ) {
		const shape =
			r > 0.001
				? own(
						drawRoundedRectangle(b[0] - a[0], b[1] - a[1], r)
							.sketchOnPlane('XY', a[2])
							.extrude(b[2] - a[2])
							.translate([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0]),
					)
				: box(a, b);
		if (edgeZ !== undefined && d.edgeRadius > 0.001)
			return own(shape.fillet(d.edgeRadius, (f) => f.inPlane('XY', edgeZ)));
		return shape;
	}
	try {
		const innerR = Math.max(0, d.cornerRadius - d.wall);
		let tray = merged(
			slab(L, [H[0], H[1], h[2]], d.cornerRadius, L[2]),
			slab(l, [h[0], h[1], h[2] + 0.2], innerR),
			'cut',
		);
		let lid = slab([L[0], L[1], h[2]], H, d.cornerRadius, H[2]);
		const lip = slab(
			[l[0] + d.fit, l[1] + d.fit, h[2] - d.depth],
			[h[0] - d.fit, h[1] - d.fit, h[2] + 0.1],
			innerR - d.fit,
		);
		const inset = d.fit + d.rim;
		const pocket = slab(
			[l[0] + inset, l[1] + inset, h[2] - d.depth - 0.1],
			[h[0] - inset, h[1] - inset, h[2] + 0.2],
			innerR - inset,
		);
		lid = merged(lid, merged(lip, pocket, 'cut'), 'fuse');
		for (const hole of d.screws) {
			if (d.closure.kind === 'bottom' && d.closure.sites.some((p) => hole.id === p.id)) continue;
			const height = d.boardZ - l[2];
			tray = merged(
				tray,
				cylinder(hole.post / 2, height + 0.12, [hole.x, hole.y, l[2] - 0.12]),
				'fuse',
			);
			tray = merged(tray, cylinder(hole.pilot / 2, height + 0.4, [hole.x, hole.y, l[2] - 0.25]), 'cut');
		}
		for (const { foot, fence, keeper } of d.pads) {
			tray = merged(tray, box(...foot), 'fuse');
			tray = merged(tray, box(...fence), 'fuse');
			lid = merged(lid, box(...keeper), 'fuse');
		}
		for (const port of d.ports) {
			const [axis, sign, u, v] = planes[port.side],
				k = Number(sign > 0);
			const a = [],
				b = [];
			const inner = d.inner[k][axis] - sign * (d.fit + d.rim + d.depth + 0.2);
			const outer = d.outer[k][axis] + sign * 0.2;
			a[axis] = Math.min(inner, outer);
			b[axis] = Math.max(inner, outer);
			a[u] = port.u - port.w / 2;
			b[u] = port.u + port.w / 2;
			a[v] = port.v - port.h / 2;
			b[v] = port.v + port.h / 2;
			let tool;
			if (port.kind === 'circle') {
				const origin = [...a],
					dir = [0, 0, 0];
				origin[u] = port.u;
				origin[v] = port.v;
				dir[axis] = 1;
				tool = own(makeCylinder(port.w / 2, b[axis] - a[axis], origin, dir));
			} else if (port.radius > 0) {
				const origin = [...a],
					along = [0, 0, 0],
					normal = [0, 0, 0];
				origin[u] = port.u;
				origin[v] = port.v;
				along[u] = 1;
				normal[axis] = 1;
				const plane = new Plane(origin, along, normal);
				try {
					tool = own(
						drawRoundedRectangle(port.w, port.h, port.radius)
							.sketchOnPlane(plane)
							.extrude(b[axis] - a[axis]),
					);
				} finally {
					plane.delete();
				}
			} else tool = box(a, b);
			tray = merged(tray, tool, 'cut');
			lid = merged(lid, tool, 'cut');
		}
		const joint = d.closure;
		if (joint.kind === 'bottom')
			for (const { x, y } of joint.sites) {
				tray = merged(
					tray,
					cylinder(joint.radius, d.boardZ - l[2] + 0.12, [x, y, l[2] - 0.12]),
					'fuse',
				);
				tray = merged(
					tray,
					cylinder(joint.pass / 2, d.boardZ - L[2] + 0.2, [x, y, L[2] - 0.1]),
					'cut',
				);
				tray = merged(
					tray,
					cylinder(joint.head / 2, joint.headDepth + 0.1, [x, y, L[2] - 0.1]),
					'cut',
				);
				lid = merged(lid, cylinder(joint.radius, h[2] - joint.z0 + 0.12, [x, y, joint.z0]), 'fuse');
				lid = merged(
					lid,
					cylinder(joint.pilot / 2, joint.depth + 0.1, [x, y, joint.z0 - 0.1]),
					'cut',
				);
			}
		if (joint.kind === 'snap')
			for (const site of joint.sites) {
				const { z, length, width, back, front, peak } = joint,
					tip = z - length;
				const cut = (r0, r1, w, z0, z1) => box(...wallBox(site, r0, r1, w, z0, z1));
				// A slot in the locating rim frees the lid tongue to flex toward the PCB.
				lid = merged(
					lid,
					cut(-d.fit - d.rim - 0.2, front + 0.2, width + 0.8, z - d.depth - 0.1, z),
					'cut',
				);
				tray = merged(tray, cut(-0.15, front + d.fit, width + 0.5, tip - 0.3, z + 0.1), 'cut');
				tray = merged(tray, cut(-0.15, peak + 0.12, width + 0.5, tip - 0.1, tip + 1.7), 'cut');
				const [axis, sign, u] = planes[site.face],
					radial = [0, 0, 0],
					normal = [0, 0, 0],
					origin = [0, 0, 0];
				radial[axis] = sign;
				normal[u] = axis === 0 ? -sign : sign;
				origin[axis] = site.edge;
				origin[u] = site.t - (normal[u] * width) / 2;
				const plane = new Plane(origin, radial, normal);
				try {
					const r = joint.rootRadius;
					const sketch = draw([back - r, z + 0.12])
						.lineTo([back - r, z])
						.threePointsArcTo([back, z - r], [back - r + r / Math.SQRT2, z - r + r / Math.SQRT2])
						.lineTo([back, tip])
						.lineTo([front, tip])
						.lineTo([peak, tip + 1])
						.lineTo([peak, tip + 1.25])
						.lineTo([front, tip + 1.55])
						.lineTo([front, z + 0.12])
						.close();
					lid = merged(lid, own(sketch.sketchOnPlane(plane).extrude(width)), 'fuse');
				} finally {
					plane.delete();
				}
			}
		for (const { x, y } of joint.lugs) {
			tray = merged(tray, cylinder(joint.radius, h[2] - L[2], [x, y, L[2]]), 'fuse');
			tray = merged(
				tray,
				cylinder(joint.pilot / 2, joint.depth + 0.1, [x, y, h[2] - joint.depth]),
				'cut',
			);
			lid = merged(lid, cylinder(joint.radius, H[2] - h[2], [x, y, h[2]]), 'fuse');
			lid = merged(lid, cylinder(joint.pass / 2, H[2] - h[2] + 0.2, [x, y, h[2] - 0.1]), 'cut');
		}
		for (const g of d.strength.gussets) {
			const normal = [g.dy, -g.dx, 0];
			const plane = new Plane(
				[g.x - (normal[0] * g.width) / 2, g.y - (normal[1] * g.width) / 2, g.z],
				[g.dx, g.dy, 0],
				normal,
			);
			try {
				const overlap = -g.direction * 0.12;
				const shape = own(
					draw([0, overlap])
						.lineTo([g.run, overlap])
						.lineTo([0, g.direction * g.rise])
						.close()
						.sketchOnPlane(plane)
						.extrude(g.width),
				);
				if (g.part === 'lid') lid = merged(lid, shape, 'fuse');
				else tray = merged(tray, shape, 'fuse');
			} finally {
				plane.delete();
			}
		}
		for (const rail of d.strength.rails) {
			if (rail.part === 'lid') lid = merged(lid, box(...rail.box), 'fuse');
			else tray = merged(tray, box(...rail.box), 'fuse');
		}
		if (['snap', 'bottom'].includes(joint.kind)) {
			const common = own(tray.intersect(lid, { simplify: false }));
			if (!common.isNull && Math.abs(measureVolume(common)) > 0.01)
				throw Error('合盖后锁紧结构干涉，请调整板边间隙或合盖类型。');
		}
		return exportSolids(
			[
				{ name: '底壳', stepName: 'Caseform Tray', shape: tray, color: d.trayColor },
				{ name: '上盖', stepName: 'Caseform Cover', shape: lid, color: d.lidColor, printFace: 'top' },
			],
			oc,
			own,
		);
	} finally {
		for (const item of owned) item.delete();
	}
}
