const cache = new Map();
const positive = (v) => (Number.isSafeInteger(v) && v > 0 ? v : undefined);

export function limitsUrl(base, model) {
	let url;
	try {
		url = new URL(base);
	} catch {
		return;
	}
	if (
		url.origin !== 'https://openrouter.ai' ||
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		!/^\/api\/v1(?:\/(?:chat\/completions|responses))?\/?$/.test(url.pathname)
	)
		return;
	const segments = model.trim().split('/');
	if (segments.length !== 2 || segments.some((s) => !s || s === '.' || s === '..')) return;
	return url.origin + '/api/v1/model/' + segments.map(encodeURIComponent).join('/');
}

export async function modelLimits(cfg, transport = fetch) {
	const url = limitsUrl(cfg.base, cfg.model);
	if (!url) return {};
	const cached = cache.get(url);
	if (cached && cached.until > Date.now()) return cached.promise;
	const entry = { until: Infinity };
	entry.promise = (async () => {
		try {
			const response = await transport(url, {
				credentials: 'omit',
				redirect: 'error',
				signal: AbortSignal.timeout(4000),
			});
			if (!response.ok) return {};
			const { data } = await response.json();
			const windows = [data?.context_length, data?.top_provider?.context_length].filter(positive);
			return {
				context: windows.length ? Math.min(...windows) : undefined,
				output: positive(data?.top_provider?.max_completion_tokens),
			};
		} catch {
			return {};
		}
	})().then((limits) => {
		entry.until = Date.now() + (limits.context || limits.output ? 3600000 : 15000);
		return limits;
	});
	cache.set(url, entry);
	return entry.promise;
}

// Local estimate for text and the studio's 760 px views. The provider owns the exact tokenizer.
function estimatedInput(instructions, text, images) {
	return Math.ceil(
		(new TextEncoder().encode(instructions).length + new TextEncoder().encode(text).length) / 2.5 +
			images.length * 2048 +
			128,
	);
}
export function fitRequest(instructions, data, images, limits, manual) {
	const override = manual === '' || manual == null ? undefined : Number(manual);
	if (override !== undefined && !positive(override)) throw Error('最大输出须为正整数，留空可恢复自动。');
	const cap = limits.output && override ? Math.min(override, limits.output) : (override ?? limits.output);
	const history = Array.isArray(data.history) ? data.history : [];
	let start = limits.context ? 0 : Math.max(0, history.length - 12);
	function pack(from) {
		const text = JSON.stringify(from ? { ...data, history: history.slice(from) } : data);
		const estimated = estimatedInput(instructions, text, images);
		const space =
			limits.context === undefined ? Infinity : limits.context - estimated - Math.ceil(estimated * 0.1);
		return { text, estimated, space };
	}
	let request = pack(start);
	// Keep as much history as fits alongside the requested output and essential CAD data.
	if (limits.context && history.length && request.space < (cap ?? 1)) {
		const target = Math.min(cap ?? 1, pack(history.length).space);
		let low = 0,
			high = history.length;
		while (low < high) {
			const mid = Math.floor((low + high) / 2);
			if (pack(mid).space < target) low = mid + 1;
			else high = mid;
		}
		start = low;
		request = pack(start);
	}
	if (request.space < 1)
		throw Error(
			'当前 STEP、视图和设计数据估计超过模型上下文窗口（' +
				limits.context +
				' tokens），请选用更大窗口的模型。',
		);
	const output = cap === undefined ? undefined : Math.min(cap, request.space);
	return {
		text: request.text,
		estimated: request.estimated,
		context: limits.context,
		output,
		omitted: start,
	};
}
