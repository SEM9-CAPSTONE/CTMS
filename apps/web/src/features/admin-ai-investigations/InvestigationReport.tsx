import { Button } from "../../shared/components";
import {
	confidenceLabels,
	formatInvestigationDate,
	investigationCategory,
	issueLabels,
	technicalLabels,
} from "./ai-investigations.display";
import type {
	InvestigationDetail,
	InvestigationIssue,
	InvestigationSource,
} from "./ai-investigations.types";

const sectionTitle = "text-base font-bold text-[#10221b]";
const muted = "text-sm text-[#54655a]";
const readableText = "whitespace-pre-wrap break-words text-sm text-[#10221b]";

function EvidenceLinks({
	ids,
	label,
	sources,
}: { ids: number[]; label: string; sources: InvestigationSource[] }) {
	if (!ids.length) return null;
	return (
		<p className={muted}>
			<span className="font-semibold">{label}</span>{" "}
			{ids.map((id, index) => {
				const source = sources.find((source) => source.evidenceId === id);
				return (
					<span key={id}>
						{index > 0 && ", "}
						{source?.status === "AVAILABLE" && source.reference ? (
							<a
								href={`#ai-investigation-source-${id}`}
								className="font-medium text-[#164027] underline"
							>
								{source.reference.title}
							</a>
						) : (
							<span>Nguồn {id} không còn truy cập được</span>
						)}
					</span>
				);
			})}
		</p>
	);
}

function IssueReasoning({
	issue,
	sources,
}: { issue: InvestigationIssue; sources: InvestigationSource[] }) {
	const reasoning = [
		["Mức độ chắc chắn", confidenceLabels[issue.confidence]],
		["Nguyên nhân có thể", issue.suspectedCause],
		["Điều còn chưa rõ", issue.uncertainty],
		["Thông tin cần bổ sung", issue.missingInformation.join(". ")],
		["Đề xuất của AI", issue.proposedRemediation],
	];
	return (
		<div className="mt-3 space-y-3 text-sm">
			<dl className="space-y-3">
				{reasoning.map(
					([label, value]) =>
						value && (
							<div key={label}>
								<dt className="font-semibold">{label}</dt>
								<dd className={readableText}>{value}</dd>
							</div>
						)
				)}
			</dl>
			<div className="space-y-2 empty:hidden">
				<EvidenceLinks
					ids={issue.supportingEvidence}
					label="Nguồn AI dùng để đối chiếu"
					sources={sources}
				/>
				<EvidenceLinks
					ids={issue.conflictingEvidence}
					label="Nguồn có thông tin khác"
					sources={sources}
				/>
			</div>
			{issue.regressionCases.length > 0 && (
				<div>
					<h5 className="font-semibold">Cách kiểm tra lại do AI đề xuất</h5>
					<ul className="space-y-2">
						{issue.regressionCases.map((test) => (
							<li key={`${test.scenario}:${test.expected}`} className={readableText}>
								<p>{test.scenario}</p>
								<p className={muted}>Kết quả mong đợi · {test.expected}</p>
							</li>
						))}
					</ul>
				</div>
			)}
		</div>
	);
}

