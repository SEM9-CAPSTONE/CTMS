import { createHash } from "node:crypto";
import { Injectable, ServiceUnavailableException } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { DataSource, type EntityManager } from "typeorm";
import { stripPdfFigureArtifacts } from "../ai-answers/grounded-answer-format";
import {
	ChunkSetStatus,
	INTEGRITY_PIPELINES,
	MAX_TOKENS,
	chunkConfiguration,
} from "../knowledge-chunks/knowledge-chunks.types";
import { publishedSourceIssue } from "../survival-documents/source-policy";
import {
	DocumentStatus,
	type SourceVersion,
	VERSION_SELECT,
} from "../survival-documents/survival-documents.types";
// biome-ignore lint/style/useImportType: Nest injection
import { RagConfig, type RagSettings } from "./rag.config";
import {
	MAX_BLOCK_BYTES,
	type OfflineChunkTranslationCandidate,
	type OfflineChunkTranslationRecord,
	type OfflineKnowledgePack,
	type OfflineKnowledgePackEntry,
	RAG_LOCALE_PATTERN,
	type RagChunk,
	type RagEvidenceRef,
	type RagSource,
} from "./rag.types";

const MAX_PAGE_COUNT = 1000;
const MAX_RANKED_ROWS = 128;
const EMBEDDING = chunkConfiguration();
const COMPATIBLE_PIPELINES = new Set([
	"ctms-hybrid-v1",
	"ctms-hybrid-ocr-v2",
	"ctms-hybrid-ocr-v3",
	"ctms-hybrid-ocr-v4",
	...INTEGRITY_PIPELINES,
]);
const activeChunkIdentity = `s.document_id=v."documentId" AND s.document_version_id=v.id
	AND s.source_version=v."versionNumber" AND s.checksum=v.checksum AND s.locale=v.metadata->>'locale'
	AND s.input_revision=v."knowledgeRevision" AND s.source_title=v.metadata->>'sourceTitle'`;
const readyQuality = `s.quality_report->>'status'='PASSED' AND s.quality_report->'issues'='[]'::jsonb
	AND (s.configuration->>'pipeline_version' NOT IN (${INTEGRITY_PIPELINES.map((version) => `'${version}'`).join(",")})
		OR s.quality_report->'integrity'->>'complete'='true')`;
const completeSets = `WITH expected AS (
	SELECT * FROM unnest($1::uuid[], $2::int[]) AS s(id, chunk_count)
), complete_sets AS MATERIALIZED (
	SELECT s.id FROM expected s JOIN knowledge_chunks c ON c.chunk_set_id=s.id
	GROUP BY s.id,s.chunk_count
	HAVING count(*)=s.chunk_count AND min(c.chunk_index)=0 AND max(c.chunk_index)=s.chunk_count-1
)`;

export function evidenceRef(chunk: RagChunk): RagEvidenceRef {
	const { chunkId, chunkIndex, source, locations, content, headings } = chunk;
	return {
		chunkId,
		chunkIndex,
		source,
		locations,
		fingerprint: createHash("sha256").update(JSON.stringify({ content, headings })).digest("hex"),
	};
}

function sameEvidence(left: RagEvidenceRef, right: RagEvidenceRef): boolean {
	// JSONB can reorder keys in the persisted reference.
	return (
		left.chunkId === right.chunkId &&
		left.chunkIndex === right.chunkIndex &&
		left.fingerprint === right.fingerprint &&
		left.locations.length === right.locations.length &&
		left.locations.every(
			({ page, itemRef }, index) =>
				page === right.locations[index].page && itemRef === right.locations[index].itemRef
		) &&
		Object.keys(left.source).length === Object.keys(right.source).length &&
		(Object.keys(left.source) as Array<keyof RagSource>).every(
			(key) => left.source[key] === right.source[key]
		)
	);
}

interface Publication extends SourceVersion {
	currentVersionId: string;
	configuration: ReturnType<typeof chunkConfiguration>;
	chunkSetId: string;
	configHash: string;
	chunkCount: number;
	pageCount: number;
}

function validPublicationSize({
	pageCount,
	chunkCount,
}: Pick<Publication, "pageCount" | "chunkCount">) {
	return (
		Number.isInteger(pageCount) &&
		pageCount >= 1 &&
		pageCount <= MAX_PAGE_COUNT &&
		Number.isInteger(chunkCount) &&
		chunkCount >= 1
	);
}

