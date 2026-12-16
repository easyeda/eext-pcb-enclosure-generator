import { designArchive, filenameStem } from './archive.js';
import { boardFeatures, center, planes, portFor, round, span, titles } from './assembly.js';
import { plan, screwFor, standard } from './design.js';
import { directSelections } from './direct.js';
import { apiUrl, defaultModel, defaultBase } from './vision.js';
import { modelLimits, limitsUrl } from './model-limits.js';
import { openingStyle, openingStyles } from './opening.js';
import { viewport } from './viewport.js';
import { stepFacts, manualConstraints, checkReply, askFree } from './free-design.js';
const el = (id) => document.getElementById(id);
const ed = typeof eda === 'undefined' ? null : eda;
const state = { cfg: { ...standard }, ports: [], mounts: [], tab: 'ports', busy: false, sequence: 0 };
const notify = (msg, error = false) => {
	el('status').textContent = msg;
	el('status').className = error ? 'error' : '';
};
let view;
try {
	view = viewport(el('scene'), pick);
} catch {
	notify('WebGL 不可用，可用列表手动设计和导出。');
}
let worker,
	workerUrl,
	wasmReady = new Set(),
	cancelReview;
let dialogue = [],
	undoEdit;
let assemblyId = 0,
	stepFile,
	facts,
	previousProgram;