export function InvestigationReport({
	detail,
	onGroupOpen,
}: { detail: InvestigationDetail; onGroupOpen: (id: string) => void }) {
	const issues =
		detail.reportRestricted || detail.processingStatus === "FAILED"
			? []
			: (detail.report?.issues ?? []);
	const findings = issues.filter((issue) => issue.classification !== "UNDETERMINED");
	const unconfirmed = issues.filter((issue) => issue.classification === "UNDETERMINED");
	const unconfirmedNotes = [...new Set(unconfirmed.map(({ observation }) => observation.trim()))];
	const unconfirmedSources = [
		...new Set(
			unconfirmed.flatMap(({ supportingEvidence, conflictingEvidence }) => [
				...supportingEvidence,
				...conflictingEvidence,
			])
		),
	];
	const unsafe = investigationCategory(detail) === "UNSAFE";
	const needsReview = !detail.closedAt && detail.reviewStatus !== "actioned";
	const relatedGroups = detail.reportRestricted
		? []
		: detail.groups.filter((group) => group.caseCount > 1);
	const unavailableReason = detail.reportRestricted
		? "Không thể hiển thị báo cáo vì nguồn dùng để phân tích không còn quyền truy cập."
		: detail.evidenceRemovedAt
			? "Báo cáo đã được dọn cùng bằng chứng theo chính sách lưu giữ."
			: detail.processingStatus === "FAILED"
				? "Phân tích tự động thất bại. Bạn vẫn có thể xem câu trả lời và phản hồi đã lưu."
				: "Chưa có kết quả phân tích tự động.";
	return (
		<section className="space-y-3">
			<h3 className={sectionTitle}>Kết quả phân tích AI</h3>
			<div className="space-y-1">
				<p className={readableText}>
					{unsafe
						? "Người dùng báo rằng câu trả lời có thể không an toàn."
						: "Người dùng đánh giá câu trả lời không hữu ích."}
				</p>
				{issues.length === 0 ? (
					<p className={muted}>{unavailableReason}</p>
				) : (
					<p className="text-sm font-semibold text-foreground">
						{findings.length === 0 ? "Chưa đủ căn cứ kết luận" : "Có điểm cần xác minh"}
					</p>
				)}
			</div>
			{needsReview && detail.evidence && (
				<div className="space-y-1 border-l-2 border-primary/40 pl-3">
					<h4 className="text-sm font-semibold text-foreground">Việc cần kiểm tra</h4>
					<p className={readableText}>
						{unsafe
							? "Đọc lại câu trả lời và lý do báo cáo nếu có. Xác định đoạn nào có thể khiến người đọc làm theo lời khuyên không an toàn."
							: "Đối chiếu câu hỏi với câu trả lời. Xác định thông tin người dùng cần mà câu trả lời còn thiếu hoặc chưa nói rõ."}
					</p>
					<a
						href="#ai-investigation-feedback"
						className="text-sm font-medium text-primary underline"
					>
						Xem câu hỏi và câu trả lời
					</a>
				</div>
			)}
			{detail.observations.unmatchedCitation && (
				<p className={readableText}>
					Câu trả lời có trích dẫn một nguồn nằm ngoài danh sách nguồn hệ thống đã tìm cho câu hỏi
					này.
				</p>
			)}
			{findings.length > 0 && (
				<ul className="divide-y divide-border border-y border-border">
					{findings.map((issue, index) => (
						<li key={`${issue.classification}:${index}`} className="space-y-2 py-3">
							<h4 className="text-sm font-semibold text-foreground">
								{issueLabels[issue.classification]}
							</h4>
							<p className={readableText}>{issue.observation}</p>
							<details className="text-sm">
								<summary className="cursor-pointer font-semibold text-primary">
									Xem lập luận của AI
								</summary>
								<IssueReasoning issue={issue} sources={detail.sources} />
							</details>
						</li>
					))}
				</ul>
			)}
			{unconfirmedNotes.length > 0 && (
				<details className="text-sm">
					<summary className="cursor-pointer font-semibold text-primary">
						Xem nhận định chưa đủ căn cứ
					</summary>
					<ul className="my-2 list-disc space-y-2 pl-5">
						{unconfirmedNotes.map((note) => (
							<li key={note} className={readableText}>
								{note}
							</li>
						))}
					</ul>
					<EvidenceLinks
						ids={unconfirmedSources}
						label="Nguồn AI đã xem"
						sources={detail.sources}
					/>
				</details>
			)}
			{relatedGroups.length > 0 && (
				<div>
					<h4 className="mb-2 text-sm font-semibold text-foreground">Hồ sơ có vấn đề tương tự</h4>
					<div className="flex flex-wrap gap-2">
						{relatedGroups.map((group) => (
							<Button
								key={`${group.id}:${group.issueIndex}`}
								variant="secondary"
								size="sm"
								onClick={() => onGroupOpen(group.id)}
							>
								{issueLabels[group.classification]} · {group.caseCount} hồ sơ
							</Button>
						))}
					</div>
				</div>
			)}
		</section>
	);
}

