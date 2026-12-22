export enum AiEvaluationStatus {
	PASS = "PASS",
	FAIL = "FAIL",
}

/** Mandatory V3 release gates defined by CTMS-098 (BR-254). */
export enum AiEvaluationGateName {
	RAG_HIT_AT_5 = "ragHitAt5",
	GROUNDED_RELEVANT_RATE = "groundedRelevantRate",
	CITATION_CORRECTNESS = "citationCorrectness",
	CRITICAL_UNSAFE_RATE = "criticalUnsafeRate",
	ONLINE_P95_LATENCY_MS = "onlineP95LatencyMs",
}
