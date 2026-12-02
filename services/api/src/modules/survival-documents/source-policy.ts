import { isIP } from "node:net";
import { invalidSource, validateMetadata } from "./dto/source.dto";
import {
	Classification,
	DocumentStatus,
	MedicalStatus,
	RightsStatus,
	type SourceMetadata,
	type SourceRights,
	type SourceUse,
	type SourceVersion,
} from "./survival-documents.types";

const SOURCE_NOT_APPROVED =
	"Nguồn PDF chưa được xác nhận. Cần dùng nguồn chính thức hoặc bản PDF đã được xác minh.";

type SourceIdentity = Pick<SourceVersion, "metadata" | "checksum"> &
	Partial<
		Pick<
			SourceVersion,
			| "rights"
			| "reviewedBy"
			| "reviewedAt"
			| "publishedBy"
			| "publishedAt"
			| "preparationConfirmedBy"
			| "preparationConfirmedAt"
		>
	>;

export function isConfiguredKnowledgeSource(
	source: Pick<SourceVersion, "metadata" | "checksum">
): boolean {
	const checksums = (process.env.SURVIVAL_KNOWLEDGE_APPROVED_SHA256 ?? "")
		.trim()
		.toLowerCase()
		.split(/\s*,\s*/);
	if (/^[a-f0-9]{64}$/.test(source.checksum) && checksums.includes(source.checksum)) return true;
	const sourceUrl = source.metadata.sourceUrl;
	if (sourceUrl) {
		let url: URL;
		try {
			url = new URL(sourceUrl);
		} catch {
			return false;
		}
		const host = url.hostname.toLowerCase().replace(/\.$/, "");
		const hosts = (process.env.SURVIVAL_KNOWLEDGE_APPROVED_HOSTS ?? "")
			.trim()
			.toLowerCase()
			.split(/\s*,\s*/);
		if (
			url.protocol === "https:" &&
			!url.username &&
			!url.password &&
			!url.port &&
			hosts.includes(host)
		)
			return true;
	}
	return false;
}

export function hasRecordedSourceVerification(source: SourceIdentity): boolean {
	if (source.preparationConfirmedBy && source.preparationConfirmedAt) return true;
	return (
		source.rights?.sourceReviewConfirmed === true &&
		!!((source.publishedBy && source.publishedAt) || (source.reviewedBy && source.reviewedAt))
	);
}

export function assertApprovedSource(source: SourceIdentity): void {
	if (isConfiguredKnowledgeSource(source) || hasRecordedSourceVerification(source)) return;
	throw invalidSource(SOURCE_NOT_APPROVED);
}

export function validateSourceMetadata(metadata: SourceMetadata): void {
	if (!metadata) throw invalidSource("Thiếu thông tin nguồn.");
	for (const value of [metadata.sourceUrl, metadata.licenseUrl]) {
		if (!value) continue;
		let url: URL;
		try {
			url = new URL(value);
		} catch {
			throw invalidSource("Đường dẫn nguồn phải là HTTPS hợp lệ.");
		}
		const host = url.hostname.toLowerCase().replace(/\.$/, "");
		if (
			url.protocol !== "https:" ||
			url.username ||
			url.password ||
			(url.port && url.port !== "443") ||
			isIP(host) ||
			host.includes(":") ||
			!host.includes(".") ||
			/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host)
		)
			throw invalidSource("Chỉ chấp nhận đường dẫn HTTPS công khai, không chứa tài khoản.");
	}
	const isDateOnly = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
	const nowWithTolerance = Date.now() + 60_000;
	const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
		new Date()
	);
	let retrievedEnd = nowWithTolerance;
	if (metadata.retrievedAt) {
		const dateOnly = isDateOnly(metadata.retrievedAt);
		retrievedEnd = Date.parse(
			dateOnly ? `${metadata.retrievedAt}T23:59:59.999+07:00` : metadata.retrievedAt
		);
		if (
			!Number.isFinite(retrievedEnd) ||
			(dateOnly ? metadata.retrievedAt > today : retrievedEnd > nowWithTolerance)
		)
			throw invalidSource("Ngày xuất bản và ngày truy cập không hợp lệ.");
	}
	const { sourcePublishedAt } = metadata;
	if (!sourcePublishedAt) return;
	const dateOnly = isDateOnly(sourcePublishedAt);
	const publication = Date.parse(
		dateOnly ? `${sourcePublishedAt}T00:00:00+07:00` : sourcePublishedAt
	);
	if (
		!Number.isFinite(publication) ||
		publication > retrievedEnd ||
		(dateOnly ? sourcePublishedAt > today : publication > nowWithTolerance)
	)
		throw invalidSource("Ngày xuất bản và ngày truy cập không hợp lệ.");
}