let freeMode = false;
state.manualParams = [];
async function asset(name) {
	if (ed) {
		const file = await ed.sys_FileSystem.getExtensionFile('/dist/iframe/' + name);
		if (!file) throw Error('扩展包缺少 ' + name);
		return file;
	}
	const r = await fetch('./' + name);
	if (!r.ok) throw Error('资源加载失败：' + name);
	return r.blob();
}
async function job(op, data, signal, onProgress) {
	signal?.throwIfAborted();
	if (!worker) {
		const script = await asset('engine.js');
		workerUrl = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
		worker = new Worker(workerUrl);
	}
	const wasmKey = op === 'read' ? 'reader.wasm' : 'builder.wasm';
	const wasm = wasmReady.has(wasmKey) ? undefined : await (await asset(wasmKey)).arrayBuffer();
	signal?.throwIfAborted();
	return new Promise((resolve, reject) => {
		function cleanup() {
			clearTimeout(timer);
			signal?.removeEventListener('abort', cancel);
			worker.onmessage = null;
			worker.onerror = null;
		}
		function stop(error) {
			cleanup();
			worker.terminate();
			worker = undefined;
			URL.revokeObjectURL(workerUrl);
			wasmReady.clear();
			reject(error);
		}
		const cancel = () => stop(signal.reason);
		const timer = setTimeout(
			() => stop(new DOMException('本地 CAD 运算超过 4 分钟，请重新生成。', 'TimeoutError')),
			240000,
		);
		signal?.addEventListener('abort', cancel, { once: true });
		worker.onerror = () => stop(Error('CAD 工作线程无法运行，请检查客户端版本。'));
		worker.onmessage = ({ data: message }) => {
			if (message.progress) {
				const { label, done, total } = message.progress;
				onProgress?.(label, done, total);
				return;
			}
			cleanup();
			if (message.error) reject(Error(message.error));
			else {
				wasmReady.add(wasmKey);
				resolve(message.value);
			}
		};
		try {
			worker.postMessage({ op, ...data, wasm }, [wasm, data.source].filter(Boolean));
		} catch (e) {
			stop(e);
		}
	});
}
function sync() {
	const ready = !!state.board,
		busy = state.busy;
	el('angles').hidden = !ready || !view;
	el('legend').hidden = !ready || el('mode').value !== 'pcb';
	el('scale').hidden = !ready;
	el('outputBar').hidden = !state.output;
	for (const id of ['fromEDA', 'fileBtn', 'start', 'configBtn']) el(id).disabled = busy;
	for (const node of document.querySelectorAll('.pane input,.pane button,.pane select'))
		node.disabled = !ready || busy;
	for (const id of ['base', 'model', 'protocol', 'key', 'maxOutput']) el(id).disabled = busy;
	el('designSource').disabled = busy;
	el('command').disabled = !ready || busy;
	el('send').disabled = !ready || busy || !el('command').value.trim();
	el('undo').disabled = busy || !undoEdit;
	el('cancelEdit').disabled = !cancelReview;
	for (const id of ['review', 'generate']) el(id).disabled = !ready || busy || (id === 'review' && !view);
	for (const node of document.querySelectorAll('[data-export]')) node.disabled = !state.output || busy;
	el('mode').disabled = !ready || !view || busy;
	for (const opt of Array.from(el('mode').options).slice(1))
		opt.disabled = opt.value === 'overlap' ? !state.output?.overlaps?.length : !state.output;
}
async function run(message, fn) {
	if (state.busy) return;
	state.busy = true;
	sync();
	if (message) notify(message);
	try {
		await fn();
	} catch (e) {
		notify(e.message || '操作失败。', true);
	} finally {
		state.busy = false;
		sync();
	}
}
function tab(name) {
	state.tab = name;
	for (const b of document.querySelectorAll('[data-tab]')) {
		const active = b.dataset.tab === name;
		b.setAttribute('aria-pressed', active);
		el(b.dataset.tab).hidden = !active;
	}
}
function markers() {
	view?.mark(freeMode ? [] : state.ports, state.mounts, state.focus, state.cfg);
}
function setSource(free) {
	freeMode = free;
	el('designSource').value = free ? 'free' : 'local';
	el('localClosure').hidden = free;
	el('sizeHint').textContent = free
		? '可输入本次设计的尺寸约束，留空的项目由 AI 决定。'
		: '基板平放在 XY 面，所有尺寸单位为 mm。';
	settingsFields();
	list();
	markers();
	jointInfo();
}
el('designSource').onchange = () => setSource(el('designSource').value === 'free');
function invalidate() {
	if (freeMode && state.built?.free) {
		el('result').textContent = '约束已修改 · 当前显示上一次生成的实体';
		markers();
		sync();
		return;
	}
	undoEdit = null;
	delete state.cfg.autoJoint;
	if (state.output) {
		state.output = null;
		view?.shell(null);
		el('mode').value = 'pcb';
	}
	state.built = null;
	jointInfo();
	el('result').textContent = '等待生成';
	markers();
	sync();
}
function pick(id) {
	if (state.busy) return;
	el('manual').open = true;
	tab(state.mounts.some((h) => h.id === id) ? 'mounts' : 'ports');
	state.focus = id;
	list();
	markers();
	document.getElementById('row-' + id)?.scrollIntoView({ block: 'nearest' });
}
function field(text, node) {
	const l = document.createElement('label');
	l.append(text, node);
	return l;
}
function numeric(value, change) {
	const n = document.createElement('input');
	n.type = 'number';
	n.step = '0.05';
	n.value = value;
	n.oninput = () => change(n.valueAsNumber);
	return n;
}
function option(value, text) {
	return new Option(text, value);
}
function editGrid(item, isPort) {
	const grid = document.createElement('div');
	grid.className = 'fields';
	const edit = (key, v) => {
		const capsule = isPort && openingStyle(item) === 'capsule';
		item[key] = v;
		item.userFields = [
			...new Set([...(item.userFields ?? []), key, ...(key === 'kind' ? ['radius'] : [])]),
		];
		if (capsule && ['w', 'h'].includes(key)) item.radius = Math.min(item.w, item.h) / 2;
		item.manual = true;
		invalidate();
		notify('尺寸已更改，生成后可检查装配。');
	};
	let axes;
	if (isPort) {
		const side = document.createElement('select');
		for (const [k, t] of Object.entries(titles)) side.add(option(k, t));
		side.value = item.side;
		side.onchange = () => {
			const part = state.model.parts.find((p) => p.id === item.id);
			const anchor = part ? center(part.bounds) : center(state.board.bounds);
			const [, , u, v] = planes[item.side];
			anchor[u] = item.u;
			anchor[v] = item.v;
			if (part) Object.assign(item, portFor(part, state.board, side.value), { enabled: true });
			else {
				const [, , nu, nv] = planes[side.value];
				item.u = round(anchor[nu]);
				item.v = round(anchor[nv]);
			}
			edit('side', side.value);
			list();
		};
		const shape = document.createElement('select');
		for (const [k, label] of Object.entries(openingStyles)) shape.add(option(k, label));
		shape.value = openingStyle(item);
		shape.onchange = () => {
			const half = Math.min(item.w, item.h) / 2;
			item.radius =
				shape.value === 'rounded' ? Math.min(1, half * 0.6) : shape.value === 'capsule' ? half : 0;
			edit('kind', shape.value === 'circle' ? 'circle' : 'rect');
			list();
		};
		grid.append(field('开孔面', side), field('形状', shape));
		axes = planes[item.side].slice(2).map((i) => 'XYZ'[i]);
	}
	const labels = isPort
		? { u: '中心 ' + axes[0], v: '中心 ' + axes[1], w: '宽 mm', h: '高 mm' }
		: { x: '中心 X', y: '中心 Y', pilot: '导孔直径', post: '柱体直径' };
	if (isPort && item.kind === 'circle') {
		labels.w = '直径 mm';
		delete labels.h;
	} else if (isPort) {
		labels.radius = '槽圆角 R (mm)';
		item.radius ??= 0;
	}
	for (const [k, t] of Object.entries(labels))
		grid.append(
			field(
				t,
				numeric(item[k], (v) => edit(k, v)),
			),
		);
	return grid;
}
function list() {
	for (const [key, items] of [
		['portList', state.ports],
		['mountList', state.mounts],
	]) {
		const container = el(key);
		container.replaceChildren();
		const referred = new Set(
			freeMode && previousProgram
				? previousProgram.parts.flatMap((p) => p.ops).flatMap((op) => op.refs ?? [])
				: [],
		);
		for (const item of items) {
			const selected = freeMode && !item.manual ? referred.has(item.id) : item.enabled;
			const card = document.createElement('div');
			card.id = 'row-' + item.id;
			card.className = 'item' + (selected ? ' selected' : '');
			const row = document.createElement('div');
			row.className = 'pickrow';
			const check = document.createElement('input');
			check.type = 'checkbox';
			check.checked = selected;
			check.setAttribute('aria-label', '采用 ' + item.id);
			check.onchange = () => {
				item.enabled = check.checked;
				item.manual = true;
				state.focus = item.id;
				invalidate();
				list();
			};
			const expand = document.createElement('button');
			expand.textContent = item.id + ' · ' + (item.label ?? '通孔 Ø' + item.d + ' mm');
			expand.onclick = () => {
				state.focus = state.focus === item.id ? null : item.id;
				list();
				markers();
			};
			row.append(check, expand);
			card.append(row);
			if (!freeMode && item.localReason) {
				const s = document.createElement('small');
				s.textContent = 'STEP · ' + item.localReason;
				card.append(s);
			}
			if (state.focus === item.id) {
				if (!freeMode || !state.model?.parts.some((p) => p.id === item.id))
					card.append(editGrid(item, key === 'portList'));
				else {
					const s = document.createElement('small');
					s.textContent = '可勾选指定接口，或在对话中描述孔口和方向。';
					card.append(s);
				}
			}
			container.append(card);
		}
	}
	const count = state.mounts.filter((h) => h.enabled).length;
	el('retention').textContent = freeMode
		? '勾选可指定固定孔，其余位置由 AI 结合板形和净空设计。'
		: count
			? '采用 ' + count + ' 个底壳螺丝柱，由板顶装入螺钉。'
			: '未选安装孔，生成时将沿空闲板边布置托座、侧挡和上盖压块。';
	sync();
}
function setBoard(model, board, profile) {
	delete state.cfg.autoJoint;
	dialogue = [];
	undoEdit = null;
	previousProgram = null;
	facts = null;
	state.built = null;
	el('transcript').replaceChildren();
	el('command').value = '';
	jointInfo();
	state.model = model;
	state.board = board;
	state.profile = profile;
	state.focus = null;
	state.output = null;
	Object.assign(state, directSelections(model, board, profile));
	el('scale').textContent = span(board.bounds).map(round).join(' × ') + ' mm';
	el('board').replaceChildren(...model.parts.map((p) => option(p.id, p.id + ' · ' + p.name)));
	el('board').value = board.id;
	el('empty').hidden = true;
	el('result').textContent = '等待生成';
	el('mode').value = 'pcb';
	view?.source(model, board, profile);
	list();
	markers();
}
async function load(file, name) {
	const currentAssemblyId = ++assemblyId;
	let model;
	let fallbackMeta = null;
	let needFallback = false;
	try {
		const result = await job('read', { source: await file.arrayBuffer() });
		if (result?.needsFallback) {
			needFallback = true;
			fallbackMeta = result.meta ?? null;
		} else {
			model = result;
		}
	} catch (e) {
		if (e?.name === 'TimeoutError') throw e;
		needFallback = true;
	}
	if (needFallback) {
		notify('复杂 STEP 装配体，正在切换兼容引擎逐实体解析…');
		model = await job(
			'read-fallback',
			{ source: await file.arrayBuffer(), meta: fallbackMeta, assemblyId: currentAssemblyId },
			undefined,
			(label, done, total) => {
				notify(total ? `${label} (${done}/${total})…` : label);
			},
		);
	}
	let board, profile;
	// Some assemblies lead with a compound or a vertical daughterboard.
	for (const p of [
		model.parts.find((p) => p.id === model.boardId),
		...model.parts.filter((p) => p.id !== model.boardId),
	]) {
		try {
			profile = boardFeatures(p);
			board = p;
			break;
		} catch {}
	}
	if (!board) throw Error('装配中未识别到水平基板，请使基板位于 XY 平面后导出。');
	setBoard(model, board, profile);
	stepFile = file;
	state.file = name;
	el('name').textContent = name;
	tab('ports');
	const fixed = state.mounts.filter((p) => p.enabled).length;
	notify(
		'STEP 本地解析完成，预选 ' +
			state.ports.filter((p) => p.enabled).length +
			' 处开孔，' +
			(fixed ? fixed + ' 处螺丝柱。' : '未预选螺丝柱，将使用板边限位。') +
			'可直接生成或手动调整。',
	);
}
el('board').onchange = () => {
	const b = state.model.parts.find((p) => p.id === el('board').value);
	try {
		setBoard(state.model, b, boardFeatures(b));
		notify('基准板已更改，已重新计算候选。');
	} catch (e) {
		el('board').value = state.board.id;
		notify(e.message, true);
	}
};
el('fromEDA').hidden = !ed;
el('fromEDA').onclick = () =>
	run('正在导出当前 PCB 装配…', async () => {
		const doc = await ed.dmt_SelectControl.getCurrentDocumentInfo();
		if (doc?.documentType !== 3) throw Error('请先激活 PCB 文档。');
		const step = await ed.pcb_ManufactureData.get3DFile(
			'Caseform-PCB',
			'step',
			['Component Model'],
			'Outfit',
			true,
		);
		if (!step?.size) throw Error('EDA 没有返回 STEP，请检查器件模型或手动导入。');
		await load(step, step.name || 'PCB.step');
	});
