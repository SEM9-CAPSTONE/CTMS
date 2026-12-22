import { Ban, ShieldAlert } from "lucide-react";
import type { SpatialIncident } from "../../route-safety/types";
import { IncidentReferencePanel } from "./IncidentReferencePanel";

type Finding = {
	sourceUrl: string;
	sourceDomain: string;
	sourcePublishedDate?: string | null;
	status: "SEARCH_LEAD" | "DOCUMENTED";
	scope?: string | null;
	restriction?: string;
	activities: ("PEDESTRIAN" | "TOURISM" | "TRAFFIC")[];
	authority?: string | null;
	effectiveFrom?: string | null;
	effectiveUntil?: string | null;
};
export type AccessDiscoveryReport = {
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
};
function dateLabel(value?: string | null) {
	return value?.slice(0, 10).split("-").reverse().join("/") || "Chưa xác định";
}

export function AccessDiscoveryNotice({ report }: { report: AccessDiscoveryReport }) {
	if (report.status === "DISABLED" || report.status === "EMPTY") return null;
	const documented = report.findings.filter((finding) => finding.status === "DOCUMENTED");
	const hasLeads = report.findings.some((finding) => finding.status === "SEARCH_LEAD");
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
	return (
		<section className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-slate-800">
			<h2 className="flex items-center gap-2 font-bold text-amber-950">
				<ShieldAlert size={18} aria-hidden="true" /> Hạn chế tiếp cận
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
				<div key={finding.sourceUrl} className="grid gap-1 rounded-lg bg-white p-3">
					<strong>
						Đã đối chiếu nội dung nguồn ·{" "}
						{finding.restriction === "CLOSED" || finding.restriction === "PROHIBITED"
							? "Có nội dung cấm hoặc đóng cửa"
							: "Có điều kiện tiếp cận"}
					</strong>
					<p>Phạm vi được nêu: {finding.scope}</p>
					<p>
						Hoạt động:{" "}
						{finding.activities.map((kind) => activityNames[kind]).join(", ") || "Chưa xác định"}
					</p>
					<p>Cơ quan ban hành: {finding.authority ?? "Chưa xác định"}</p>
					<p>
						Hiệu lực: {dateLabel(finding.effectiveFrom)}
						{finding.effectiveUntil ? ` đến ${dateLabel(finding.effectiveUntil)}` : ""}.
					</p>
					<p>Chưa đối chiếu phạm vi với tuyến đang vẽ.</p>
				</div>
			))}
			{hasLeads && <p>Có nguồn đề cập đến hạn chế. Chưa xác minh nội dung hoặc phạm vi áp dụng.</p>}
			{report.status !== "COMPLETE" ? (
				<p>Tra cứu hạn chế chưa đầy đủ. Chưa xác nhận quyền tiếp cận.</p>
			) : (
				!sources.length && <p>Chưa tìm thấy nguồn phù hợp. Quyền tiếp cận chưa được xác nhận.</p>
			)}
			{sources.length > 0 && <IncidentReferencePanel sources={sources} />}
		</section>
	);
}
