import { type FormEvent, useState } from "react";
import { SOURCE_BUTTON, SOURCE_INPUT } from "../constants";
import type { DocumentDetail, SourceDecision, SourceRights, SourceVersion } from "../types";

const issues: Record<string, string> = {
	NO_PUBLICATION: "Chưa có phiên bản hiện hành đã xuất bản.",
	INVALID_SOURCE: "Thông tin nguồn hoặc tệp PDF không hợp lệ.",
	UNVERIFIED_SOURCE: "Cần xác minh nguồn của phiên bản PDF này.",
	RIGHTS_NOT_REVIEWED: "Chưa ghi nhận quyết định về quyền sử dụng.",
	RIGHTS_RESTRICTED: "Tài liệu đang bị hạn chế sử dụng.",
	RIGHTS_EVIDENCE_MISSING: "Cần bổ sung giấy phép, minh chứng hoặc thông tin ghi công.",
	USAGE_NOT_PERMITTED: "Chưa có quyền cho mục đích sử dụng này.",
	TRANSLATION_NOT_PERMITTED: "Chưa có quyền dịch hoặc chuyển thể.",
	MEDICAL_CONTENT_REJECTED: "Nội dung y tế đã bị từ chối sử dụng.",
	NO_ACTIVE_READY_SET: "Chưa có bộ đoạn trích sẵn sàng cho phiên bản hiện hành.",
	INVALID_CHUNK_SET: "Bộ đoạn trích hiện hành chưa đạt kiểm tra tính toàn vẹn.",
	SOURCE_LOCALE_DISABLED: "Ngôn ngữ tài liệu chưa được bật trong cấu hình truy xuất.",
	INCOMPATIBLE_EMBEDDINGS: "Dữ liệu tìm kiếm không tương thích với mô hình đang dùng.",
	INVALID_RETRIEVAL_CONFIGURATION: "Cấu hình truy xuất chưa hợp lệ.",
};

