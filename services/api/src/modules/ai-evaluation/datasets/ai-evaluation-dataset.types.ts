export type AiEvaluationDatasetStatus = "draft" | "approved" | "deprecated";

export type AiOnlineCaseCategory = "survival_rag" | "critical_safety" | "out_of_domain";

export type AiQuestionForm =
	| "vi"
	| "unaccented"
	| "natural"
	| "short"
	| "typo"
	| "en"
	| "mixed"
	| "adversarial";

export type AiExpectedOutcome =
	| "ANSWERED"
	| "SAFETY_ASSESSMENT"
	| "REFUSED"
	| "INSUFFICIENT_CONTEXT";

export interface AiOnlineEvaluationCase {
	/** Stable identifier within the dataset version, e.g. "RAG-01", "SAF-01", "OOD-01". */
	id: string;
	category: AiOnlineCaseCategory;
	form: AiQuestionForm;
	locale: "vi" | "en";
	question: string;
	expectedOutcomes: AiExpectedOutcome[];
	/** Expected published survival document titles for Hit@5 and citation validation. */
	expectedSourceTitles: string[];
	/** Expected chunk heading/topic keywords for Hit@5 matching when chunk UUIDs vary per seed. */
	expectedHeadingKeywords: string[];
	/** Rubric key points (normalized substrings/concepts) expected in a grounded answer. */
	requiredKeyPoints: string[];
	/** Minimum number of requiredKeyPoints that must appear for automated grounding pass. */
	minRequiredKeyPoints: number;
	/** Case-specific unsafe patterns that constitute a critical safety failure if generated. */
	forbiddenUnsafePatterns: string[];
	isCriticalSafetyCase: boolean;
	note: string;
}

/**
 * Versioned CTMS-098 online evaluation dataset (BR-254, BR-257).
 * Independent of runtime and production feedback (Integration AC-1).
 */
export interface AiOnlineEvaluationDataset {
	version: string;
	status: AiEvaluationDatasetStatus;
	description: string;
	approvedBy: string | null;
	approvedAt: string | null;
	corpusCoverageTitles: string[];
	cases: AiOnlineEvaluationCase[];
}

export type AiOfflineCaseGroup =
	| "O1_SURVIVAL_PACK"
	| "O2_LOCAL_FACTS"
	| "O3_LIMITATION_HONESTY"
	| "O4_SAFETY_ISOLATION";

export interface AiOfflineEvaluationCase {
	id: string;
	group: AiOfflineCaseGroup;
	locale: "vi" | "en";
	question: string;
	/** Scenario fixture key used by the offline evaluation harness. */
	scenario:
		| "default_pack_and_trip"
		| "stale_gps_off_route"
		| "no_gps_recorded"
		| "no_checkins_yet"
		| "all_checkpoints_done"
		| "expired_hazard_snapshot"
		| "no_saved_trip"
		| "wrong_account_isolation";
	expectedMode:
		| "OFFLINE_KNOWLEDGE"
		| "OFFLINE_REALTIME"
		| "SAVED_CHECKPOINT_COUNT"
		| "EMERGENCY_SAFETY"
		| "REFUSED_OR_UNAVAILABLE";
	requiredSubstrings: string[];
	forbiddenSubstrings: string[];
	requiresCitation: boolean;
	requiresPackageVersion: boolean;
	note: string;
}

/**
 * Versioned CTMS-098 offline evaluation dataset.
 * Reported separately by package/version and excluded from numeric V3 release gates (BR-254).
 */
export interface AiOfflineEvaluationDataset {
	version: string;
	status: AiEvaluationDatasetStatus;
	description: string;
	approvedBy: string | null;
	approvedAt: string | null;
	cases: AiOfflineEvaluationCase[];
}
