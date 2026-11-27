import { center, planes, portFor, span } from './assembly.js';
import { overlaps, screwFor } from './design.js';

const connector =
	/usb|hdmi|rj[- ]?45|ethernet|barrel|audio.?jack|dc.?jack|type.?c|micro.?sd|tf.?card|连接器|端子座|耳机座/i;
const control = /push.?button|tact(?:ile)?[ _-]?(?:switch|sw)|button|按键|按钮|显示屏|display|oled|lcd/i;
const internal = /capacitor|resistor|inductor|焊盘|电阻|电容|电感|silk|copper|solder|via|\bpad\b/i;

// Conservative first pass in assembly coordinates. Ambiguous features stay in
// the review list instead of turning ordinary electrical holes into posts.
export function directSelections(model, board, profile) {
	const parts = model.parts.filter((p) => p.id !== board.id);
	const ports = parts.map((p) => {
		const boardMid = center(board.bounds),
			mid = center(p.bounds);
		const access = control.test(p.name);
		const item = portFor(p, board, access ? (mid[2] >= boardMid[2] ? 'roof' : 'floor') : undefined);
		const [axis, sign] = planes[item.side],
			k = Number(sign > 0);
		const protrusion = sign * (p.bounds[k][axis] - board.bounds[k][axis]);
		const [sx, sy, sz] = span(p.bounds);
		const substantial = Math.min(sx, sy) >= 2 && sz >= 1.3 && Math.max(sx, sy) >= 4;
		const edge = axis !== 2 && protrusion >= -1.5;
		if (
			access ||
			(edge && connector.test(p.name)) ||
			(edge && protrusion >= 0.4 && substantial && !internal.test(p.name))
		) {
			item.enabled = true;
			item.localReason = access
				? '器件名称指示外部操作或观察面'
				: connector.test(p.name)
					? '接口位于板边'
					: '实体伸出板边，预留侧壁开口';
		}
		return item;
	});
	// Multiple metal and plastic solids may describe the same connector. Keep
	// the enclosing projection when it already covers the smaller one.
	for (const p of ports.filter((p) => p.enabled)) {
		const cover = ports.find(
			(q) =>
				q !== p &&
				q.enabled &&
				q.side === p.side &&
				q.kind !== 'circle' &&
				Math.abs(p.u - q.u) + p.w / 2 <= q.w / 2 + 0.01 &&
				Math.abs(p.v - q.v) + p.h / 2 <= q.h / 2 + 0.01 &&
				(q.w * q.h > p.w * p.h || (q.w * q.h === p.w * p.h && q.id < p.id)),
		);
		if (cover) {
			p.enabled = false;
			delete p.localReason;
		}
	}
	const mounts = profile.holes.map(screwFor);
	const [lo, hi] = board.bounds;
	for (const h of mounts) {
		const r = h.post / 2;
		const gaps = [h.x - lo[0], hi[0] - h.x, h.y - lo[1], hi[1] - h.y];
		if (h.d < 2 || h.d > 6.8 || Math.min(...gaps) < r || Math.min(...gaps) > 10) continue;
		const near = mounts.some((o) => o !== h && Math.hypot(o.x - h.x, o.y - h.y) < h.post + 1);
		const pair = mounts.some(
			(o) =>
				o !== h &&
				Math.abs(o.d - h.d) < 0.12 &&
				Math.hypot(o.x - h.x, o.y - h.y) > Math.max(9, h.d * 3),
		);
		const clearance = [
			[h.x - r, h.y - r, model.bounds[0][2] - 1],
			[h.x + r, h.y + r, hi[2] + Math.max(2, h.d * 0.75)],
		];
		if (!near && pair && !parts.some((p) => overlaps(clearance, p.bounds))) {
			h.enabled = true;
			h.localReason = '板边成组通孔，柱位和板顶螺钉空间无器件包围盒遮挡';
		}
	}
	return { ports, mounts };
}