function usableEmbedding(column: string, dimensions: string) {
	return `array_ndims(${column})=1 AND cardinality(${column})=${dimensions}
		AND NOT EXISTS (SELECT 1 FROM unnest(${column}) AS v(value) WHERE value IS NULL OR NOT (abs(value)<=1.001))
		AND EXISTS (SELECT 1 FROM unnest(${column}) AS v(value) WHERE value<>0)`;
}

export function isEligibleRagPublication(version: Publication): boolean {
	return (
		!publishedSourceIssue(version, version.currentVersionId, "AI") && compatibleEmbedding(version)
	);
}

function compatibleEmbedding(version: Pick<Publication, "configuration" | "configHash">): boolean {
	const configuration = version.configuration;
	if (
		!configuration ||
		!COMPATIBLE_PIPELINES.has(configuration.pipeline_version) ||
		configuration.embedding_model !== EMBEDDING.embedding_model ||
		configuration.embedding_revision !== EMBEDDING.embedding_revision ||
		configuration.embedding_dimensions !== EMBEDDING.embedding_dimensions ||
		configuration.max_tokens !== EMBEDDING.max_tokens
	)
		return false;
	const expected = {
		...(configuration.verification_revision !== undefined
			? { verification_revision: configuration.verification_revision }
			: {}),
		pipeline_version: configuration.pipeline_version,
		embedding_model: configuration.embedding_model,
		embedding_revision: configuration.embedding_revision,
		embedding_dimensions: configuration.embedding_dimensions,
		max_tokens: configuration.max_tokens,
	};
	return (
		Object.keys(configuration).length === Object.keys(expected).length &&
		createHash("sha256").update(JSON.stringify(expected)).digest("hex") === version.configHash
	);
}

interface CandidateRow {
	id: string;
	chunk_set_id: string;
	chunk_index: number;
	content: string;
	metadata: Record<string, unknown>;
	score: number;
}

function asChunk(row: CandidateRow, publication: Publication, source: RagSource): RagChunk | null {
	const { headings, locations, source_title, token_count } = row.metadata ?? {};
	if (
		!Number.isFinite(row.score) ||
		!row.content.trim() ||
		source_title !== source.sourceTitle ||
		typeof token_count !== "number" ||
		!Number.isInteger(token_count) ||
		token_count < 1 ||
		token_count > MAX_TOKENS ||
		!Array.isArray(headings) ||
		!headings.every((heading) => typeof heading === "string") ||
		!Array.isArray(locations) ||
		!locations.length
	) {
		return null;
	}
	const references = new Map<string, { page: number; itemRef: string }>();
	for (const location of locations) {
		if (
			!location ||
			!Number.isInteger(location.page) ||
			location.page < 1 ||
			location.page > publication.pageCount ||
			typeof location.item_ref !== "string" ||
			!location.item_ref.trim()
		) {
			return null;
		}
		references.set(`${location.page}:${location.item_ref}`, {
			page: location.page,
			itemRef: location.item_ref,
		});
	}
	return {
		chunkId: row.id,
		chunkIndex: row.chunk_index,
		source,
		locations: [...references.values()],
		headings,
		content: row.content,
		publisherUrl: publication.metadata.sourceUrl,
		score: row.score,
	};
}

function toSource(version: Publication): RagSource {
	return {
		documentId: version.documentId,
		documentVersionId: version.id,
		sourceVersion: version.versionNumber,
		checksum: version.checksum,
		chunkSetId: version.chunkSetId,
		locale: version.metadata.locale,
		sourceTitle: version.metadata.sourceTitle,
		classification: version.metadata.classification,
		...(version.metadata.publisher ? { publisher: version.metadata.publisher } : {}),
		...(version.metadata.attribution ? { attribution: version.metadata.attribution } : {}),
		...(version.metadata.licenseUrl ? { licenseUrl: version.metadata.licenseUrl } : {}),
		embeddingModel: EMBEDDING.embedding_model,
		embeddingRevision: EMBEDDING.embedding_revision,
		embeddingDimensions: EMBEDDING.embedding_dimensions,
		pipelineVersion: version.configuration.pipeline_version,
		configHash: version.configHash,
	};
}

@Injectable()
export class RagRepository {
	constructor(
		private readonly db: DataSource,
		private readonly config: RagConfig
	) {}