el('fileBtn').onclick = () => el('file').click();
el('file').onchange = () => {
	const file = el('file').files[0];
	el('file').value = '';
	if (file) run('解析 STEP 装配…', () => load(file, file.name));
};
el('start').onclick = () => el('file').click();
for (const node of document.querySelectorAll('[data-tab]')) node.onclick = () => tab(node.dataset.tab);
for (const node of document.querySelectorAll('[data-camera]'))
	node.onclick = () => view?.orient(node.dataset.camera);
el('mode').onchange = () => {
	view?.mode(el('mode').value);
	view?.orient();
	sync();
};
const parameterNames = {
	wall: '基础壁厚',
	lidThickness: '盖厚（空白跟随壁厚）',
	floorThickness: '底厚（空白跟随壁厚）',
	gap: '板边单侧间隙',
	under: '板底元件余量',
	over: '板顶元件余量',
	fit: '盖缘配合间隙',
	cornerRadius: '壳体四角 R (mm)',
	edgeRadius: '顶底外沿 R (mm)',
	trayColor: '底壳颜色',
	lidColor: '上盖颜色',
};
function markParam(key) {
	if (!state.manualParams.includes(key)) state.manualParams.push(key);
}
function settingsFields() {
	el('params').replaceChildren();
	for (const [key, label] of Object.entries(parameterNames)) {
		let input;
		if (key.endsWith('Color')) {
			input = document.createElement('input');
			input.type = 'color';
			input.value = state.cfg[key];
			input.onchange = () => {
				state.cfg[key] = input.value;
				markParam(key);
				invalidate();
			};
		} else {
			input = numeric(
				freeMode && !state.manualParams.includes(key) ? '' : (state.cfg[key] ?? ''),
				(v) => {
					if (freeMode && input.value === '') {
						state.manualParams = state.manualParams.filter((k) => k !== key);
						state.cfg[key] = standard[key];
						invalidate();
						return;
					}
					state.cfg[key] = key.endsWith('Thickness') && input.value === '' ? null : v;
					markParam(key);
					invalidate();
				},
			);
		}
		el('params').append(field(label, input));
	}
	el('closure').value = state.cfg.closure;
}
function jointInfo() {
	if (freeMode) {
		el('jointInfo').textContent = 'AI 固定结构见装配视图和设计对话。';
		return;
	}
	const j = state.built?.closure;
	let info = '自动匹配隐藏结构。点击「AI 设计固定结构」可按本板的开孔与装配空间设计并生成。';
	if (j?.kind === 'bottom')
		info =
			j.sites.length +
			' 颗 ' +
			j.size +
			' 从底面沉孔穿过 PCB 安装孔，锁入上盖盲柱；导孔深 ' +
			round(j.depth) +
			' mm。';
	if (j?.kind === 'snap')
		info =
			j.sites.length +
			' 处内藏卡扣，弹臂宽 ' +
			round(j.width) +
			' mm，咬合 ' +
			round(j.engagement) +
			' mm。';
	if (state.cfg.closure === 'rim') info = '上盖靠止口对齐，未设置锁紧螺丝。';
	if (j?.kind === 'ears') info = '四个外耳，上盖通孔 Ø' + j.pass + ' mm，底壳导孔 Ø' + j.pilot + ' mm。';
	el('jointInfo').textContent = info;
	if (j?.kind === 'bottom')
		el('retention').textContent =
			j.sites.map((s) => s.id).join('、') + ' 的柱位与合盖螺钉共轴，板底支承和上盖柱共同限位。';
}
settingsFields();
el('closure').onchange = () => {
	state.cfg.closure = el('closure').value;
	markParam('closure');
	invalidate();
};
el('customPort').onclick = () => {
	const [x, y] = center(state.board.bounds);
	const id = 'A' + ++state.sequence;
	state.ports.push({
		id,
		label: '自定开孔',
		userFields: ['side', 'u', 'v', 'w', 'h'],
		side: 'roof',
		u: round(x),
		v: round(y),
		w: 8,
		h: 5,
		enabled: true,
		manual: true,
	});
	state.focus = id;
	invalidate();
	list();
};
el('customMount').onclick = () => {
	const [x, y] = center(state.board.bounds);
	const id = 'S' + ++state.sequence;
	state.mounts.push({
		...screwFor({ x: round(x), y: round(y), d: 3.2, id }),
		label: '自定螺丝柱',
		userFields: ['x', 'y', 'post', 'pilot'],
		manual: true,
		enabled: true,
	});
	state.focus = id;
	invalidate();
	list();
};
const configKey = 'caseform.vision.v1';
el('base').value = defaultBase;
el('model').value = defaultModel;
const getCfg = () => ({
	base: el('base').value.trim(),
	protocol: el('protocol').value,
	model: el('model').value.trim(),
	key: el('key').value.trim(),
	maxOutput: el('maxOutput').value,
});
let overrides = {},
	lookupTimer,
	lookupVersion = 0;
