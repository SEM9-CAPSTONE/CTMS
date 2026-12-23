import { Ban, ShieldAlert } from "lucide-react";
import type { SpatialIncident } from "../../route-safety/types";
import { IncidentReferencePanel, safeReferenceUrl } from "./IncidentReferencePanel";

type Finding = {
	sourceUrl: string;
	sourceDomain: string;
	sourcePublishedDate?: string | null;
	status: "SEARCH_LEAD" | "DOCUMENTED";
	scope?: string | null;
	matchesQueryScope?: boolean;
	restriction?: string;
	restrictionKind?: "TOURISM" | null;
	activities: ("PEDESTRIAN" | "TOURISM" | "TRAFFIC")[];
	authority?: string | null;
	effectiveFrom?: string | null;
	effectiveUntil?: string | null;
	reportedRestrictions?: ReportedRestriction[];
};
type ReportedRestriction = {
	scope: string;
	matchedName?: string;
	restriction: string;
	activities: string[];
	effectiveFrom?: string | null;
	effectiveUntil?: string | null;
	effectiveFromLabel?: string;
	effectiveUntilLabel?: string;
};
export type AccessDiscoveryReport = {
	accessReviewToken?: string;
	status: "COMPLETE" | "PARTIAL" | "UNAVAILABLE" | "DISABLED" | "EMPTY";
	findings: Finding[];
	mappedRestrictions: (SpatialIncident & {
		authority?: string;
		effectiveFrom?: string;
		effectiveUntil?: string | null;
	})[];
};

const activityNames = {
	PEDESTRIAN: "Đi bộ, vào rừng",
	TOURISM: "Tham quan, tổ chức tour",
	TRAFFIC: "Giao thông",
	SELF_GUIDED_TREK: "Trekking tự phát",
	UNAUTHORIZED_TOUR: "Tour tự phát hoặc chưa được cấp phép",
	TOUR_OPERATION: "Tổ chức tham quan, đón khách",
	VISIT: "Tham quan",
	TREKKING: "Đi bộ, trekking",
	MOTOR_VEHICLES: "Xe cơ giới",
	MOTORBIKES: "Xe máy",
	CARS: "Ô tô",
	FOREST_ACCESS: "Vào rừng",
	ENTRY: "Tiếp cận khu vực",
};
const namedActivities = (activities: string[]) =>
	activities
		.map((code) => activityNames[code as keyof typeof activityNames])
		.filter(Boolean)
		.join(", ");
function dateLabel(value?: string | null) {
	return value?.slice(0, 10).split("-").reverse().join("/");
}
function restrictionLabel(restriction?: string) {
	switch (restriction) {
		case "OUTSIDE_AUTHORIZED_TOURISM":
			return "Ngoài phạm vi được phép tổ chức tham quan";
		case "SUSPENDED":
			return "Tạm dừng";
		case "ADVISORY":
			return "Khuyến cáo tránh tiếp cận";
		case "CLOSED":
			return "Đóng cửa hoặc đóng đường";
		case "PROHIBITED":
			return "Cấm hoạt động được nêu";
		case "CONDITIONAL":
			return "Cần đáp ứng điều kiện tiếp cận";
		default:
			return "Hạn chế tiếp cận";
	}
}
function EffectPeriod({ from, until }: { from?: string; until?: string }) {
	return (
		<p>
			<strong>Hiệu lực:</strong>{" "}
			{from && until
				? `Từ ${from} đến ${until}`
				: from
					? `Từ ${from}`
					: until
						? `Đến ${until}`
						: "Nguồn chưa nêu thời gian áp dụng"}
		</p>
	);
}
function SourceLink({
	url,
	publisher,
	date,
}: { url: string; publisher?: string; date?: string | null }) {
	const href = safeReferenceUrl(url);
	if (!href) return null;
	return (
		<p className="text-sm">
			<a
				href={href}
				target="_blank"
				rel="noopener noreferrer"
				className="font-semibold text-emerald-900 underline"
			>
				{publisher || "Mở văn bản nguồn"}
			</a>
			{date && <span className="text-slate-600"> · Đăng ngày {dateLabel(date)}</span>}
		</p>
	);
}