	/** Admin document detail uses the same publication identity, quality and model checks as retrieval. */
	async diagnoseDocument(
		manager: EntityManager,
		documentId: string,
		version: SourceVersion | undefined,
		currentId: string | null
	) {
		const sourceIssue = publishedSourceIssue(version, currentId, "AI");
		const offlineTextIssue = publishedSourceIssue(version, currentId, "OFFLINE_TEXT");
		if (sourceIssue === "NO_PUBLICATION")
			return {
				sourceIssue,
				offlineTextIssue,
				chunkIssue: null,
				readyChunks: 0,
				retrievableChunks: 0,
			};
		try {
			const settings = this.config.settings();
			const [set]: Array<
				Pick<Publication, "configuration" | "configHash" | "chunkCount" | "pageCount"> & {
					identityMatches: boolean;
					qualityPassed: boolean;
					status: ChunkSetStatus;
				}
			> = await manager.query(
				`SELECT s.configuration,s.config_hash AS "configHash",s.chunk_count AS "chunkCount",
					s.status,s.quality_report->'page_count' AS "pageCount",
					(${activeChunkIdentity}) AS "identityMatches",(${readyQuality}) AS "qualityPassed"
				FROM knowledge_chunk_publications p JOIN knowledge_chunk_sets s ON s.id=p.chunk_set_id
				JOIN (${VERSION_SELECT}) v ON v.id=$2 WHERE p.document_id=$1`,
				[documentId, currentId]
			);
			const readyChunks = set?.status === ChunkSetStatus.READY ? set.chunkCount : 0;
			let chunkIssue: string | null = null;
			let usable = 0;
			if (!set || set.status !== ChunkSetStatus.READY || !set.identityMatches)
				chunkIssue = "NO_ACTIVE_READY_SET";
			else if (!set.qualityPassed || !validPublicationSize(set)) chunkIssue = "INVALID_CHUNK_SET";
			else if (!settings.sourceLocales.includes(version?.metadata.locale ?? ""))
				chunkIssue = "SOURCE_LOCALE_DISABLED";
			else if (!compatibleEmbedding(set)) chunkIssue = "INCOMPATIBLE_EMBEDDINGS";
			else {
				const [counts]: Array<{ complete: boolean; usable: number }> = await manager.query(
					`SELECT count(*)=$2::int AND min(c.chunk_index)=0 AND max(c.chunk_index)=$2::int-1 AS complete,
						count(*) FILTER (WHERE ${usableEmbedding("COALESCE(e.embedding,c.embedding)", "$3")})::int AS usable
					FROM knowledge_chunks c LEFT JOIN knowledge_embeddings e ON e.id=c.embedding_id
					WHERE c.chunk_set_id=(SELECT chunk_set_id FROM knowledge_chunk_publications WHERE document_id=$1)`,
					[documentId, set.chunkCount, EMBEDDING.embedding_dimensions]
				);
				if (!counts.complete) chunkIssue = "INVALID_CHUNK_SET";
				else {
					usable = counts.usable;
					if (usable !== set.chunkCount) chunkIssue = "INCOMPATIBLE_EMBEDDINGS";
				}
			}
			return {
				sourceIssue,
				offlineTextIssue,
				chunkIssue,
				readyChunks,
				retrievableChunks: sourceIssue ? 0 : usable,
			};
		} catch (error) {
			if (!(error instanceof ServiceUnavailableException)) throw error;
			return {
				sourceIssue,
				offlineTextIssue,
				chunkIssue: "INVALID_RETRIEVAL_CONFIGURATION",
				readyChunks: 0,
				retrievableChunks: 0,
			};
		}
	}

	async hasEligibleCorpus(settings: RagSettings): Promise<boolean> {
		return this.read(settings.databaseTimeoutMs, async (manager) => {
			const { publications } = await this.boundedCorpus(manager, settings);
			if (!publications.length) return false;
			const [result]: Array<{ usable: boolean }> = await manager.query(
				`${completeSets}
				SELECT EXISTS (
					SELECT 1 FROM complete_sets s JOIN knowledge_chunks c ON c.chunk_set_id=s.id
					LEFT JOIN knowledge_embeddings e ON e.id=c.embedding_id
					WHERE ${usableEmbedding("COALESCE(e.embedding,c.embedding)", "$3")}
						AND octet_length(c.content)<=$4 AND octet_length(c.metadata::text)<=$4
				) AS usable`,
				[
					publications.map((set) => set.chunkSetId),
					publications.map((set) => set.chunkCount),
					EMBEDDING.embedding_dimensions,
					MAX_BLOCK_BYTES,
				]
			);
			return result.usable;
		});
	}