function limitId() {
	const cfg = getCfg();
	try {
		return JSON.stringify([apiUrl(cfg.base, cfg.protocol), cfg.model]);
	} catch {
		return '';
	}
}
function refreshLimits() {
	const version = ++lookupVersion,
		cfg = getCfg();
	clearTimeout(lookupTimer);
	el('maxOutput').value = overrides[limitId()] ?? '';
	el('maxOutput').placeholder = '自动';
	if (el('config').hidden) return;
	if (!limitsUrl(cfg.base, cfg.model)) {
		el('limitsStatus').textContent = '此地址未提供自动识别，输出可留空使用服务默认值。';
		return;
	}
	el('limitsStatus').textContent = '正在读取模型限额…';
	lookupTimer = setTimeout(async () => {
		const { context, output } = await modelLimits(cfg);
		if (version !== lookupVersion) return;
		el('maxOutput').placeholder = output ? output + '（自动）' : '服务默认';
		el('limitsStatus').textContent =
			'上下文窗口 ' +
			(context ?? '未知') +
			' · 最大输出 ' +
			(output ?? '未知') +
			' tokens。清空输入框恢复自动。';
	}, 250);
}
const storage = ed?.sys_Storage;
let pendingStorage = Promise.resolve(),
	keyVersion = 0;
