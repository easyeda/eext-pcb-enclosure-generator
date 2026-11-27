export const openingStyles = {
	rectangle: '直角矩形',
	rounded: '圆角矩形',
	capsule: '腰形槽',
	circle: '圆孔',
};

export function openingStyle(p) {
	if (p.kind === 'circle') return 'circle';
	if (!p.radius) return 'rectangle';
	return Math.abs(p.radius - Math.min(p.w, p.h) / 2) < 0.0001 ? 'capsule' : 'rounded';
}
