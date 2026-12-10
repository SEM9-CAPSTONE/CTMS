import { ExternalLink, MapPin } from "lucide-react";
import { Button } from "../../../shared/components/Button";
import { StatusBadge } from "../../../shared/components/StatusBadge";
import { incidentCategoryLabels, incidentSeverityLabels } from "../../trip-incidents/constants";
import { useMembersAwaitingRescue } from "../hooks/useMembersAwaitingRescue";
import type { MemberAwaitingRescue } from "../types";

/** Beyond this the pin can be far enough off to mislead rescuers. */
const POOR_ACCURACY_METERS = 100;

const formatDistance = (meters: number) =>
	meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;

function RescueLocation({ location }: { location: MemberAwaitingRescue["location"] }) {
	if (!location) {
		return (
			<p className="text-xs text-[#627769]">Chưa có tọa độ. Hãy liên hệ Porter để hỏi vị trí.</p>
		);
	}
	const { latitude, longitude, accuracyMeters, capturedAt } = location;
	const poor = accuracyMeters !== null && accuracyMeters > POOR_ACCURACY_METERS;
	return (
		<div className="space-y-1">
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
				<span className="inline-flex items-center gap-1 font-mono font-semibold text-[#10221b]">
					<MapPin aria-hidden="true" className="size-4 text-rose-600" />
					{latitude.toFixed(6)}, {longitude.toFixed(6)}
				</span>
				<a
					href={`https://www.google.com/maps?q=${latitude},${longitude}`}
					target="_blank"
					rel="noreferrer"
					className="inline-flex items-center gap-1 font-bold text-[#164027] hover:underline"
				>
					<span>Xem bản đồ</span>
					<ExternalLink aria-hidden="true" className="size-3" />
				</a>
			</div>
			<p className="text-[11px] text-[#627769]">
				Vị trí của Porter lúc {new Date(capturedAt).toLocaleString("vi-VN")}
			</p>
			{poor && (
				<p className="text-xs font-semibold text-amber-800">
					Vị trí chỉ là ước lượng, có thể lệch tới {formatDistance(accuracyMeters)}. Hãy hỏi lại
					Porter trước khi cử người đến.
				</p>
			)}
		</div>
	);
}

/** Injured or ill members waiting for rescue, reported by Porters (BR-500). */
export function MembersAwaitingRescue() {
	const query = useMembersAwaitingRescue();
	const members = query.data ?? [];

	if (query.isError && !query.data) {
		return (
			<div
				role="alert"
				className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900"
			>
				<span>Chưa tải được danh sách thành viên chờ cứu trợ.</span>
				<Button size="sm" variant="outline" onClick={() => void query.refetch()}>
					Thử lại
				</Button>
			</div>
		);
	}
	if (members.length === 0) return null;

	return (
		<section
			aria-labelledby="awaiting-rescue-title"
			className="space-y-3 rounded-2xl border border-red-200 bg-red-50/60 p-4"
		>
			<h2 id="awaiting-rescue-title" className="text-base font-bold text-red-800">
				Thành viên đang chờ cứu trợ ({members.length})
			</h2>
			<ul className="grid gap-3 lg:grid-cols-2">
				{members.map((member) => (
					<li
						key={member.id}
						className="space-y-2 rounded-2xl border border-[#dfe8df] bg-white p-4 text-sm"
					>
						<div className="flex flex-wrap items-center gap-2">
							<p className="font-bold text-[#10221b]">
								{member.memberName ?? "Thành viên đi cùng đoàn"}
							</p>
							<StatusBadge tone="danger">
								{incidentCategoryLabels[member.category]} ·{" "}
								{incidentSeverityLabels[member.severity]}
							</StatusBadge>
						</div>
						<p className="text-xs text-[#627769]">
							{member.tripTitle} · chờ từ {new Date(member.stoppedAt).toLocaleString("vi-VN")}
							{member.reportedByName ? ` · Porter ${member.reportedByName} báo` : ""}
						</p>
						<p className="whitespace-pre-wrap text-[#33463a]">{member.description}</p>
						<RescueLocation location={member.location} />
						<a
							href={`/trips/${encodeURIComponent(member.tripId)}`}
							className="inline-block text-xs font-bold text-[#164027] hover:underline"
						>
							Mở chuyến đi
						</a>
					</li>
				))}
			</ul>
		</section>
	);
}