	/** Exact current source availability, independently of a newer derived rebuild. */
	async hasEligibleDocument(documentId: string, versionId: string): Promise<boolean> {
		return this.read(2000, async (manager) => {
			const [publication] = await this.publications(manager, this.config.sourceLocales(), 1, [
				documentId,
			]);
			if (!publication || publication.id !== versionId) return false;
			const [result]: Array<{ complete: boolean }> = await manager.query(
				`SELECT count(*)=$2::int AND min(c.chunk_index)=0 AND max(c.chunk_index)=$2::int-1
					AND bool_or(${usableEmbedding("COALESCE(e.embedding,c.embedding)", "$3")}) AS complete
				FROM knowledge_chunks c LEFT JOIN knowledge_embeddings e ON e.id=c.embedding_id
				WHERE c.chunk_set_id=$1`,
				[publication.chunkSetId, publication.chunkCount, EMBEDDING.embedding_dimensions]
			);
			return result?.complete === true;
		});
	}

	/** Read a single corpus snapshot. Embeddings stay in PostgreSQL. */
	async search(embedding: number[], settings: RagSettings) {
		return this.read(settings.databaseTimeoutMs, async (manager) => {
			const { publications, candidateCount } = await this.boundedCorpus(manager, settings);
			if (!candidateCount) return { candidates: [], candidateCount };
			const bySet = new Map(publications.map((set) => [set.chunkSetId, set]));
			const sources = new Map(publications.map((set) => [set.chunkSetId, toSource(set)]));
			const rows: CandidateRow[] = await manager.query(
				`${completeSets}, eligible_chunks AS MATERIALIZED (
					SELECT c.id,c.chunk_set_id,c.chunk_index,c.content,c.metadata,v.embedding
					FROM complete_sets s JOIN knowledge_chunks c ON c.chunk_set_id=s.id
					LEFT JOIN knowledge_embeddings e ON e.id=c.embedding_id
					CROSS JOIN LATERAL (SELECT COALESCE(e.embedding,c.embedding) AS embedding) v
					WHERE array_ndims(v.embedding)=1 AND cardinality(v.embedding)=$4
						AND octet_length(c.content)<=$5 AND octet_length(c.metadata::text)<=$5
				)
				SELECT c.id,c.chunk_set_id,c.chunk_index,c.content,c.metadata,
					least(1::float8,similarity.score) AS score
				FROM eligible_chunks c
				CROSS JOIN LATERAL (
					SELECT sum(e.value * ($3::float8[])[e.ord::int]) FILTER (WHERE abs(e.value)<=1.001)
						/ nullif($8::float8 * sqrt(sum(e.value * e.value) FILTER (WHERE abs(e.value)<=1.001)),0) AS score
					FROM unnest(c.embedding) WITH ORDINALITY AS e(value,ord)
					HAVING count(*)=$4 AND count(*) FILTER (WHERE abs(e.value)<=1.001)=$4
				) similarity
				WHERE similarity.score >= $6
				ORDER BY score DESC,c.chunk_set_id,c.chunk_index,c.id
				LIMIT $7`,
				[
					publications.map((set) => set.chunkSetId),
					publications.map((set) => set.chunkCount),
					embedding,
					EMBEDDING.embedding_dimensions,
					MAX_BLOCK_BYTES,
					Math.min(settings.minScore, settings.crossLingualMinScore),
					Math.min(settings.maxCandidates, MAX_RANKED_ROWS),
					Math.hypot(...embedding),
				]
			);
			const candidates = rows.flatMap((row) => {
				const set = bySet.get(row.chunk_set_id);
				const source = sources.get(row.chunk_set_id);
				const chunk = set && source && asChunk(row, set, source);
				return chunk ? [chunk] : [];
			});
			return { candidates, candidateCount };
		});
	}

