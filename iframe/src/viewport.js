import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { center, span, planes, combineBounds } from './assembly.js';

export function viewport(host, onPick) {
	const renderer = new T.WebGLRenderer({ antialias: true });
	renderer.setPixelRatio(Math.min(2, devicePixelRatio));
	renderer.setClearColor(0xe8ebee);
	host.prepend(renderer.domElement);
	const scene = new T.Scene(),
		source = new T.Group(),
		shell = new T.Group(),
		marks = new T.Group();
	const collisions = new T.Group();
	scene.add(source, shell, marks, collisions, new T.HemisphereLight(0xffffff, 0xc3c7c8, 2.6));
	const sun = new T.DirectionalLight(0xffffff, 2.5);
	sun.position.set(-40, -70, 110);
	scene.add(sun);
	const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
	camera.up.set(0, 0, 1);
	const control = new OrbitControls(camera, renderer.domElement);
	let board,
		model,
		profile,
		display = 'pcb',
		height = 80,
		focus,
		assembledBounds,
		explodedBounds;
	const mesh = (part, color) => {
		const g = new T.BufferGeometry();
		g.setAttribute('position', new T.BufferAttribute(part.xyz, 3));
		g.setIndex(new T.BufferAttribute(part.indices, 1));
		g.computeVertexNormals();
		return new T.Mesh(g, new T.MeshStandardMaterial({ color, roughness: 0.72, side: T.DoubleSide }));
	};
	function clear(group) {
		for (const obj of [...group.children]) {
			group.remove(obj);
			obj.geometry.dispose();
			obj.material.dispose();
		}
	}
	function project(cam, aspect, h) {
		cam.left = (-h * aspect) / 2;
		cam.right = -cam.left;
		cam.top = h / 2;
		cam.bottom = -cam.top;
		cam.updateProjectionMatrix();
	}
	function resize() {
		const w = Math.max(host.clientWidth, 1),
			h = Math.max(host.clientHeight, 1);
		renderer.setSize(w, h, false);
		project(camera, w / h, height);
		renderer.render(scene, camera);
	}
	function place(cam, b, dir, aspect) {
		const target = new T.Vector3(...center(b));
		const size = Math.max(1, Math.hypot(...span(b)));
		cam.position.copy(target).add(new T.Vector3(...dir).normalize().multiplyScalar(size * 2));
		cam.up.set(0, 0, 1);
		if (Math.abs(dir[2]) === 1 && !dir[0] && !dir[1]) cam.up.set(0, 1, 0);
		cam.near = size * 0.01;
		cam.far = size * 6;
		cam.zoom = 1;
		cam.lookAt(target);
		const h = (size * 1.12) / Math.min(1, aspect);
		project(cam, aspect, h);
		cam.updateMatrixWorld();
		return { target, h };
	}
	function orient(angle = 'iso') {
		if (!model) return;
		const frame =
			display === 'explode'
				? explodedBounds
				: display === 'closed'
					? assembledBounds
					: display === 'overlap'
						? combineBounds([model.bounds, assembledBounds])
						: model.bounds;
		const dir = { iso: [-1.1, -1.45, 1.15], top: [0, 0, 1], bottom: [0, 0, -1] }[angle];
		const { target, h } = place(
			camera,
			frame,
			dir,
			Math.max(host.clientWidth, 1) / Math.max(host.clientHeight, 1),
		);
		height = h;
		control.target.copy(target);
		control.update();
		resize();
	}
	function planExplosion(parts) {
		assembledBounds = combineBounds(parts.map((p) => p.bounds));
		const entries = [
			{ node: source, bounds: model.bounds },
			...parts.map((p, i) => ({ node: shell.children[i], bounds: p.bounds })),
		];
		entries.sort((a, b) => center(a.bounds)[2] - center(b.bounds)[2]);
		const gap = Math.max(5, Math.min(...span(model.bounds).slice(0, 2)) * 0.3);
		let top = entries[0].bounds[0][2] - gap;
		explodedBounds = combineBounds(
			entries.map(({ node, bounds }) => {
				const dz = Math.max(0, top + gap - bounds[0][2]);
				node.userData.explodeZ = dz;
				top = bounds[1][2] + dz;
				return bounds.map(([x, y, z]) => [x, y, z + dz]);
			}),
		);
	}
	function draw() {
		renderer.render(scene, camera);
	}
	control.addEventListener('change', draw);
	new ResizeObserver(resize).observe(host);
	let start;
	const ray = new T.Raycaster();
	renderer.domElement.onpointerdown = (e) => {
		if (e.button === 0) start = [e.clientX, e.clientY];
	};
	renderer.domElement.onpointerup = (e) => {
		if (!start) return;
		const moved = Math.hypot(e.clientX - start[0], e.clientY - start[1]);
		start = null;
		if (moved > 4 || !board || display !== 'pcb') return;
		const r = renderer.domElement.getBoundingClientRect();
		ray.setFromCamera(
			new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2),
			camera,
		);
		// A drilled hole is empty. Intersect its actual top/bottom plane for picking.
		const z = board.bounds[camera.position.z >= center(board.bounds)[2] ? 1 : 0][2];
		const point = ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 0, 1), -z), new T.Vector3());
		const hit = ray.intersectObjects(source.children)[0];
		const hole =
			point && profile?.holes.find((h) => Math.hypot(h.x - point.x, h.y - point.y) < h.d / 2 + 0.25);
		if (hole && (!hit || hit.distance >= camera.position.distanceTo(point) - 0.4)) onPick(hole.id);
		else if (hit && hit.object.userData.id !== board.id) onPick(hit.object.userData.id);
	};
	function setMode(mode) {
		display = mode;
		source.visible = mode !== 'closed';
		marks.visible = mode === 'pcb';
		shell.visible = mode !== 'pcb';
		collisions.visible = mode === 'overlap';
		for (const part of shell.children) {
			part.material.transparent = collisions.visible;
			part.material.opacity = collisions.visible ? 0.2 : 1;
			part.material.depthWrite = !collisions.visible;
		}
		for (const node of [source, ...shell.children])
			node.position.z = mode === 'explode' ? node.userData.explodeZ : 0;
		draw();
	}
	return {
		source(m, b, p) {
			model = m;
			board = b;
			profile = p;
			assembledBounds = null;
			explodedBounds = null;
			clear(source);
			clear(shell);
			clear(marks);
			clear(collisions);
			for (const part of m.parts) {
				const color =
					part.id === b.id ? 0x287463 : part.color ? new T.Color(...part.color) : 0x727e8b;
				const obj = mesh(part, color);
				obj.userData.id = part.id;
				source.add(obj);
			}
			setMode('pcb');
			orient();
		},
		mark(ports, holes, id, cfg) {
			if (!board) return;
			focus = id;
			clear(marks);
			for (const obj of source.children)
				obj.material.emissive.set(obj.userData.id === focus ? 0x714615 : 0x000000);
			for (const h of holes) {
				const ring = new T.Mesh(
					new T.RingGeometry(Math.max(0.1, h.d / 2 - 0.22), h.d / 2 + 0.22, 40),
					new T.MeshBasicMaterial({
						color: h.enabled ? 0xe98929 : 0x3a9bb0,
						side: T.DoubleSide,
						depthTest: false,
					}),
				);
				ring.renderOrder = 4;
				ring.position.set(h.x, h.y, board.bounds[1][2] + 0.05);
				marks.add(ring);
			}
			for (const p of ports.filter((p) => p.enabled)) {
				const [a, s, u, v] = planes[p.side],
					k = Number(s > 0),
					pt = [],
					dims = [];
				const thickness =
					a === 2 ? ((s > 0 ? cfg.lidThickness : cfg.floorThickness) ?? cfg.wall) : cfg.wall;
				pt[a] =
					(a === 2 ? model : board).bounds[k][a] +
					s * (thickness + (a === 2 ? (s > 0 ? cfg.over : cfg.under) : cfg.gap));
				pt[u] = p.u;
				pt[v] = p.v;
				dims[a] = 0.14;
				dims[u] = p.w;
				dims[v] = p.kind === 'circle' ? p.w : p.h;
				if (![...pt, ...dims].every(Number.isFinite) || Math.min(...dims) <= 0) continue;
				let geom;
				if (p.kind === 'circle') geom = new T.CylinderGeometry(p.w / 2, p.w / 2, 0.14, 40);
				else if (p.radius > 0 && p.radius <= Math.min(p.w, p.h) / 2) {
					const x = p.w / 2,
						y = p.h / 2,
						r = p.radius,
						outline = new T.Shape();
					outline.moveTo(x - r, y);
					outline.lineTo(-x + r, y);
					outline.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
					outline.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
					outline.absarc(x - r, -y + r, r, Math.PI * 1.5, Math.PI * 2, false);
					outline.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
					geom = new T.ExtrudeGeometry(outline, {
						depth: 0.14,
						bevelEnabled: false,
						curveSegments: 12,
					});
					const U = new T.Vector3().setComponent(u, 1),
						V = new T.Vector3().setComponent(v, 1);
					geom.applyMatrix4(new T.Matrix4().makeBasis(U, V, U.clone().cross(V)));
				} else geom = new T.BoxGeometry(...dims);
				const slab = new T.Mesh(
					geom,
					new T.MeshBasicMaterial({
						color: 0xe58b2d,
						transparent: true,
						opacity: 0.55,
						depthWrite: false,
					}),
				);
				if (p.kind === 'circle')
					slab.quaternion.setFromUnitVectors(
						new T.Vector3(0, 1, 0),
						new T.Vector3().setComponent(a, 1),
					);
				slab.position.set(...pt);
				marks.add(slab);
			}
			draw();
		},
		shell(output) {
			clear(shell);
			clear(collisions);
			if (output) {
				for (const part of output.meshes) {
					const obj = mesh(part, part.color);
					obj.name = part.name;
					shell.add(obj);
				}
				planExplosion(output.meshes);
			}
			for (const p of output?.overlaps ?? []) {
				const obj = mesh(p, 0xff3329);
				obj.material.emissive.setHex(0x8b130e);
				obj.material.transparent = true;
				obj.material.depthTest = false;
				obj.material.depthWrite = false;
				obj.renderOrder = 10;
				collisions.add(obj);
			}
			setMode(output ? 'explode' : 'pcb');
			if (output) orient();
		},
		orient,
		mode: setMode,
		images(parts, holes) {
			const tile = 760,
				images = [];
			const prior = [source.visible, marks.visible, shell.visible, collisions.visible];
			const selected = source.children.find((o) => o.userData.id === focus);
			if (selected) selected.material.emissive.set(0);
			const pcbOffset = source.position.z;
			source.position.z = 0;
			source.visible = true;
			marks.visible = false;
			shell.visible = false;
			collisions.visible = false;
			const cam = camera.clone(),
				ratio = renderer.getPixelRatio();
			try {
				renderer.setPixelRatio(1);
				renderer.setSize(tile, tile, false);
				for (const [title, dir] of [
					['TOP (+Z), X right, Y up', [0, 0, 1]],
					['BOTTOM (-Z), X left, Y up', [0, 0, -1]],
					['ISO (+X,-Y,+Z)', [1, -1.3, 1]],
				]) {
					place(cam, model.bounds, dir, 1);
					renderer.render(scene, cam);
					const canvas = document.createElement('canvas');
					canvas.width = tile;
					canvas.height = tile;
					const ctx = canvas.getContext('2d');
					ctx.drawImage(renderer.domElement, 0, 0);
					ctx.font = 'bold 16px sans-serif';
					ctx.fillStyle = '#273543';
					ctx.fillText(title, 16, 27);
					const occupied = [];
					for (const item of [...parts, ...holes]) {
						const at = item.bounds ? center(item.bounds) : [item.x, item.y, board.bounds[1][2]];
						const proj = new T.Vector3(...at).project(cam);
						const x = ((proj.x + 1) * tile) / 2,
							y = ((1 - proj.y) * tile) / 2;
						const w = ctx.measureText(item.id).width + 8;
						let lx = Math.max(2, Math.min(tile - w - 2, x + 8)),
							ly = Math.max(46, Math.min(tile - 8, y - 6));
						while (
							occupied.some((o) => Math.abs(o[1] - ly) < 19 && Math.abs(o[0] - lx) < w + 5)
						) {
							ly += 20;
							if (ly > tile - 8) {
								ly = 48;
								lx += w + 6;
							}
						}
						occupied.push([lx, ly]);
						ctx.strokeStyle = '#314b55';
						ctx.beginPath();
						ctx.moveTo(x, y);
						ctx.lineTo(lx, ly - 6);
						ctx.stroke();
						ctx.fillStyle = item.bounds ? '#23364c' : '#136554';
						ctx.fillRect(lx, ly - 15, w, 19);
						ctx.fillStyle = '#fff';
						ctx.fillText(item.id, lx + 4, ly);
					}
					images.push(canvas.toDataURL('image/jpeg', 0.85));
				}
			} finally {
				[source.visible, marks.visible, shell.visible, collisions.visible] = prior;
				source.position.z = pcbOffset;
				if (selected) selected.material.emissive.set(0x714615);
				renderer.setPixelRatio(ratio);
				resize();
			}
			return images;
		},
	};
}