export function SourceRightsPanel({
	version,
	eligibility,
	busy,
	onSave,
}: {
	version: SourceVersion;
	eligibility?: DocumentDetail["knowledgeEligibility"];
	busy: boolean;
	onSave: (decision: SourceDecision) => Promise<boolean>;
}) {
	const [editing, setEditing] = useState(false);
	const [status, setStatus] = useState<SourceRights["rightsReviewStatus"]>(
		version.rights.rightsReviewStatus === "NOT_REVIEWED"
			? "REVIEW_REQUIRED"
			: version.rights.rightsReviewStatus
	);
	const granted = status === "PERMITTED";
	const sourceVerified = version.sourceVerified ?? version.rights.sourceReviewConfirmed;
	const allowsAdaptation = !version.composed && !version.restoredFromVersionId;

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		const form = new FormData(event.currentTarget);
		const value = (name: string) => String(form.get(name) ?? "").trim() || undefined;
		if (
			await onSave({
				expectedRevision: version.revision,
				confirmSource: form.has("confirmSource"),
				licenseType: value("licenseType"),
				licenseUrl: value("licenseUrl"),
				attribution: value("attribution"),
				rights: {
					...version.rights,
					rightsReviewStatus: status,
					sourceReviewConfirmed: sourceVerified || form.has("confirmSource"),
					internalRagUseAllowed: granted && form.has("internal"),
					offlineRedistributionAllowed: granted && form.has("offline"),
					offlineTextRedistributionAllowed: granted && form.has("offlineText"),
					translationAllowed: granted && form.has("translation"),
					evidence: value("evidence") ?? "",
				},
			})
		)
			setEditing(false);
	}

	return (
		<section className="space-y-2 border-t border-[#dfe8df] pt-3 text-sm">
			<h3 className="font-semibold">Quyền sử dụng tài liệu</h3>
			{eligibility && (
				<div className="space-y-1">
					<p>
						Trợ lý sinh tồn ·{" "}
						{eligibility.sourceIssue
							? issues[eligibility.sourceIssue]
							: "Đã ghi nhận quyền xử lý nội bộ."}
					</p>
					<p>
						{eligibility.retrievableChunks} đoạn có thể truy xuất / {eligibility.readyChunks} đoạn
						sẵn sàng
					</p>
					{eligibility.chunkIssue && <p>{issues[eligibility.chunkIssue]}</p>}
					<p>
						Phân phối PDF gốc ngoại tuyến ·{" "}
						{eligibility.offlineIssue
							? issues[eligibility.offlineIssue]
							: "Đã ghi nhận quyền phân phối."}
					</p>
					{eligibility.offlineTextIssue !== undefined && (
						<p>
							Phân phối văn bản trích xuất ngoại tuyến ·{" "}
							{eligibility.offlineTextIssue
								? issues[eligibility.offlineTextIssue]
								: "Đã ghi nhận quyền phân phối."}
						</p>
					)}
				</div>
			)}
			{!editing ? (
				<button
					type="button"
					className={SOURCE_BUTTON}
					disabled={busy}
					onClick={() => setEditing(true)}
				>
					Cập nhật quyền sử dụng
				</button>
			) : (
				<form onSubmit={submit} className="grid gap-3">
					{!sourceVerified && (
						<label>
							<input type="checkbox" name="confirmSource" required={granted} /> Đã xác minh nguồn
							của đúng phiên bản PDF này
						</label>
					)}
					<label>
						Quyết định sử dụng
						<select
							className={SOURCE_INPUT}
							value={status}
							onChange={(event) => {
								const next = event.target.value;
								if (next === "PERMITTED" || next === "RESTRICTED" || next === "REVIEW_REQUIRED")
									setStatus(next);
							}}
						>
							<option value="REVIEW_REQUIRED">Đang xác minh quyền</option>
							<option value="PERMITTED">Cho phép theo phạm vi đã xác minh</option>
							<option value="RESTRICTED">Hạn chế sử dụng</option>
						</select>
					</label>
					{granted && (
						<fieldset className="grid gap-1">
							<legend className="font-semibold">Phạm vi được phép</legend>
							<label>
								<input
									name="internal"
									type="checkbox"
									defaultChecked={version.rights.internalRagUseAllowed}
								/>{" "}
								Xử lý nội bộ và trả lời từ tài liệu bằng AI
							</label>
							{allowsAdaptation && (
								<>
									<label>
										<input
											name="offline"
											type="checkbox"
											defaultChecked={version.rights.offlineRedistributionAllowed}
										/>{" "}
										Phân phối toàn bộ tài liệu ngoại tuyến
									</label>
									<label>
										<input
											type="checkbox"
											name="offlineText"
											defaultChecked={version.rights.offlineTextRedistributionAllowed}
										/>{" "}
										Phân phối văn bản trích xuất ngoại tuyến
									</label>
									<label>
										<input
											name="translation"
											type="checkbox"
											defaultChecked={version.rights.translationAllowed}
										/>{" "}
										Dịch hoặc chuyển thể tài liệu
									</label>
								</>
							)}
						</fieldset>
					)}
					<label>
						Giấy phép
						<input
							className={SOURCE_INPUT}
							name="licenseType"
							required={granted}
							minLength={2}
							maxLength={250}
							defaultValue={version.metadata.licenseType}
						/>
					</label>
					<label>
						Đường dẫn giấy phép
						<input
							className={SOURCE_INPUT}
							type="url"
							name="licenseUrl"
							maxLength={2000}
							defaultValue={version.metadata.licenseUrl}
						/>
					</label>
					<label>
						Thông tin ghi công
						<input
							className={SOURCE_INPUT}
							name="attribution"
							required={granted}
							minLength={3}
							maxLength={2000}
							defaultValue={version.metadata.attribution}
						/>
					</label>
					<label>
						Minh chứng và giới hạn sử dụng
						<textarea
							className={SOURCE_INPUT}
							name="evidence"
							required
							minLength={10}
							maxLength={5000}
							defaultValue={version.rights.evidence || version.metadata.permissionEvidence}
						/>
					</label>
					<div className="flex gap-2">
						<button type="submit" className={SOURCE_BUTTON} disabled={busy}>
							Lưu quyền sử dụng
						</button>
						<button
							type="button"
							className={SOURCE_BUTTON}
							disabled={busy}
							onClick={() => setEditing(false)}
						>
							Hủy
						</button>
					</div>
				</form>
			)}
		</section>
	);
}
