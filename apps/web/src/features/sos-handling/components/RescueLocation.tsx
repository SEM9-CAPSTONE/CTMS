import { ExternalLink, MapPin } from "lucide-react";
import type { SosLocation } from "../types";

/** Beyond this the pin can be far enough off to mislead rescuers. */
const POOR_ACCURACY_METERS = 100;

const formatDistance = (meters: number) =>
	meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;

export function RescueLocation({
	location,
	fromPorter,
}: {
	location: SosLocation | null;
	fromPorter: boolean;
}) {
	const accuracy = location?.accuracyMeters ?? null;
	return (
		<div className="rounded-2xl border border-[#dfe8df] p-3">
			<div className="flex items-center justify-between">
				<div className="flex items-center gap-2 text-xs font-semibold text-[#627769]">
					<MapPin className="size-4 text-rose-600" />
					<span>{fromPorter ? "Vị trí của Porter" : "Vị trí tọa độ"}</span>
				</div>
				{location && (
					<a
						href={`https://www.google.com/maps?q=${location.latitude},${location.longitude}`}
						target="_blank"
						rel="noreferrer"
						className="inline-flex items-center gap-1 text-xs font-bold text-[#164027] hover:underline"
					>
						<span>Xem bản đồ</span>
						<ExternalLink className="size-3" />
					</a>
				)}
			</div>
			<p className="mt-1 font-mono text-xs font-semibold">
				{location
					? `${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)}`
					: "Chưa ghi nhận tọa độ GPS"}
			</p>
			{location?.capturedAt && (
				<p className="mt-1 text-[11px] text-[#627769]">
					Ghi nhận lúc {new Date(location.capturedAt).toLocaleString("vi-VN")}
				</p>
			)}
			{accuracy !== null && accuracy > POOR_ACCURACY_METERS && (
				<p className="mt-1 text-xs font-semibold text-amber-800">
					Vị trí chỉ là ước lượng, có thể lệch tới {formatDistance(accuracy)}. Hãy hỏi lại Porter
					trước khi cử người đến.
				</p>
			)}
		</div>
	);
}
