/* Opt-in local diagnostics. Delegates every call to the original implementation.
 * No query rewrites, thresholds, return values, prompts or runtime files are changed.
 * Load into the real local API using NODE_OPTIONS=--require=<absolute path>.
 */
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { AsyncLocalStorage } = require("node:async_hooks");
const { createHash } = require("node:crypto");
const root = path.resolve(__dirname, "..");
const allowedRoot = path.join(root, "docs/features/semantic-retrieval");
const configured = process.env.CTMS_RETRIEVAL_TRACE_DIR;
function install() {
	const destination = path.resolve(root, configured);
	if (destination !== allowedRoot && !destination.startsWith(`${allowedRoot}${path.sep}`)) {
		throw new Error("Trace destination must stay within docs/features/semantic-retrieval.");
	}
	fs.mkdirSync(destination, { recursive: true });
	const context = new AsyncLocalStorage();
	const patched = new WeakSet();
	const targetQuestions = new Set([
		"nếu gặp người bị nạn trên đường thì làm s",
		"Gặp người bị thương trên đường trek thì việc đầu tiên mình nên làm là gì",
	]);
	const hash = (value) => createHash("sha256").update(value).digest("hex");
	function clean(value, depth = 0) {
		if (depth > 14) return { omitted: "depth_limit" };
		if (value === undefined) return null;
		if (value === null || typeof value !== "object") return value;
		if (typeof value.getResponse === "function") {
			return {
				name: value.name,
				status: value.getStatus(),
				response: clean(value.getResponse(), depth + 1),
			};
		}
		if (value instanceof Error)
			return { name: value.name, code: value.code || value.cause?.code || null };
		if (Array.isArray(value)) {
			if (value.length >= 100 && value.every((v) => typeof v === "number")) {
				return {
					dimensions: value.length,
					norm: Math.hypot(...value),
					sha256: hash(JSON.stringify(value)),
				};
			}
			return value.slice(0, 600).map((v) => clean(v, depth + 1));
		}
		const result = {};
		for (const [key, entry] of Object.entries(value)) {
			if (
				/token|secret|password|authorization|cookie|emergencyContext|fileRef|createdBy|reviewedBy|publishedBy|preparationConfirmedBy|email|phone/i.test(
					key
				) &&
				!/tokenCount|tokenBudget|tokenizer|token_count|max_tokens|maxOutputTokens/i.test(key)
			)
				continue;
			result[key] = clean(entry, depth + 1);
		}
		return result;
	}
	function event(stage, data) {
		const trace = context.getStore();
		if (!trace) return;
		try {
			if (trace.events.length >= 450) {
				trace.truncated = true;
				return;
			}
			trace.events.push({
				stage,
				atMs: Math.round((performance.now() - trace.started) * 100) / 100,
				...clean(data),
			});
		} catch {
			trace.traceErrors = (trace.traceErrors || 0) + 1;
		}
	}
	function wrap(owner, name, describeArgs = (args) => args, describeResult = (value) => value) {
		const original = owner?.[name];
		if (typeof original !== "function" || patched.has(original)) return;
		function traced(...args) {
			if (!context.getStore()) return original.apply(this, args);
			const started = performance.now();
			let inputs;
			try {
				inputs = describeArgs(args);
			} catch {
				inputs = { unavailable: true };
			}
			const finish = (value, failure) => {
				let output;
				try {
					output = failure ? clean(failure) : describeResult(value);
				} catch {
					output = { unavailable: true };
				}
				event(name, {
					inputs,
					durationMs: Math.round((performance.now() - started) * 100) / 100,
					...(failure ? { error: output } : { output }),
				});
			};
			try {
				const value = original.apply(this, args);
				if (value && typeof value.then === "function")
					return value.then(
						(v) => {
							finish(v);
							return v;
						},
						(e) => {
							finish(null, e);
							throw e;
						}
					);
				finish(value);
				return value;
			} catch (e) {
				finish(null, e);
				throw e;
			}
		}
		patched.add(traced);
		owner[name] = traced;
	}
	// Explain candidate gates using the exact current stopword data and exported corroborators.
	// These annotations are diagnostics; original selectRagChunks remains the decision maker.
	const selectorSource = fs.readFileSync(
		path.join(root, "services/api/src/modules/rag/rag-context.ts"),
		"utf8"
	);
	const stopMatch = selectorSource.match(/const STOP_WORDS = new Set\(\s*"([^"\n]+)"\.split/u);
	const stopwords = stopMatch ? new Set(stopMatch[1].split(" ")) : null;
	const words = (text) =>
		new Set(
			(
				text
					.normalize("NFKC")
					.toLowerCase()
					.match(/[\p{L}\p{M}\p{N}]+/gu) || []
			).filter((w) => w.length > 1 && !stopwords?.has(w))
		);
	const load = Module._load;
	const fetch = global.fetch;
	global.fetch = async function tracedFetch(...args) {
		const [url] = args;
		if (!context.getStore()) return fetch.apply(this, args);
		let endpoint;
		try {
			endpoint = new URL(typeof url === "string" ? url : url.url || url.href).pathname;
		} catch {
			endpoint = "unavailable";
		}
		const started = performance.now();
		try {
			const response = await fetch.apply(this, args);
			event("httpTransport", {
				endpoint,
				status: response.status,
				durationMs: Math.round(performance.now() - started),
			});
			return response;
		} catch (e) {
			event("httpTransport", {
				endpoint,
				error: clean(e),
				durationMs: Math.round(performance.now() - started),
			});
			throw e;
		}
	};
	Module._load = function loadWithDiagnostics(...args) {
		const [request, parent, isMain] = args;
		const exports = load.apply(this, args);
		if (request === "@nestjs/common" && exports.Logger) {
			for (const method of ["log", "warn", "debug"]) wrap(exports.Logger.prototype, method);
		}
		let resolved;
		try {
			resolved = Module._resolveFilename(request, parent, isMain).replaceAll("\\", "/");
		} catch {
			return exports;
		}
		if (!resolved.includes("/services/api/") || !resolved.includes("/modules/")) return exports;
		const file = path.basename(resolved).replace(/\.(?:js|ts)$/u, "");
		if (file === "ai-answers.service" && exports.AiAnswersService) {
			const proto = exports.AiAnswersService.prototype;
			const original = proto.ask;
			if (!patched.has(original)) {
				const askWithTrace = async function (...args) {
					const [actor, input, signal, chat] = args;
					if (
						!targetQuestions.has(input?.question?.trim()) &&
						process.env.CTMS_RETRIEVAL_TRACE_ALL !== "true"
					)
						return original.apply(this, args);
					const database = this.config?.get("DATABASE_URL");
					try {
						if (
							this.config?.get("NODE_ENV") === "production" ||
							!["localhost", "127.0.0.1", "[::1]"].includes(new URL(database).hostname)
						)
							return original.apply(this, args);
					} catch {
						return original.apply(this, args);
					}
					const trace = {
						schemaVersion: 1,
						requestId: input.requestId,
						startedAt: new Date().toISOString(),
						started: performance.now(),
						question: input.question,
						locale: input.locale,
						conversationId: chat?.conversationId || null,
						selectorSourceSha256: hash(selectorSource),
						runtimeModule: resolved,
						runtimeModuleSha256: hash(fs.readFileSync(resolved)),
						configuredFlags: {
							context: this.config?.get("AI_CHAT_CONTEXT_ENABLED"),
							general: this.config?.get("AI_CHAT_GENERAL_ENABLED"),
						},
						events: [],
					};
					return context.run(trace, async () => {
						try {
							const answer = await original.call(this, actor, input, signal, chat);
							trace.finalResponse = clean(answer);
							return answer;
						} catch (e) {
							trace.failure = clean(e);
							throw e;
						} finally {
							trace.durationMs = Math.round(performance.now() - trace.started);
							trace.started = undefined;
							try {
								const filename = `${trace.startedAt.replace(/[:.]/g, "-")}-${String(input.requestId).replace(/[^a-zA-Z0-9-]/g, "")}.json`;
								const serialized = JSON.stringify(trace, null, 2);
								if (Buffer.byteLength(serialized) <= 8 * 1024 * 1024)
									fs.writeFileSync(path.join(destination, filename), `${serialized}\n`);
								else
									fs.writeFileSync(
										path.join(destination, filename),
										JSON.stringify({
											requestId: trace.requestId,
											truncated: true,
											error: "TRACE_SIZE_LIMIT",
											durationMs: trace.durationMs,
										})
									);
							} catch {
								process.stderr.write("CTMS local retrieval trace could not be saved.\n");
							}
						}
					});
				};
				patched.add(askWithTrace);
				proto.ask = askWithTrace;
			}
			wrap(proto, "fallback");
			wrap(proto, "replay", (args) => ({ requestHash: args[1], locale: args[4] }));
		}
		if (file === "rag-retrieval.service") {
			for (const method of ["retrieve", "conversationRoute", "conversationIntent"])
				wrap(exports.RagRetrievalService?.prototype, method, (args) =>
					method === "retrieve"
						? { query: args[1], hasDeadline: args[2] !== undefined, reusePublicInputs: args[3] }
						: args
				);
		}
		if (file === "rag-embedding.provider") {
			for (const method of ["request", "embed", "conversationRoute", "countPrefixes"])
				wrap(exports.RagEmbeddingProvider?.prototype, method);
		}
		if (file === "rag-semantic-selection.provider") {
			wrap(exports.RagSemanticSelectionProvider?.prototype, "select");
		}
		if (file === "rag.repository") {
			const proto = exports.RagRepository?.prototype;
			for (const method of ["hasEligibleCorpus", "search", "revalidate", "hasEligibleDocument"])
				wrap(proto, method);
			wrap(proto, "withCurrentEvidence", (args) => ({
				evidence: args[0],
				timeoutMs: args[1],
				cited: args[3],
			}));
			wrap(proto, "checkEvidence", (args) => ({ evidence: args[1], sourceLocales: args[2] }));
			wrap(
				proto,
				"publications",
				(args) => ({ sourceLocales: args[1], limit: args[2], documentIds: args[3] }),
				(versions) =>
					versions.map((v) => ({
						documentId: v.documentId,
						versionId: v.id,
						versionNumber: v.versionNumber,
						checksum: v.checksum,
						metadata: v.metadata,
						chunkSetId: v.chunkSetId,
						configHash: v.configHash,
						configuration: v.configuration,
						chunkCount: v.chunkCount,
					}))
			);
			wrap(
				proto,
				"boundedCorpus",
				(args) => ({ settings: args[1] }),
				(value) => ({
					candidateCount: value.candidateCount,
					chunkSets: value.publications?.map((v) => ({
						documentId: v.documentId,
						versionId: v.id,
						chunkSetId: v.chunkSetId,
						checksum: v.checksum,
						chunkCount: v.chunkCount,
					})),
				})
			);
			wrap(exports, "isEligibleRagPublication", (args) => ({ versionId: args[0]?.id }));
		}
		if (file === "rag-context") {
			const original = exports.selectRagChunks;
			if (original && !patched.has(original)) {
				const selectedWithTrace = function (...args) {
					const [query, candidates, settings] = args;
					const selected = original.apply(this, args);
					if (context.getStore()) {
						try {
							const cross = load.call(
								Module,
								path.join(
									path.dirname(resolved),
									path.extname(resolved) === ".ts" ? "rag-cross-lingual.ts" : "rag-cross-lingual.js"
								),
								parent
							);
							const language = cross.baseLanguage(query.locale);
							const firstAid = cross.firstAidCorroboration(query.question, language);
							const corroborates = cross.crossLingualCorroboration(query.question, language);
							const queryTerms = [...words(query.question)];
							const decisions = candidates.map((chunk) => {
								const sourceLanguage = cross.baseLanguage(chunk.source.locale);
								const overlap = queryTerms.filter((term) =>
									words(`${chunk.headings.join(" ")} ${chunk.content}`).has(term)
								);
								const reasons = [];
								if (!settings.sourceLocales.includes(chunk.source.locale))
									reasons.push("SOURCE_LOCALE_DISABLED");
								if (
									chunk.score <
									(sourceLanguage === language ? settings.minScore : settings.crossLingualMinScore)
								)
									reasons.push("BELOW_LANGUAGE_THRESHOLD");
								if (
									(sourceLanguage !== language || firstAid) &&
									!corroborates(chunk.content, sourceLanguage)
								)
									reasons.push("TOPIC_CORROBORATION_REJECTED");
								if (
									sourceLanguage === language &&
									!firstAid &&
									overlap.length < Math.min(2, queryTerms.length)
								)
									reasons.push("LEXICAL_OVERLAP_REJECTED");
								const actualSelected = selected.some(
									(c) =>
										c.chunkId === chunk.chunkId &&
										c.source.documentVersionId === chunk.source.documentVersionId
								);
								return {
									chunkId: chunk.chunkId,
									documentId: chunk.source.documentId,
									documentVersionId: chunk.source.documentVersionId,
									score: chunk.score,
									sourceLanguage,
									lexicalOverlap: overlap,
									firstAidRecognizerActive: !!firstAid,
									corroborates: corroborates(chunk.content, sourceLanguage),
									selected: actualSelected,
									preDedupGateReasons: reasons,
									selectionNote:
										!actualSelected && !reasons.length
											? "DEDUP_SOURCE_CAP_OR_TOP_K_SEE_ACTUAL_ORDER"
											: null,
								};
							});
							event("selectorCandidateAudit", {
								diagnosticOnly: true,
								stopwordsParsed: !!stopwords,
								queryTerms,
								settings,
								decisions,
							});
						} catch {
							event("selectorCandidateAudit", { unavailable: true });
						}
					}
					event("selectRagChunks", { inputs: { query, candidates, settings }, output: selected });
					return selected;
				};
				patched.add(selectedWithTrace);
				exports.selectRagChunks = selectedWithTrace;
			}
			for (const method of ["completeContextPrefix", "contextBlocks"]) wrap(exports, method);
		}
		if (file === "conversation-routing")
			for (const method of [
				"guardedRoute",
				"hasGroundedFollowUp",
				"recentConversationQuestions",
				"isShortGeneralReply",
				"isStandaloneAttention",
				"generalConversationMessages",
			])
				wrap(exports, method);
		if (file === "emergency-safety-engine")
			for (const method of [
				"assessEmergency",
				"emergencySafetyEnabled",
				"blocksEmergencyConflictingOutput",
			])
				wrap(exports, method);
		if (file === "emergency-baseline") wrap(exports, "baselineDisposition");
		if (file === "ai-answers.policy")
			for (const method of ["generationInput", "parseGeneration", "groundedAnswer"])
				wrap(exports, method);
		if (file === "ai-generation.provider") {
			for (const method of ["generate", "generateGeneral", "request"])
				wrap(exports.AiGenerationProvider?.prototype, method, (args) => ({
					payload:
						typeof args[0] === "string"
							? (() => {
									try {
										return JSON.parse(args[0]);
									} catch {
										return args[0];
									}
								})()
							: args[0],
					remainingMs: method === "generateGeneral" ? args[4] : args[2],
				}));
		}
		if (file === "ai-answers.repository") {
			for (const method of ["findByRequest", "findChatTurn", "chatHistory"])
				wrap(
					exports.AiAnswersRepository?.prototype,
					method,
					(args) => ({ lookupId: args[1] }),
					(value) => value && clean(value)
				);
		}
		return exports;
	};
}
if (configured && process.env.NODE_ENV !== "production") install();