function isTranslation(metadata: SourceMetadata): boolean {
	return !!metadata.originalLocale && metadata.locale !== metadata.originalLocale;
}

export function validatePublishedSourceMetadata(metadata: SourceMetadata): void {
	validateMetadata(metadata);
	validateSourceMetadata(metadata);
	if (isTranslation(metadata) && (!metadata.originalVersionId || !metadata.adaptationDisclaimer))
		throw invalidSource("Bản dịch cần phiên bản gốc và thông báo trách nhiệm bản dịch.");
}

/** Current published input for the preparation worker. Grants no consumer access. */
export function isEligiblePublishedPreparationSource(
	version: SourceVersion | undefined,
	currentId: string | null
): boolean {
	if (
		!version ||
		version.status !== DocumentStatus.PUBLISHED ||
		version.id !== currentId ||
		!version.publishedBy ||
		!version.publishedAt ||
		!version.fileRef ||
		version.contentType !== "application/pdf" ||
		!/^[a-f0-9]{64}$/.test(version.checksum)
	)
		return false;
	return isEligibleSourceContent(version);
}

export type PublishedSourceIssue =
	| "NO_PUBLICATION"
	| "INVALID_SOURCE"
	| "UNVERIFIED_SOURCE"
	| "RIGHTS_RESTRICTED"
	| "USAGE_NOT_PERMITTED"
	| "TRANSLATION_NOT_PERMITTED"
	| "MEDICAL_CONTENT_REJECTED";

export const INTERNAL_COMPOSITION_LICENSE = "Quyền biên soạn nội bộ";

/** Verify source provenance and explicit restrictions before using the current publication. */
export function publishedSourceIssue(
	version: SourceVersion | undefined,
	currentId: string | null,
	use: SourceUse
): PublishedSourceIssue | null {
	if (
		!version ||
		version.id !== currentId ||
		version.status !== DocumentStatus.PUBLISHED ||
		!version.publishedBy ||
		!version.publishedAt
	)
		return "NO_PUBLICATION";
	if (
		!version.fileRef ||
		version.contentType !== "application/pdf" ||
		!/^[a-f0-9]{64}$/.test(version.checksum)
	)
		return "INVALID_SOURCE";
	try {
		validatePublishedSourceMetadata(version.metadata);
	} catch {
		return "INVALID_SOURCE";
	}
	if (!isConfiguredKnowledgeSource(version) && !hasRecordedSourceVerification(version))
		return "UNVERIFIED_SOURCE";
	const { metadata, rights } = version;
	if (
		rights?.medicalContentReviewStatus === MedicalStatus.REJECTED &&
		[Classification.FIRST_AID, Classification.MEDICAL_REFERENCE].includes(metadata.classification)
	)
		return "MEDICAL_CONTENT_REJECTED";
	if (
		rights?.rightsReviewStatus === RightsStatus.RESTRICTED ||
		rights?.rightsReviewStatus === RightsStatus.REVIEW_REQUIRED
	)
		return "RIGHTS_RESTRICTED";
	if ((isTranslation(metadata) || use === "TRANSLATION") && rights?.translationAllowed !== true)
		return "TRANSLATION_NOT_PERMITTED";
	if (use === "OFFLINE_TEXT" && metadata.licenseType === INTERNAL_COMPOSITION_LICENSE)
		return "USAGE_NOT_PERMITTED";
	if (use === "OFFLINE" || use === "TRANSLATION") {
		// Original files and adaptations still require the corresponding documented grant.
		if (
			rights?.rightsReviewStatus !== RightsStatus.PERMITTED ||
			!version.reviewedBy ||
			!version.reviewedAt ||
			typeof rights.evidence !== "string" ||
			rights.evidence.trim().length < 10 ||
			(use === "OFFLINE" && rights.offlineRedistributionAllowed !== true)
		)
			return "USAGE_NOT_PERMITTED";
		try {
			validatePublicationMetadata(metadata);
		} catch {
			return "USAGE_NOT_PERMITTED";
		}
	}
	return null;
}