	/** Export published, verified survival chunks for on-device offline retrieval (Option 1). */
	async exportOfflineKnowledgePack(targetLocale = "vi"): Promise<OfflineKnowledgePack> {
		const resolvedLocale = RAG_LOCALE_PATTERN.test(targetLocale) ? targetLocale : "vi";
		const sourceLocales = this.config.sourceLocales();
		return this.read(5000, async (manager) => {
			const publications = await this.publications(manager, sourceLocales, 5001);
			const offlineEligible = publications.filter(
				(version) => !publishedSourceIssue(version, version.currentVersionId, "OFFLINE_TEXT")
			);
			const generatedAt = new Date().toISOString();
			if (!offlineEligible.length) {
				const emptyHash = createHash("sha256").update("[]").digest("hex");
				return {
					schemaVersion: 1,
					packVersion: emptyHash,
					generatedAt,
					documentCount: 0,
					chunkCount: 0,
					entries: [],
				};
			}

			const bySet = new Map(offlineEligible.map((set) => [set.chunkSetId, set]));
			const sources = new Map(offlineEligible.map((set) => [set.chunkSetId, toSource(set)]));
			const rows: Array<
				Omit<CandidateRow, "score"> & {
					translated_content: string | null;
					translated_headings: string[] | null;
				}
			> = await manager.query(
				`${completeSets}
				SELECT c.id,c.chunk_set_id,c.chunk_index,c.content,c.metadata,
					t.translated_content,t.translated_headings
				FROM complete_sets s
				JOIN knowledge_chunks c ON c.chunk_set_id=s.id
				LEFT JOIN knowledge_chunk_translations t
					ON t.chunk_id=c.id AND t.target_locale=$4
				WHERE octet_length(c.content)<=$3 AND octet_length(c.metadata::text)<=$3
				ORDER BY c.chunk_set_id, c.chunk_index, c.id`,
				[
					offlineEligible.map((set) => set.chunkSetId),
					offlineEligible.map((set) => set.chunkCount),
					MAX_BLOCK_BYTES,
					resolvedLocale,
				]
			);

			const entries: OfflineKnowledgePackEntry[] = [];
			const documentIds = new Set<string>();
			for (const row of rows) {
				const set = bySet.get(row.chunk_set_id);
				const source = sources.get(row.chunk_set_id);
				if (!set || !source) continue;
				const chunk = asChunk({ ...row, score: 1 }, set, source);
				if (!chunk) continue;
				const translatedContent =
					source.locale !== resolvedLocale &&
					typeof row.translated_content === "string" &&
					row.translated_content.trim().length > 0
						? row.translated_content.trim()
						: null;
				const translatedHeadings =
					translatedContent && Array.isArray(row.translated_headings)
						? row.translated_headings
								.filter((heading): heading is string => typeof heading === "string")
								.map((heading) => heading.trim())
								.filter((heading) => heading.length > 0)
						: [];
				documentIds.add(source.documentId);
				const rawHeadings = translatedHeadings.length > 0 ? translatedHeadings : chunk.headings;
				const rawContent = translatedContent ?? chunk.content;
				const cleanedHeadings = rawHeadings
					.map((heading) => stripPdfFigureArtifacts(heading))
					.filter((heading) => heading.length > 0);
				const cleanedContent = stripPdfFigureArtifacts(rawContent) || rawContent;
				entries.push({
					chunkId: chunk.chunkId,
					chunkSetId: source.chunkSetId,
					chunkIndex: chunk.chunkIndex,
					documentId: source.documentId,
					documentVersionId: source.documentVersionId,
					sourceVersion: source.sourceVersion,
					title: source.sourceTitle,
					classification: source.classification,
					locale: translatedContent ? resolvedLocale : source.locale,
					...(translatedContent ? { originalLocale: source.locale, translated: true } : {}),
					headings: cleanedHeadings.length > 0 ? cleanedHeadings : rawHeadings,
					content: cleanedContent,
					...(source.attribution ? { attribution: source.attribution } : {}),
					...(source.licenseUrl ? { licenseUrl: source.licenseUrl } : {}),
					locations: chunk.locations,
				});
			}

			entries.sort(
				(a, b) =>
					a.documentId.localeCompare(b.documentId) ||
					a.chunkIndex - b.chunkIndex ||
					a.chunkId.localeCompare(b.chunkId)
			);

			const packVersion = createHash("sha256").update(JSON.stringify(entries)).digest("hex");
			return {
				schemaVersion: 1,
				packVersion,
				generatedAt,
				documentCount: documentIds.size,
				chunkCount: entries.length,
				entries,
			};
		});
	}