const readSetting = (k) => (storage ? storage.getExtensionUserConfig(k) : localStorage.getItem(k));
function storeSetting(k, value) {
	const op = pendingStorage.then(async () => {
		if (storage) {
			const ok =
				value === null
					? await storage.deleteExtensionUserConfig(k)
					: await storage.setExtensionUserConfig(k, value);
			if (ok === false && value !== null) throw Error('设置保存失败');
		} else if (value === null) localStorage.removeItem(k);
		else localStorage.setItem(k, value);
	});
	pendingStorage = op.catch(() => {});
	return op;
}
function credentialId() {
	const { base } = getCfg();
	const route = /\/chat\/completions\/?$/.test(base) ? 'chat' : 'responses';
	const url = new URL(apiUrl(base, route));
	return (
		'caseform.key.' +
		encodeURIComponent(url.origin + url.pathname.replace(/\/(?:responses|chat\/completions)$/, ''))
	);
}
async function loadKey() {
	const revision = ++keyVersion;
	el('key').value = '';
	el('keyStatus').textContent = '';
	try {
		const id = credentialId();
		await pendingStorage;
		const saved = await readSetting(id);
		if (revision === keyVersion && saved) {
			el('key').value = saved;
			el('keyStatus').textContent = '已恢复此服务的密钥。';
		}
	} catch {
		if (revision === keyVersion) el('keyStatus').textContent = '无法读取此服务的密钥。';
	}
}
async function saveKey() {
	const revision = ++keyVersion;
	try {
		const value = el('key').value.trim();
		await storeSetting(credentialId(), value || null);
		if (revision === keyVersion)
			el('keyStatus').textContent = value ? '密钥已保存到当前用户的扩展设置。' : '已清除保存的密钥。';
	} catch {
		if (revision === keyVersion) el('keyStatus').textContent = '密钥保存失败，本次窗口仍可使用。';
	}
}
async function restore() {
	try {
		const raw = await readSetting(configKey);
		const c = JSON.parse(raw || '{}');
		if (c.overrides && typeof c.overrides === 'object') overrides = c.overrides;
		const oldDefault =
			!c.version &&
			c.base?.replace(/\/+$/, '') === 'https://api.openai.com/v1' &&
			c.model === 'gpt-6.1-sol' &&
			c.protocol !== 'chat';
		if (!oldDefault) {
			if (c.base) el('base').value = c.base;
			if (c.model) el('model').value = c.model;
			if (['chat', 'responses'].includes(c.protocol)) el('protocol').value = c.protocol;
		} else await persist();
		refreshLimits();
		await loadKey();
	} catch {}
}
async function persist() {
	const { base, protocol, model } = getCfg();
	const raw = JSON.stringify({ version: 2, base, protocol, model, overrides });
	try {
		await storeSetting(configKey, raw);
	} catch {
		el('keyStatus').textContent = '服务设置保存失败。';
	}
}
el('maxOutput').oninput = () => {
	const k = limitId();
	if (!k) return;
	const v = el('maxOutput').value;
	if (v) overrides[k] = v;
	else delete overrides[k];
	void persist();
};
el('model').oninput = refreshLimits;
el('base').oninput = () => {
	refreshLimits();
	++keyVersion;
	el('key').value = '';
	el('keyStatus').textContent = '';
};
el('base').onchange = () => {
	void persist();
	void loadKey();
};
el('model').onchange = persist;
el('protocol').onchange = () => {
	refreshLimits();
	void persist();
};
el('key').oninput = saveKey;
function setConfig(open) {
	el('config').hidden = !open;
	el('configBtn').setAttribute('aria-expanded', String(open));
	refreshLimits();
}
el('configBtn').onclick = () => setConfig(el('config').hidden);
function modelConfig() {
	const cfg = getCfg();
	cfg.model ||= defaultModel;
	const url = apiUrl(cfg.base, cfg.protocol);
	if (!cfg.key && ['api.openai.com', 'openrouter.ai'].includes(new URL(url).hostname)) {
		setConfig(true);
		el('config').scrollIntoView({ block: 'nearest' });
		throw Error('请在模型设置中填写 API Key。');
	}
	return cfg;
}
function snapshot() {
	return { design: state.built, output: state.output, mode: el('mode').value, program: previousProgram };
}
async function freeDesign(request, chat = false) {
	setSource(true);
	await aiTask('正在读取 STEP 几何与装配视图…', async () => {
		const cfg = modelConfig();
		if (!view) throw Error('AI 设计需要三维装配视图，请启用 WebGL 后重试。');
		const history = dialogue.slice();
		if (chat) chatLine('user', request);
		const controller = new AbortController();
		cancelReview = controller;
		const cancelButton = el(chat ? 'cancelEdit' : 'cancel');
		cancelButton.hidden = false;
		cancelButton.disabled = false;
		try {
			facts ??= stepFacts(state.model, state.board, state.profile);
			const constraints = manualConstraints(state);
			const ids = new Set([...state.ports, ...state.mounts].map((p) => p.id));
			const parts = state.model.parts.filter((p) => p !== state.board);
			const labeled = parts
				.slice()
				.sort(
					(a, b) =>
						Number(state.focus === b.id) - Number(state.focus === a.id) ||
						Math.max(...span(b.bounds)) - Math.max(...span(a.bounds)),
				)
				.slice(0, 32);
			const images = view.images(labeled, state.profile.holes.slice(0, 24));
			const data = {
				request,
				step: facts,
				constraints,
				selected: state.focus,
				previous: previousProgram ?? null,
				history,
			};
			for (let attempt = 0; attempt < 2; attempt++) {
				let stage = attempt ? '等待 AI 修正几何' : '等待 AI 设计装配零件';
				const started = Date.now();
				let limitInfo = '';
				cfg.onReceive = () => {
					stage = attempt ? '正在接收 AI 修正方案' : '正在接收 AI 设计方案';
					updateWait();
				};
				cfg.onBudget = (b) => {
					limitInfo = b.output ? ' · 本轮最大输出 ' + b.output + ' tokens' : '';
					if (b.omitted) limitInfo += ' · 已略去 ' + b.omitted + ' 条较早对话';
					updateWait();
				};
				function updateWait() {
					const seconds = Math.floor((Date.now() - started) / 1000);
					chatProgress(
						stage +
							' · ' +
							Math.floor(seconds / 60) +
							' 分 ' +
							(seconds % 60) +
							' 秒' +
							limitInfo +
							'，可取消。',
					);
				}
				updateWait();
				const tick = setInterval(updateWait, 5000);
				let reply;
				try {
					reply = await askFree(cfg, data, images, controller.signal);
				} finally {
					clearInterval(tick);
				}
				controller.signal.throwIfAborted();
				try {
					const program = checkReply(reply, ids, constraints);
					if (!program) {
						if (!chat) throw Error('本次需要可执行的零件几何。' + reply.message);
						chatLine('assistant', reply.message);
						el('command').value = '';
						return;
					}
					chatProgress('正在准备 CAD 引擎与 STEP 装配…');
					const output = await job(
						'free',
						{ program, file: stepFile, assemblyId },
						controller.signal,
						chatProgress,
					);
					controller.signal.throwIfAborted();
					const design = { free: true, outer: output.envelope };
					undoEdit = snapshot();
					previousProgram = program;
					list();
					markers();
					showDesign(design, output, output.overlaps.length ? 'overlap' : 'explode');
					chatLine('assistant', [reply.message, ...output.warnings].join('\n'));
					if (chat) el('command').value = '';
					return;
				} catch (e) {
					controller.signal.throwIfAborted();
					if (attempt || e.name === 'TimeoutError') throw e;
					data.rejected = {
						error: e.message,
						geometry: reply?.parts
							? { parts: reply.parts }
							: { tray: reply?.tray, lid: reply?.lid },
					};
				}
			}
		} catch (e) {
			throw Error(controller.signal.aborted ? '已取消设计。' : e.message || '生成失败。');
		} finally {
			cancelReview = null;
			cancelButton.hidden = true;
		}
	});
}
el('review').onclick = () => freeDesign('根据本次 STEP 和视图，自主设计并生成完整的可装配外壳。');
el('designJoint').onclick = () =>
	freeDesign(
		'根据当前板形和装配空间自行设计各零件的固定、配合和必要加强，并生成完整实体。尽量保留已有的其余几何。',
	);
