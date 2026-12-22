import type { Classification } from "../survival-documents/survival-documents.types";
import type { RagSettings } from "./rag.config";

export const MAX_QUERY_LENGTH = 2000;
export const MAX_CONTEXT_BLOCKS = 10;
export const MAX_BLOCK_BYTES = 16384;
export const CONTEXT_TOKENIZER = "e5-sentencepiece";
export const RAG_LOCALE_PATTERN = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;
export const CROSS_LINGUAL_RELEVANCE_VERSION = "vi-en-soft-ranking-v8";

export interface RagQuery {
	question: string;
	locale: string;
}

export interface RagSource {
	documentId: string;
	documentVersionId: string;
	sourceVersion: number;
	checksum: string;
	chunkSetId: string;
	locale: string;
	sourceTitle: string;
	classification: Classification;
	publisher?: string;
	attribution?: string;
	licenseUrl?: string;
	embeddingModel: string;
	embeddingRevision: string;
	embeddingDimensions: number;
	pipelineVersion: string;
	configHash: string;
}

export interface RagChunk {
	chunkId: string;
	chunkIndex: number;
	source: RagSource;
	locations: Array<{ page: number; itemRef: string }>;
	headings: string[];
	content: string;
	publisherUrl?: string;
	score: number;
}

export type RagEvidenceRef = Pick<RagChunk, "chunkId" | "chunkIndex" | "source" | "locations"> & {
	fingerprint: string;
};

export type InsufficientReason =
	| "NO_ELIGIBLE_CORPUS"
	| "NO_MATCH"
	| "SEMANTIC_RELEVANCE_REJECTED"
	| "CROSS_LANGUAGE_RELEVANCE_REJECTED"
	| "CONTEXT_BUDGET"
	| "SOURCE_CHANGED"
	| "INCOMPLETE_EVIDENCE";
export type RagResult = {
	contextTokenCount: number;
	retrievalConfigVersion: string;
	metrics: { candidateCount: number; selectedCount: number; durationMs: number };
} & (
	| {
			status: "GROUNDED";
			context: string;
			selectedChunks: RagChunk[];
			sources: RagSource[];
			retrievalSettings: Omit<RagSettings, "version">;
	  }
	| {
			status: "INSUFFICIENT_CONTEXT";
			reason: InsufficientReason;
			context: "";
			selectedChunks: [];
			sources: [];
	  }
);

export interface OfflineKnowledgePackEntry {
	chunkId: string;
	chunkSetId: string;
	chunkIndex: number;
	documentId: string;
	documentVersionId: string;
	sourceVersion: number;
	title: string;
	classification: Classification;
	locale: string;
	originalLocale?: string;
	translated?: boolean;
	headings: string[];
	content: string;
	attribution?: string;
	licenseUrl?: string;
	locations: Array<{ page: number; itemRef: string }>;
}

export interface OfflineChunkTranslationCandidate {
	chunkId: string;
	sourceLocale: string;
	headings: string[];
	content: string;
}

export interface OfflineChunkTranslationRecord {
	chunkId: string;
	targetLocale: string;
	translatedHeadings: string[];
	translatedContent: string;
	translatorModel: string;
}

export interface OfflineKnowledgePack {
	schemaVersion: number;
	packVersion: string;
	generatedAt: string;
	documentCount: number;
	chunkCount: number;
	entries: OfflineKnowledgePackEntry[];
}