	/** List published offline-eligible chunks that do not yet have a translation for targetLocale. */
	async listUntranslatedOfflineChunks(
		targetLocale = "vi",
		limit = 100
	): Promise<{ candidates: OfflineChunkTranslationCandidate[]; totalRemaining: number }> {
		const resolvedLocale = RAG_LOCALE_PATTERN.test(targetLocale) ? targetLocale : "vi";
		const boundedLimit = Math.max(1, Math.min(500, Math.floor(limit)));
		const sourceLocales = this.config.sourceLocales();
		return this.read(5000, async (manager) => {
			const publications = await this.publications(manager, sourceLocales, 5001);
			const offlineEligible = publications.filter(
				(version) =>
					version.metadata.locale !== resolvedLocale &&
					!publishedSourceIssue(version, version.currentVersionId, "OFFLINE_TEXT")
			);
			if (!offlineEligible.length) {
				return { candidates: [], totalRemaining: 0 };
			}
			const bySet = new Map(offlineEligible.map((set) => [set.chunkSetId, set]));
			const sources = new Map(offlineEligible.map((set) => [set.chunkSetId, toSource(set)]));
			const rows: Array<Omit<CandidateRow, "score"> & { total_remaining: string }> =
				await manager.query(
					`${completeSets}, missing AS (
						SELECT c.id,c.chunk_set_id,c.chunk_index,c.content,c.metadata
						FROM complete_sets s
						JOIN knowledge_chunks c ON c.chunk_set_id=s.id
						LEFT JOIN knowledge_chunk_translations t
							ON t.chunk_id=c.id AND t.target_locale=$4
						WHERE t.chunk_id IS NULL
							AND octet_length(c.content)<=$3
							AND octet_length(c.metadata::text)<=$3
					)
					SELECT m.*, (SELECT count(*)::text FROM missing) AS total_remaining
					FROM missing m
					ORDER BY m.chunk_set_id, m.chunk_index, m.id
					LIMIT $5`,
					[
						offlineEligible.map((set) => set.chunkSetId),
						offlineEligible.map((set) => set.chunkCount),
						MAX_BLOCK_BYTES,
						resolvedLocale,
						boundedLimit,
					]
				);
			const totalRemaining = rows.length ? Number(rows[0].total_remaining) || rows.length : 0;
			const candidates: OfflineChunkTranslationCandidate[] = [];
			for (const row of rows) {
				const set = bySet.get(row.chunk_set_id);
				const source = sources.get(row.chunk_set_id);
				if (!set || !source) continue;
				const chunk = asChunk({ ...row, score: 1 }, set, source);
				if (!chunk) continue;
				const cleanedHeadings = chunk.headings
					.map((heading) => stripPdfFigureArtifacts(heading))
					.filter((heading) => heading.length > 0);
				candidates.push({
					chunkId: chunk.chunkId,
					sourceLocale: source.locale,
					headings: cleanedHeadings.length > 0 ? cleanedHeadings : chunk.headings,
					content: stripPdfFigureArtifacts(chunk.content) || chunk.content,
				});
			}
			return { candidates, totalRemaining };
		});
	}

	/** Persist pre-translated chunk copies without modifying immutable source chunks. */
	async saveChunkTranslations(records: OfflineChunkTranslationRecord[]): Promise<number> {
		if (!records.length) return 0;
		return this.db.transaction(async (manager) => {
			let saved = 0;
			for (const record of records) {
				const content =
					stripPdfFigureArtifacts(record.translatedContent) || record.translatedContent.trim();
				if (!content || !RAG_LOCALE_PATTERN.test(record.targetLocale)) continue;
				const headings = record.translatedHeadings
					.map((heading) => stripPdfFigureArtifacts(heading))
					.filter((heading) => heading.length > 0);
				await manager.query(
					`INSERT INTO knowledge_chunk_translations
						(chunk_id, target_locale, translated_content, translated_headings, translator_model, translated_at)
					 VALUES ($1::uuid, $2, $3, $4::text[], $5, now())
					 ON CONFLICT (chunk_id, target_locale) DO UPDATE SET
						translated_content = EXCLUDED.translated_content,
						translated_headings = EXCLUDED.translated_headings,
						translator_model = EXCLUDED.translator_model,
						translated_at = now()`,
					[record.chunkId, record.targetLocale, content, headings, record.translatorModel]
				);
				saved++;
			}
			return saved;
		});
	}

	/** A fresh snapshot after token counting is the final eligibility decision point. */
	async revalidate(
		chunks: RagChunk[],
		settings: RagSettings
	): Promise<"CURRENT" | "SOURCE_CHANGED" | "INCOMPLETE_EVIDENCE"> {
		return this.read(settings.databaseTimeoutMs, (manager) =>
			this.checkEvidence(manager, chunks.map(evidenceRef), settings.sourceLocales)
		);
	}