el('cancel').onclick = el('cancelEdit').onclick = () => cancelReview?.abort();
function showDesign(design, output, mode = 'explode') {
	state.built = design;
	state.output = output;
	view?.shell(output);
	el('mode').value = output ? mode : 'pcb';
	view?.mode(el('mode').value);
	jointInfo();
	if (mode === 'overlap') view?.orient();
	if (design?.free) {
		el('result').textContent =
			span(design.outer).map(round).join(' × ') +
			' mm · ' +
			output.files.length +
			' 个零件 · AI 自由建模' +
			(output.warnings.length ? ' · 有装配提示' : '');
		notify(
			output.overlaps.length
				? '红色区域为实体重叠处，可切换装配视图或导出。'
				: output.warnings.length
					? '实体已生成，装配检查详情见对话。'
					: '实体已生成，可查看装配或导出。',
		);
		return;
	}
	el('result').textContent = design
		? span(design.closure.envelope).map(round).join(' × ') +
			' mm · ' +
			design.closure.label +
			' · ' +
			(design.screws.length ? design.screws.length + ' 根 PCB 柱' : design.pads.length + ' 组限位')
		: '等待生成';
	if (design)
		notify(
			design.warnings.length
				? '请复核：\n' + design.warnings.join('\n')
				: '上下壳已生成，可查看分解装配或导出。',
		);
}
el('generate').onclick = () =>
	freeMode
		? freeDesign('根据本次 STEP、视图与手动约束生成完整外壳。')
		: run('正在构建并校验上下壳实体…', async () => {
				const design = plan(
					state.model,
					state.board,
					state.profile,
					state.ports,
					state.mounts,
					state.cfg,
				);
				const output = await job('build', { design });
				previousProgram = null;
				undoEdit = null;
				showDesign(design, output);
			});
