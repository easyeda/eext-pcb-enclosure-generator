import { fitRequest, modelLimits } from './model-limits.js';
export const defaultModel = 'qwen/qwen4-max';
export const defaultBase = 'https://openrouter.ai/api/v1';
export function apiUrl(base, protocol) {
	const u = new URL(base.trim());
	if (
		(u.protocol !== 'https:' &&
			!(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) ||
		u.username ||
		u.password ||
		u.search ||
		u.hash
	)
		throw Error('请填写 HTTPS API 地址，本机服务可使用 HTTP。');
	const route = protocol === 'chat' ? 'chat/completions' : 'responses';
	const path = u.pathname.replace(/\/+$/, '');
	u.pathname = path.endsWith('/' + route) ? path : path + '/' + route;
	return u.href;
}
export async function requestJson(cfg, instructions, data, images, signal, transport = fetch) {
	const url = apiUrl(cfg.base, cfg.protocol);
	const limits = await modelLimits(cfg, transport);
	signal?.throwIfAborted();
	const budget = fitRequest(instructions, data, images, limits, cfg.maxOutput);
	cfg.onBudget?.(budget);
	const description = budget.text;
	const isChat = cfg.protocol === 'chat';
	const body = isChat
		? {
				model: cfg.model,
				messages: [
					{ role: 'system', content: instructions },
					{
						role: 'user',
						content: [
							{ type: 'text', text: description },
							...images.map((url) => ({ type: 'image_url', image_url: { url } })),
						],
					},
				],
			}
		: {
				model: cfg.model,
				store: false,
				instructions,
				input: [
					{
						role: 'user',
						content: [
							{ type: 'input_text', text: description },
							...images.map((image_url) => ({ type: 'input_image', image_url })),
						],
					},
				],
			};
	if (isChat && new URL(url).origin === 'https://openrouter.ai') body.stream = true;
	const param = isChat
		? ['openrouter.ai', 'api.openai.com'].includes(new URL(url).hostname)
			? 'max_completion_tokens'
			: 'max_tokens'
		: 'max_output_tokens';
	if (budget.output !== undefined) body[param] = budget.output;
	let answer;
	try {
		const send = () =>
			transport(url, {
				method: 'POST',
				credentials: 'omit',
				redirect: 'error',
				signal,
				headers: {
					'Content-Type': 'application/json',
					...(cfg.key ? { Authorization: 'Bearer ' + cfg.key } : {}),
				},
				body: JSON.stringify(body),
			});
		let resp = await send();
		if (resp.status === 400 && isChat && budget.output !== undefined) {
			const message = (await resp.json().catch(() => null))?.error?.message;
			if (
				typeof message === 'string' &&
				message.includes(param) &&
				/unsupported|not supported|unrecognized|unknown parameter/i.test(message)
			) {
				delete body[param];
				body[param === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens'] = budget.output;
				resp = await send();
			}
		}
		if (!resp.ok) throw serviceError(resp.status);
		cfg.onReceive?.();
		if (isChat && resp.headers.get('Content-Type')?.includes('text/event-stream'))
			answer = await readChatStream(resp);
		else {
			const result = await resp.json();
			if (result.error) throw serviceError(result.error.code);
			answer = isChat
				? result.choices?.[0]?.message?.content
				: result.output
						?.flatMap((x) => x.content ?? [])
						.filter((x) => x.type === 'output_text')
						.map((x) => x.text)
						.join('');
		}
	} catch (e) {
		signal?.throwIfAborted();
		if (e.name === 'TimeoutError' || /timed?\s*out/i.test(e.message))
			throw Error('等待模型响应时连接超时，请重新发送。');
		throw e;
	}
	try {
		return JSON.parse(answer.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, ''));
	} catch {
		throw Error('模型没有返回完整的 JSON 建议，请重试或更换模型。');
	}
}

function serviceError(code) {
	const hints = {
		401: '密钥无效或已撤销',
		402: '服务账户余额不足',
		403: '检查项目权限或服务区域',
		404: '检查模型 ID、协议和地址',
		408: '模型服务等待超时，请重新发送',
		429: '检查额度或稍后重试',
		504: '模型网关等待上游超时，请重新发送',
		524: '网关等待模型响应超时，请重新发送',
	};
	return Error(
		'模型服务' +
			(Number.isInteger(Number(code)) && Number(code) > 0 ? '（' + code + '）' : '') +
			'：' +
			(hints[code] || '服务请求失败'),
	);
}

async function readChatStream(response) {
	const reader = response.body.getReader(),
		decoder = new TextDecoder();
	let pending = '',
		lines = [],
		answer = '';
	function event() {
		if (!lines.length) return false;
		const value = lines.join('\n');
		lines = [];
		if (value === '[DONE]') return true;
		const chunk = JSON.parse(value),
			choice = chunk.choices?.[0];
		if (chunk.error || choice?.finish_reason === 'error') throw serviceError(chunk.error?.code);
		if (choice?.finish_reason === 'length') throw Error('模型回复达到输出长度限制，请缩小本次修改范围。');
		if (typeof choice?.delta?.content === 'string') answer += choice.delta.content;
		return false;
	}
	try {
		while (true) {
			const { value, done } = await reader.read();
			pending += done ? decoder.decode() + '\n\n' : decoder.decode(value, { stream: true });
			let end;
			while ((end = pending.indexOf('\n')) >= 0) {
				const line = pending.slice(0, end).replace(/\r$/, '');
				pending = pending.slice(end + 1);
				if (!line) {
					if (event()) return answer;
				} else if (line.startsWith('data:')) lines.push(line.slice(5).replace(/^ /, ''));
			}
			if (done) throw Error('模型响应流提前结束，请重新发送。');
		}
	} finally {
		await reader.cancel().catch(() => {});
		reader.releaseLock();
	}
}