	/** Resolve exact recorded artifacts from the current eligible publication. */
	async resolveInvestigationEvidence(refs: RagEvidenceRef[]) {
		if (!refs.length) return [];
		return this.read(2000, async (manager) => {
			const documentIds = [...new Set(refs.map(({ source }) => source.documentId))];
			const publications = await this.publications(
				manager,
				this.config.sourceLocales(),
				documentIds.length,
				documentIds
			);
			const bySet = new Map(publications.map((version) => [version.chunkSetId, version]));
			const byId = new Map(refs.map((ref) => [ref.chunkId, ref]));
			const rows: Omit<CandidateRow, "score">[] = await manager.query(
				`SELECT id,chunk_set_id,chunk_index,content,metadata FROM knowledge_chunks
				 WHERE id=ANY($1::uuid[]) AND chunk_set_id=ANY($2::uuid[])
				 AND octet_length(content)<=$3 AND octet_length(metadata::text)<=$3`,
				[[...byId.keys()], [...bySet.keys()], MAX_BLOCK_BYTES]
			);
			return rows.flatMap((row) => {
				const version = bySet.get(row.chunk_set_id);
				const ref = byId.get(row.id);
				if (!version || !ref) return [];
				const chunk = asChunk({ ...row, score: 0 }, version, toSource(version));
				return chunk && sameEvidence(evidenceRef(chunk), ref) ? [chunk] : [];
			});
		});
	}

	/** Serializes the final consumer write with publication, withdrawal and chunk activation. */
	async withCurrentEvidence<T>(
		evidence: RagEvidenceRef[],
		timeoutMs: number,
		work: (manager: EntityManager) => Promise<T>,
		cited: RagEvidenceRef[] = evidence
	): Promise<T | null> {
		if (!evidence.length) return null;
		return this.db.transaction(async (manager) => {
			await manager.query("SELECT set_config('statement_timeout',$1,true)", [String(timeoutMs)]);
			const documentIds = [...new Set(evidence.map(({ source }) => source.documentId))];
			await manager.query(
				"SELECT id FROM survival_documents WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE",
				[documentIds]
			);
			const sourceLocales = this.config.sourceLocales();
			if ((await this.checkEvidence(manager, evidence, sourceLocales)) !== "CURRENT") return null;
			if (
				cited.length !== evidence.length &&
				(await this.checkEvidence(manager, cited, sourceLocales)) !== "CURRENT"
			)
				return null;
			return work(manager);
		});
	}

	private async checkEvidence(
		manager: EntityManager,
		chunks: RagEvidenceRef[],
		sourceLocales: string[]
	): Promise<"CURRENT" | "SOURCE_CHANGED" | "INCOMPLETE_EVIDENCE"> {
		const documentIds = [...new Set(chunks.map((chunk) => chunk.source.documentId))];
		const current = await this.publications(
			manager,
			sourceLocales,
			documentIds.length,
			documentIds
		);
		const chunkIds = chunks.map((chunk) => chunk.chunkId);
		const bySet = new Map(current.map((set) => [set.chunkSetId, set]));
		const rows: Omit<CandidateRow, "score">[] = await manager.query(
			`SELECT id,chunk_set_id,chunk_index,content,metadata
				FROM knowledge_chunks WHERE id=ANY($1::uuid[]) AND chunk_set_id=ANY($2::uuid[])
					AND octet_length(content)<=$3 AND octet_length(metadata::text)<=$3`,
			[chunkIds, [...bySet.keys()], MAX_BLOCK_BYTES]
		);
		const byChunk = new Map(rows.map((row) => [row.id, row]));
		const unchanged = chunks.every((chunk) => {
			const row = byChunk.get(chunk.chunkId);
			const set = row && bySet.get(row.chunk_set_id);
			if (!row || !set) return false;
			const rechecked = asChunk({ ...row, score: 0 }, set, toSource(set));
			return rechecked !== null && sameEvidence(evidenceRef(rechecked), chunk);
		});
		if (!unchanged) return "SOURCE_CHANGED";

		// An upstream PDF item can span several chunks. Do not return a partial item as evidence.
		const itemSets = new Map<string, Set<string>>();
		for (const { source, locations } of chunks) {
			const refs = itemSets.get(source.chunkSetId) ?? new Set<string>();
			for (const { itemRef } of locations) refs.add(itemRef);
			itemSets.set(source.chunkSetId, refs);
		}
		const sets = current.map((set) => ({
			id: set.chunkSetId,
			chunk_count: set.chunkCount,
			refs: [...(itemSets.get(set.chunkSetId) ?? [])],
		}));
		const [check]: Array<{ valid: boolean; partial: boolean }> = await manager.query(
			`WITH expected AS (
					SELECT * FROM jsonb_to_recordset($1::jsonb) AS s(id uuid, chunk_count int, refs jsonb)
				), checked AS (
					SELECT count(c.id)=s.chunk_count AND min(c.chunk_index)=0
						AND max(c.chunk_index)=s.chunk_count-1 AS complete,
						bool_or(c.id<>ALL($2::uuid[]) AND EXISTS (
							SELECT 1 FROM jsonb_array_elements(
								CASE WHEN jsonb_typeof(c.metadata->'locations')='array'
									THEN c.metadata->'locations' ELSE '[]'::jsonb END
							) AS l(location) WHERE s.refs ? (l.location->>'item_ref')
						)) AS partial
					FROM expected s LEFT JOIN knowledge_chunks c ON c.chunk_set_id=s.id
					GROUP BY s.id,s.chunk_count,s.refs
				)
				SELECT bool_and(complete) AS valid, coalesce(bool_or(partial),false) AS partial FROM checked`,
			[JSON.stringify(sets), chunkIds]
		);
		if (!check.valid) return "SOURCE_CHANGED";
		return check.partial ? "INCOMPLETE_EVIDENCE" : "CURRENT";
	}