export function AccessDiscoveryNotice({
	report,
	unlocated = false,
	showReferences = true,
}: { report: AccessDiscoveryReport; unlocated?: boolean; showReferences?: boolean }) {
	if (report.status === "DISABLED" || report.status === "EMPTY") return null;
	if (
		report.status === "UNAVAILABLE" &&
		!report.findings.length &&
		!report.mappedRestrictions.length
	)
		return null;
	const documented = report.findings.filter((finding) => finding.status === "DOCUMENTED");
	const reported = report.findings.flatMap((source) =>
		(source.reportedRestrictions ?? [])
			.filter(
				(claim) =>
					source.status !== "DOCUMENTED" ||
					source.scope !== claim.scope ||
					source.restriction !== claim.restriction
			)
			.map((claim) => ({ source, claim }))
	);
	const hasDocumentedRestriction = documented.length > 0 || report.mappedRestrictions.length > 0;
	const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
		new Date()
	);
	const isProhibition = (finding: Finding) =>
		unlocated &&
		finding.matchesQueryScope &&
		finding.authority &&
		["CLOSED", "PROHIBITED"].includes(finding.restriction ?? "") &&
		(finding.effectiveFrom || finding.effectiveUntil) &&
		(!finding.effectiveFrom || finding.effectiveFrom <= today) &&
		(!finding.effectiveUntil || finding.effectiveUntil >= today);
	const sources = [
		...report.findings,
		...report.mappedRestrictions.flatMap((restriction) => {
			try {
				return [
					{
						sourceUrl: restriction.sourceUrl,
						sourceDomain: new URL(restriction.sourceUrl).hostname,
					},
				];
			} catch {
				return [];
			}
		}),
	];
	const references = showReferences && sources.length > 0 && (
		<details className="text-emerald-900">
			<summary className="cursor-pointer font-semibold">Xem nguồn tham khảo</summary>
			<div className="mt-2">
				<IncidentReferencePanel sources={sources} />
			</div>
		</details>
	);
	if (!hasDocumentedRestriction && !reported.length && sources.length > 0) {
		if (!references) return null;
		return (
			<div className="grid gap-2 text-sm text-slate-600">
				{unlocated && (
					<p>Chưa đủ thông tin để xác định hạn chế áp dụng cho kết quả tìm kiếm này.</p>
				)}
				{references}
			</div>
		);
	}
	return (
		<section className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-slate-800">
			<h2 className="flex items-center gap-2 font-bold text-amber-950">
				<ShieldAlert size={18} aria-hidden="true" />{" "}
				{hasDocumentedRestriction
					? "Hạn chế tiếp cận"
					: reported.length
						? "Nguồn tin về hạn chế tiếp cận"
						: "Tra cứu quyền tiếp cận"}
			</h2>
			{report.mappedRestrictions.map((restriction) => (
				<div key={restriction.id} className="grid gap-1 rounded-lg bg-white p-3">
					<strong className="flex items-center gap-2 text-red-800">
						<Ban size={16} aria-hidden="true" />
						{restriction.effect === "BLOCKED"
							? "Quyết định cấm đã xác minh"
							: "Quyết định hạn chế đã xác minh"}
					</strong>
					<p>{restriction.reason}</p>
					<p>
						{restriction.locationLabel} · {restriction.authority}
					</p>
					<p>
						Hiệu lực từ {dateLabel(restriction.effectiveFrom)}
						{restriction.effectiveUntil ? ` đến ${dateLabel(restriction.effectiveUntil)}` : ""}.
					</p>
				</div>
			))}
			{documented.map((finding) => (
				<div
					key={finding.sourceUrl}
					className={
						isProhibition(finding)
							? "grid gap-1 rounded-lg border border-red-200 bg-red-50 p-3"
							: "grid gap-1 rounded-lg bg-white p-3"
					}
				>
					<strong>
						{isProhibition(finding) && finding.restrictionKind === "TOURISM"
							? "Cấm hoạt động du lịch theo văn bản"
							: `${restrictionLabel(finding.restriction)} theo văn bản`}
					</strong>
					<p>Phạm vi được nêu: {finding.scope}</p>
					{finding.activities.length > 0 && <p>Hoạt động: {namedActivities(finding.activities)}</p>}
					{finding.authority && <p>Cơ quan ban hành: {finding.authority}</p>}
					<EffectPeriod
						from={dateLabel(finding.effectiveFrom)}
						until={dateLabel(finding.effectiveUntil)}
					/>
					<SourceLink
						url={finding.sourceUrl}
						publisher={finding.sourceDomain}
						date={finding.sourcePublishedDate}
					/>
				</div>
			))}
			{reported.map(({ source, claim }, index) => (
				<article
					key={`${source.sourceUrl}:${index}`}
					className="grid gap-1 rounded-lg border border-amber-100 bg-white p-3"
				>
					<h3 className="font-bold text-amber-950">
						{restrictionLabel(claim.restriction)} ·{" "}
						{claim.matchedName ? `${claim.matchedName} (${claim.scope})` : claim.scope}
					</h3>
					<p>
						<strong>Phạm vi theo nguồn:</strong> {claim.scope}
					</p>
					<p>
						<strong>Hoạt động:</strong>{" "}
						{namedActivities(claim.activities) || "Nguồn chưa nêu cụ thể"}
					</p>
					<EffectPeriod
						from={claim.effectiveFromLabel ?? dateLabel(claim.effectiveFrom)}
						until={claim.effectiveUntilLabel ?? dateLabel(claim.effectiveUntil)}
					/>
					<SourceLink
						url={source.sourceUrl}
						publisher={source.sourceDomain}
						date={source.sourcePublishedDate}
					/>
				</article>
			))}
			{reported.length > 0 && (
				<p className="text-slate-600">
					Các thẻ trên ghi nhận nội dung theo nguồn. Hãy đối chiếu với thông báo của đơn vị quản lý
					trước khi tổ chức chuyến.
				</p>
			)}
			{sources.length > 0 ? (
				showReferences &&
				!reported.length && (
					<p>Xem nguồn để đối chiếu hoạt động, phạm vi và thời gian áp dụng cho tuyến dự kiến.</p>
				)
			) : (
				<p>
					{report.status === "COMPLETE"
						? "Chưa có thông tin về quyền tiếp cận. Hãy hỏi đơn vị quản lý khu vực trước khi tổ chức chuyến."
						: "Tra cứu chưa hoàn tất. Hãy hỏi đơn vị quản lý khu vực trước khi tổ chức chuyến."}
				</p>
			)}
			{references}
		</section>
	);
}