let pendingChat;
function chatProgress(text, done, total) {
	if (!pendingChat) {
		pendingChat = document.createElement('p');
		pendingChat.className = 'design-progress';
		const label = document.createElement('span'),
			bar = document.createElement('progress');
		label.id = 'design-progress-label';
		bar.setAttribute('aria-labelledby', label.id);
		pendingChat.append(label, bar);
		el('transcript').append(pendingChat);
	}
	const [label, bar] = pendingChat.children;
	if (total > 0) {
		label.textContent = text + ' · ' + done + '/' + total;
		bar.max = total;
		bar.value = done;
	} else {
		label.textContent = text;
		bar.removeAttribute('value');
	}
	el('transcript').scrollTop = el('transcript').scrollHeight;
}
function endPending() {
	pendingChat?.remove();
	pendingChat = null;
}
function aiTask(message, fn) {
	return run(null, async () => {
		chatProgress(message);
		try {
			await fn();
		} catch (e) {
			chatLine('assistant', e.message || 'AI 请求失败。');
		} finally {
			endPending();
		}
	});
}
function chatLine(role, content, applied) {
	endPending();
	dialogue.push({ role, content, ...(applied ? { applied } : {}) });
	const p = document.createElement('p');
	p.className = role;
	p.textContent = (role === 'user' ? '你 · ' : '壳作 · ') + content;
	el('transcript').append(p);
	el('transcript').scrollTop = el('transcript').scrollHeight;
}
el('command').oninput = sync;
el('command').onkeydown = (e) => {
	if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing) {
		e.preventDefault();
		el('chatForm').requestSubmit();
	}
};
el('chatForm').onsubmit = (e) => {
	e.preventDefault();
	const request = el('command').value.trim();
	if (request && state.board && !state.busy) void freeDesign(request, true);
};
el('undo').onclick = () => {
	if (!undoEdit || state.busy) return;
	const old = undoEdit;
	undoEdit = null;
	previousProgram = old.program;
	list();
	markers();
	showDesign(old.design, old.output, old.mode);
	sync();
	chatLine('assistant', '已撤销上一次 AI 设计。');
	notify('已恢复上一次结果。');
};
el('exportZip').onclick = () =>
	run('正在打包 STEP 和各零件 STL…', async () => {
		const stem = filenameStem(state.file.replace(/\.(?:step|stp)$/i, '')) + '-外壳';
		const blob = await designArchive(state.output, stem),
			name = stem + '.zip';
		if (ed) await ed.sys_FileSystem.saveFile(blob, name);
		else {
			const a = document.createElement('a');
			a.href = URL.createObjectURL(blob);
			a.download = name;
			a.click();
			setTimeout(() => URL.revokeObjectURL(a.href), 20000);
		}
		notify('已发起保存 ' + name);
	});
void restore();
sync();