	private async read<T>(
		timeoutMs: number,
		query: (manager: EntityManager) => Promise<T>
	): Promise<T> {
		try {
			return await this.db.transaction("REPEATABLE READ", async (manager) => {
				await manager.query("SET TRANSACTION READ ONLY");
				await manager.query("SELECT set_config('statement_timeout',$1,true)", [String(timeoutMs)]);
				return query(manager);
			});
		} catch (error) {
			if (error instanceof ServiceUnavailableException) throw error;
			throw new ServiceUnavailableException({ code: "RAG_DATABASE_UNAVAILABLE" });
		}
	}

	private async boundedCorpus(
		manager: EntityManager,
		{ sourceLocales, maxCandidates }: RagSettings
	) {
		const publications = await this.publications(manager, sourceLocales, maxCandidates + 1);
		const candidateCount = publications.reduce((count, set) => count + set.chunkCount, 0);
		if (candidateCount > maxCandidates) {
			throw new ServiceUnavailableException({ code: "RAG_CORPUS_LIMIT" });
		}
		return { publications, candidateCount };
	}

	private async publications(
		manager: EntityManager,
		sourceLocales: string[],
		limit: number,
		documentIds: string[] | null = null
	): Promise<Publication[]> {
		const rows: Publication[] = await manager.query(
			`SELECT v.*,d.current_published_version_id AS "currentVersionId",s.configuration,s.id AS "chunkSetId",s.config_hash AS "configHash",s.chunk_count AS "chunkCount",
				s.quality_report->'page_count' AS "pageCount"
			FROM knowledge_chunk_publications p
			JOIN survival_documents d ON d.id=p.document_id
			JOIN knowledge_chunk_sets s ON s.id=p.chunk_set_id AND s.document_id=d.id
			JOIN (${VERSION_SELECT}) v ON v.id=d.current_published_version_id AND v.id=s.document_version_id AND v."documentId"=d.id
			WHERE v.status=$1 AND v."publishedAt" IS NOT NULL AND s.status=$2
				AND ${activeChunkIdentity} AND s.locale=ANY($3::text[])
				AND s.configuration->>'embedding_model'=($4::jsonb)->>'embedding_model'
				AND s.configuration->>'embedding_revision'=($4::jsonb)->>'embedding_revision'
				AND s.configuration->>'embedding_dimensions'=($4::jsonb)->>'embedding_dimensions'
				AND s.configuration->>'max_tokens'=($4::jsonb)->>'max_tokens'
				AND ${readyQuality}
				AND ($5::uuid[] IS NULL OR d.id=ANY($5))
			ORDER BY d.id LIMIT $6`,
			[
				DocumentStatus.PUBLISHED,
				ChunkSetStatus.READY,
				sourceLocales,
				JSON.stringify(EMBEDDING),
				documentIds,
				limit,
			]
		);
		if (!documentIds && rows.length === limit) {
			throw new ServiceUnavailableException({ code: "RAG_CORPUS_LIMIT" });
		}
		return rows.filter(
			(version) => isEligibleRagPublication(version) && validPublicationSize(version)
		);
	}
}