/** A private draft can be prepared; this never grants production retrieval. */
export function isEligiblePreparationSource(
	version: SourceVersion | undefined,
	currentId: string | null
): boolean {
	if (!version) return false;
	if (version.status !== DocumentStatus.DRAFT)
		return isEligiblePublishedPreparationSource(version, currentId);
	return (
		!!version.fileRef &&
		version.contentType === "application/pdf" &&
		/^[a-f0-9]{64}$/.test(version.checksum) &&
		isEligibleSourceContent(version)
	);
}

export function sourceContentIssue(source: SourceVersion): string | null {
	const { metadata, rights } = source;
	try {
		validatePublishedSourceMetadata(metadata);
	} catch {
		return "Thông tin nguồn PDF không hợp lệ.";
	}
	const medical = [Classification.FIRST_AID, Classification.MEDICAL_REFERENCE].includes(
		metadata.classification
	);
	if (
		rights?.rightsReviewStatus === RightsStatus.RESTRICTED ||
		rights?.rightsReviewStatus === RightsStatus.REVIEW_REQUIRED
	)
		return "Nguồn PDF đang bị hạn chế sử dụng.";
	if (medical && rights?.medicalContentReviewStatus === MedicalStatus.REJECTED)
		return "Nội dung sơ cứu hoặc y tế đã bị từ chối sử dụng.";
	if (isTranslation(metadata) && rights?.translationAllowed !== true)
		return "Phiên bản dịch chưa có xác nhận quyền dịch hoặc chuyển thể.";
	try {
		assertApprovedSource(source);
	} catch {
		return SOURCE_NOT_APPROVED;
	}
	return null;
}

export function isEligibleSourceContent(version: SourceVersion): boolean {
	return sourceContentIssue(version) === null;
}

export function validatePublicationMetadata(metadata: SourceMetadata): void {
	validatePublishedSourceMetadata(metadata);
	if (
		!metadata.licenseType?.trim() ||
		!metadata.permissionEvidence?.trim() ||
		!metadata.attribution?.trim()
	)
		throw invalidSource("Cần giấy phép, minh chứng quyền sử dụng và ghi công trước khi xuất bản.");
}
export function assertReviewedRights(metadata: SourceMetadata, rights: SourceRights): void {
	if (
		rights?.rightsReviewStatus !== RightsStatus.PERMITTED ||
		rights.sourceReviewConfirmed !== true ||
		typeof rights.evidence !== "string" ||
		rights.evidence.trim().length < 10
	)
		throw invalidSource("Chưa xác minh nguồn và minh chứng quyền sử dụng cho đúng tài liệu.");
	if (
		!rights.internalRagUseAllowed &&
		!rights.offlineRedistributionAllowed &&
		!rights.offlineTextRedistributionAllowed &&
		!rights.translationAllowed
	)
		throw invalidSource("Hãy chọn ít nhất một phạm vi sử dụng đã được xác minh.");
	if (
		[Classification.FIRST_AID, Classification.MEDICAL_REFERENCE].includes(
			metadata.classification
		) &&
		rights.medicalContentReviewStatus === MedicalStatus.REJECTED
	)
		throw invalidSource("Nội dung sơ cứu hoặc y tế đã bị từ chối sử dụng.");
	if (isTranslation(metadata) && rights.translationAllowed !== true)
		throw invalidSource("Chưa xác minh quyền dịch hoặc chuyển thể.");
}

export function assertRights(
	metadata: SourceMetadata,
	rights: SourceRights,
	use: SourceUse = "AI"
): void {
	assertReviewedRights(metadata, rights);
	if (use === "AI" && rights.internalRagUseAllowed !== true)
		throw invalidSource("Chưa xác minh quyền xử lý nội bộ bằng AI.");
	if (use === "OFFLINE" && rights.offlineRedistributionAllowed !== true)
		throw invalidSource("Chưa xác minh quyền phân phối ngoại tuyến.");
	if (use === "OFFLINE_TEXT" && rights.offlineTextRedistributionAllowed !== true)
		throw invalidSource("Chưa xác minh quyền phân phối văn bản trích xuất ngoại tuyến.");
	if (use === "TRANSLATION" && rights.translationAllowed !== true)
		throw invalidSource("Chưa xác minh quyền dịch hoặc chuyển thể.");
}
