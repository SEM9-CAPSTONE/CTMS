import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest runtime injection
import { DataSource, type EntityManager } from "typeorm";
import {
	DOCUMENT_SELECT,
	type SourceVersion,
	type SurvivalDocument,
	VERSION_SELECT,
} from "./survival-documents.types";

export function sourceConflict(): never {
	throw new ConflictException({
		code: "SOURCE_CONFLICT",
		message: "Tài liệu đã thay đổi hoặc trạng thái không cho phép thao tác này. Vui lòng tải lại.",
	});
}
@Injectable()
export class SurvivalDocumentsRepository {
	constructor(readonly db: DataSource) {}
	async assertPdfIsNew(
		manager: EntityManager,
		checksum: string,
		filename: string,
		targetDocumentId?: string,
		allowHistoricalRestoration = false
	): Promise<void> {
		const [match]: Array<{
			documentId: string;
			versionId: string;
			versionNumber: number;
			sourceTitle: string;
			sameContent: boolean;
			sameName: boolean;
		}> = await manager.query(
			`SELECT document_id AS "documentId", id AS "versionId",
			        version_number AS "versionNumber", metadata->>'sourceTitle' AS "sourceTitle",
			        checksum=$1 AS "sameContent",
			        lower(btrim(normalize(original_filename)))=lower(btrim(normalize($2))) AS "sameName"
			 FROM survival_document_versions
			 WHERE (checksum=$1 OR lower(btrim(normalize(original_filename)))=lower(btrim(normalize($2))))
			 AND NOT ($4::boolean AND document_id=$3::uuid AND status='SUPERSEDED')
			 ORDER BY "sameContent" DESC, "sameName" DESC,
			          (document_id=$3::uuid) DESC NULLS LAST, (status='PUBLISHED') DESC,
			          created_at, id
			 LIMIT 1`,
			[checksum, filename, targetDocumentId ?? null, allowHistoricalRestoration]
		);
		if (!match) return;
		const { sameContent, sameName, ...existing } = match;
		if (sameContent && sameName)
			throw new ConflictException({
				code: "SOURCE_DUPLICATE_PDF_NAME_AND_CONTENT",
				message: "Trùng cả tên tệp và nội dung PDF.",
				...existing,
			});
		if (sameContent)
			throw new ConflictException({
				code: "SOURCE_DUPLICATE_PDF",
				message: "Trùng nội dung PDF.",
				...existing,
			});
		throw new ConflictException({
			code: "SOURCE_DUPLICATE_PDF_NAME",
			message: "Trùng tên tệp PDF.",
			...existing,
		});
	}
	async document(manager: EntityManager, id: string, lock = false): Promise<SurvivalDocument> {
		const rows: SurvivalDocument[] = await manager.query(
			`${DOCUMENT_SELECT} WHERE id=$1 ${lock ? "FOR UPDATE" : ""}`,
			[id]
		);
		if (!rows[0]) throw new NotFoundException("Không tìm thấy tài liệu.");
		return rows[0];
	}
	async version(manager: EntityManager, documentId: string, id: string): Promise<SourceVersion> {
		const rows: SourceVersion[] = await manager.query(
			`${VERSION_SELECT} WHERE document_id=$1 AND id=$2`,
			[documentId, id]
		);
		if (!rows[0]) throw new NotFoundException("Không tìm thấy phiên bản tài liệu.");
		return rows[0];
	}
	async audit(
		manager: EntityManager,
		actorId: string,
		action: string,
		documentId: string,
		version: SourceVersion,
		before: SourceVersion | null,
		reason?: string
	): Promise<void> {
		await manager.query(
			`INSERT INTO audit_logs(actor_id,action,target_type,target_id,"before","after",reason)
		 VALUES($1,$2,'survival_document',$3,$4::jsonb,$5::jsonb,$6)`,
			[
				actorId,
				`survival_document.${action}`,
				documentId,
				before
					? JSON.stringify({
							versionId: before.id,
							status: before.status,
							revision: before.revision,
							...(action === "review_rights"
								? {
										rights: before.rights,
										licenseType: before.metadata.licenseType,
										licenseUrl: before.metadata.licenseUrl,
										attribution: before.metadata.attribution,
									}
								: {}),
						})
					: null,
				JSON.stringify({
					versionId: version.id,
					versionNumber: version.versionNumber,
					status: version.status,
					revision: version.revision,
					checksum: version.checksum,
					processingApprovedAt: version.processingApprovedAt,
					sourceReviewConfirmed: version.rights.sourceReviewConfirmed,
					rightsReviewStatus: version.rights.rightsReviewStatus,
					...(action === "review_rights"
						? {
								rights: version.rights,
								licenseType: version.metadata.licenseType,
								licenseUrl: version.metadata.licenseUrl,
								attribution: version.metadata.attribution,
							}
						: {}),
				}),
				reason?.slice(0, 255) ?? null,
			]
		);
	}
}