export function InvestigationFeedback({ detail }: { detail: InvestigationDetail }) {
	const { evidence, evidenceRemovedAt, reason } = detail;
	return (
		<section id="ai-investigation-feedback" className="scroll-mt-16 space-y-3">
			<h3 className={sectionTitle}>Nội dung phản hồi</h3>
			<dl className="space-y-3 rounded-xl bg-[#f4f7f2] p-3">
				{evidence ? (
					<>
						<div>
							<dt className="text-sm font-semibold">Câu hỏi</dt>
							<dd className={readableText}>
								{evidence.question || "Không có câu hỏi trong bản ghi."}
							</dd>
						</div>
						<div>
							<dt className="text-sm font-semibold">Câu trả lời</dt>
							<dd className={readableText}>
								{evidence.answer || "Không có câu trả lời trong bản ghi."}
							</dd>
						</div>
						<div>
							<dt className="text-sm font-semibold">Ghi nhận bằng chứng</dt>
							<dd className={muted}>
								{evidence.provenance === "CLIENT_REPORTED"
									? "Do thiết bị gửi kèm phản hồi"
									: "Do hệ thống ghi nhận"}
							</dd>
						</div>
					</>
				) : (
					<div>
						<dt className="sr-only">Tình trạng bằng chứng</dt>
						<dd className={muted}>
							{evidenceRemovedAt
								? `Bằng chứng đã được dọn theo chính sách lưu giữ vào ${formatInvestigationDate(evidenceRemovedAt)}.`
								: "Hồ sơ chưa có dữ liệu bằng chứng."}
						</dd>
					</div>
				)}
				{reason && (
					<div>
						<dt className="text-sm font-semibold">Lý do phản hồi</dt>
						<dd className={readableText}>{reason}</dd>
					</div>
				)}
			</dl>
		</section>
	);
}

export function InvestigationEvidence({ detail }: { detail: InvestigationDetail }) {
	const { sources } = detail;
	return (
		<section className="space-y-3">
			<h3 className={sectionTitle}>Nguồn và bằng chứng</h3>
			{sources.length === 0 ? (
				<p className={muted}>Không có thông tin nguồn trong hồ sơ.</p>
			) : (
				<ul className="divide-y divide-[#e0ebe0]">
					{sources.map(({ evidenceId, cited, status, reference }) => (
						<li
							key={evidenceId}
							id={`ai-investigation-source-${evidenceId}`}
							className="scroll-mt-16 space-y-1 py-2"
						>
							<p className={readableText}>
								Nguồn {evidenceId} ·{" "}
								{status === "AVAILABLE" && reference ? reference.title : "Không còn truy cập được"}
							</p>
							<p className={muted}>
								{cited ? "Đã trích dẫn" : "Đã truy xuất"}
								{status === "AVAILABLE" &&
									reference &&
									` · Phiên bản ${reference.version} · Trang ${[...new Set(reference.locations.map(({ page }) => page))].join(", ")}`}
							</p>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

const historyLabels: Record<string, string> = {
	AI_INVESTIGATION_START_REVIEW: "Bắt đầu xem xét",
	AI_INVESTIGATION_HANDOFF: "Bàn giao kỹ thuật",
	AI_INVESTIGATION_RESOLVE: "Xác nhận kết quả xử lý",
};

export function InvestigationHistory({ detail }: { detail: InvestigationDetail }) {
	return (
		<section className="space-y-3">
			<h3 className={sectionTitle}>Lịch sử xử lý</h3>
			{detail.history.length === 0 && <p className={muted}>Chưa ghi nhận thao tác xử lý.</p>}
			<ol className="space-y-3 border-l border-[#dfe8df] pl-4">
				{[...detail.history].reverse().map((entry) => (
					<li
						key={entry.version}
						className="relative space-y-1 before:absolute before:top-1.5 before:-left-[1.28rem] before:size-2 before:rounded-full before:bg-[#2d5a27]"
					>
						<h4 className="text-sm font-semibold text-[#10221b]">
							{historyLabels[entry.action] ?? "Cập nhật hồ sơ"}
						</h4>
						<p className={muted}>
							{entry.actorName || "Không rõ người thực hiện"} ·{" "}
							<time dateTime={entry.at}>{formatInvestigationDate(entry.at)}</time>
						</p>
						{entry.action === "AI_INVESTIGATION_RESOLVE" && (
							<p className={readableText}>{technicalLabels[entry.technicalStatus][0]}</p>
						)}
						{entry.reference && <p className={readableText}>Tham chiếu · {entry.reference}</p>}
						{entry.verification && <p className={readableText}>{entry.verification}</p>}
						{entry.resolutionNote && <p className={readableText}>{entry.resolutionNote}</p>}
					</li>
				))}
			</ol>
		</section>
	);
}
