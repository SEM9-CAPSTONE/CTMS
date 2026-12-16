import { NCHMF } from "./nchmf-safety.policy";

// Both destinations are operator configuration, never taken from route input.
export function providerUrl(value: string): URL {
	const url = new URL(value);
	if (url.protocol !== "https:" || url.username || url.password) {
		throw new Error("Provider URL must use HTTPS without embedded credentials");
	}
	return url;
}

export async function readProviderJson(url: URL, init: RequestInit): Promise<unknown> {
	const response = await fetch(url, { ...init, redirect: "error", cache: "no-store" });
	if (!response.ok || !response.body)
		throw Object.assign(new Error("Safety provider request failed"), { status: response.status });
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > NCHMF.maxResponseBytes) throw new Error("NCHMF response exceeds limit");
			chunks.push(value);
		}
	} finally {
		await reader.cancel();
	}
	const body = Buffer.concat(chunks)
		.toString("utf8")
		.replace(/^\uFEFF/, "");
	try {
		return JSON.parse(body) as unknown;
	} catch {
		const kind = !body.trim()
			? "EMPTY_BODY"
			: !/^\s*</.test(body)
				? "MALFORMED_JSON"
				: /parse error|static error/i.test(body)
					? "QUERY_ERROR"
					: /<html\b|<!doctype html/i.test(body)
						? "HTML"
						: /^\s*<\?xml/i.test(body)
							? "XML"
							: "MARKUP";
		throw Object.assign(new SyntaxError("Invalid provider JSON"), {
			status: response.status,
			kind,
		});
	}
}

export function objectRecord(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new Error("Invalid NCHMF record");
	}
	return value as Record<string, unknown>;
}
