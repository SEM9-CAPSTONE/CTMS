import { createHash } from "node:crypto";
import type {
	AiOfflineEvaluationDataset,
	AiOnlineEvaluationDataset,
} from "./ai-evaluation-dataset.types";
import offlineV1Json from "./ctms-98-offline.v1.json";
import { AI_ONLINE_EVALUATION_V1 } from "./ctms-98-online.v1";

export const AI_OFFLINE_EVALUATION_V1: AiOfflineEvaluationDataset =
	offlineV1Json as AiOfflineEvaluationDataset;

/** All published CTMS-098 online datasets, oldest first; last is default. */
export const AI_ONLINE_EVALUATION_DATASETS: readonly AiOnlineEvaluationDataset[] = [
	AI_ONLINE_EVALUATION_V1,
];

/** All published CTMS-098 offline datasets, oldest first; last is default. */
export const AI_OFFLINE_EVALUATION_DATASETS: readonly AiOfflineEvaluationDataset[] = [
	AI_OFFLINE_EVALUATION_V1,
];

export function findAiOnlineEvaluationDataset(version?: string): AiOnlineEvaluationDataset | null {
	if (version === undefined) return AI_ONLINE_EVALUATION_DATASETS.at(-1) ?? null;
	return AI_ONLINE_EVALUATION_DATASETS.find((dataset) => dataset.version === version) ?? null;
}

export function findAiOfflineEvaluationDataset(
	version?: string
): AiOfflineEvaluationDataset | null {
	if (version === undefined) return AI_OFFLINE_EVALUATION_DATASETS.at(-1) ?? null;
	return AI_OFFLINE_EVALUATION_DATASETS.find((dataset) => dataset.version === version) ?? null;
}

/** Deterministic SHA-256 fingerprint of a versioned evaluation dataset (BR-257). */
export function aiDatasetHash(
	dataset: AiOnlineEvaluationDataset | AiOfflineEvaluationDataset
): string {
	return createHash("sha256").update(JSON.stringify(dataset)).digest("hex");
}

export * from "./ai-evaluation-dataset.types";
export { AI_ONLINE_EVALUATION_V1 };
