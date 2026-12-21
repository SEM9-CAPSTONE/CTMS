import { NCHMF } from "./nchmf-safety.policy";

// Both destinations are operator configuration, never taken from route input.
export function providerUrl(value: string): URL {
	const url = new URL(value);
	if (url.protocol !== "https:" || url.username || url.password) {
		throw new Error("Provider URL must use HTTPS without embedded credentials");
	}
	return url;
}

// Only capture bounded OGC exception attributes; never log an upstream error body.
async function readWfsException(response: Response): Promise<string | undefined> {
	const reader = response.body?.getReader();
	if (!reader) return;
	const chunks: Uint8Array[] = [];
	let remaining = 4096;
	try {
		while (remaining > 0) {
			const { done, value } = await reader.read();
			if (done) break;
			const chunk = value.subarray(0, remaining);
			chunks.push(chunk);
			remaining -= chunk.byteLength;
		}
		const body = Buffer.concat(chunks).toString("utf8");
		const tag = body.match(/<(?:[\w.-]+:)?(?:Exception|ServiceException)\b[^>]*>/i)?.[0];
		if (!tag) return;
		const code = tag.match(
			/\b(?:exceptionCode|code)\s*=\s*["']([A-Za-z][A-Za-z0-9_.-]{0,63})["']/i
		)?.[1];
		const locator = tag.match(/\blocator\s*=\s*["']([A-Za-z][A-Za-z0-9_.:-]{0,63})["']/i)?.[1];
		// Classify the confirmed upstream outage without exposing the database user or error text.
		const dbAuth = /password authentication failed for user/i.test(body) ? ":UPSTREAM_DB_AUTH" : "";
		return code ? `${code}${locator ? `:${locator}` : ""}${dbAuth}` : undefined;
	} catch {
		return undefined;
	} finally {
		await reader.cancel().catch(() => undefined);
	}
}

export async function readProviderJson(url: URL, init: RequestInit, wfs = false): Promise<unknown> {
	const response = await fetch(url, { ...init, redirect: "error", cache: "no-store" });
	if (!response.ok || !response.body)
		throw Object.assign(new Error("Safety provider request failed"), {
			status: response.status,
			retryAfter: response.headers.get("retry-after"),
			...(wfs && response.status === 400 ? { wfsException: await readWfsException(response) } : {}),
		});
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
