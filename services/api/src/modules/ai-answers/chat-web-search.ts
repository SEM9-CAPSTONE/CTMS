import type { ConfigService } from "@nestjs/config";
import { aiUnavailable } from "./ai-answers.policy";
import type { chatWebSearchWindow } from "./conversation-routing";

export type ChatWebSource = { url: string; title: string; publishedDate: string };

export async function searchChatWeb(
	config: ConfigService | undefined,
	question: string,
	window: NonNullable<ReturnType<typeof chatWebSearchWindow>>,
	signal: AbortSignal
): Promise<ChatWebSource[]> {
	const token = config?.get<string>("AI_SURVIVAL_SERVICE_TOKEN")?.trim();
	if (!token) throw aiUnavailable("AI_WEB_SEARCH_UNAVAILABLE");
	const base = config?.get<string>("AI_SERVICE_URL") ?? "http://localhost:8000";
	const timeout = AbortSignal.timeout(9500);
	try {
		const response = await fetch(`${base.replace(/\/$/, "")}/internal/chat-web-search`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-CTMS-Survival-Token": token },
			body: JSON.stringify({ question, window }),
			signal: AbortSignal.any([signal, timeout]),
			redirect: "error",
		});
		if (!response.ok) {
			await response.body?.cancel();
			throw aiUnavailable();
		}
		const data = (await response.json()) as { sources?: ChatWebSource[] };
		if (!Array.isArray(data.sources) || data.sources.length > 5) throw aiUnavailable();
		return data.sources.filter((source) => {
			if (
				typeof source?.url !== "string" ||
				source.url.length > 1000 ||
				typeof source.title !== "string" ||
				!source.title.trim() ||
				source.title.length > 200 ||
				typeof source.publishedDate !== "string" ||
				!/^\d{4}-\d{2}-\d{2}$/u.test(source.publishedDate)
			)
				return false;
			try {
				const url = new URL(source.url);
				return url.protocol === "https:" && !url.username && !url.password && !url.port;
			} catch {
				return false;
			}
		});
	} catch {
		if (signal.aborted) throw signal.reason;
		throw aiUnavailable(timeout.aborted ? "AI_TIMEOUT" : "AI_WEB_SEARCH_UNAVAILABLE");
	}
}
