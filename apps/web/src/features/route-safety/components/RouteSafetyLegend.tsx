import { Ban, Loader2, RefreshCw } from "lucide-react";
import {
	HAZARD_MARKER_COLOR,
	SAFETY_COLORS,
	WATER_COLOR,
	isDisplayableFeature,
	isMutedFeature,
} from "../map-symbols";
import { safetyText as t } from "../messages";
import type { LiveSafetySource, RouteSafetyResult } from "../types";
import { SafetySymbol } from "./SafetySymbol";

export interface SafetyLegendProps {
	data?: RouteSafetyResult;
	sources?: LiveSafetySource[];
	loading: boolean;
	error: boolean;
	valid: boolean;
	onRetry: () => void;
	showAccessRestriction?: boolean;
}
export function RouteSafetyLegend({
	data,
	sources,
	loading,
	error,
	valid,
	onRetry,
	showAccessRestriction,
}: SafetyLegendProps) {
	const features = data?.features.features.filter(isDisplayableFeature) ?? [];
	const nchmf = sources?.find((source) => source.source === "NCHMF") ?? data?.liveSource;
	return (
		<section
			data-safety-ui
			aria-label="Chú giải bản đồ"
			className="absolute right-3 bottom-3 z-20 w-56 max-w-[calc(100%-1.5rem)] rounded-lg border border-slate-200 bg-white/95 p-3 text-[11px] text-slate-800 shadow-md"
		>
			{data?.accessDecisions?.length ? (
				<div role="alert" className="max-h-32 overflow-auto font-semibold text-red-800">
					<p>
						{data.accessDecisions.some((d) => d.effect !== "WARN_ONLY")
							? "Chưa thể gửi duyệt tuyến này"
							: "Thông tin khu vực"}
					</p>
					{data.accessDecisions.map((d) => (
						<p key={d.revision}>
							{d.effect === "WARN_ONLY"
								? "Lưu ý"
								: d.effect === "BLOCKED"
									? "Cấm đi qua"
									: d.effect === "RESTRICTED"
										? "Có điều kiện"
										: "Chờ xác minh"}{" "}
							· {d.reason}
						</p>
					))}
				</div>
			) : null}
			{data?.eligibility?.findings
				?.filter((f) => ["COMMERCIAL_CONFIRMED", "COMMERCIAL_DISCOVERY_HOLD"].includes(f.code))
				.map((f) => (
					<p className="text-amber-900" key={f.code + f.ref}>
						Hạn chế tổ chức chuyến: {f.message}
					</p>
				))}
			<div className="flex items-center justify-between gap-2">
				<h3 className="text-xs font-extrabold uppercase tracking-wide">Chú giải</h3>
				<button
					type="button"
					aria-label={t.retry}
					title={error ? "Không tải được dữ liệu. Kiểm tra lại" : t.retry}
					onClick={onRetry}
					disabled={!valid || loading}
					className="rounded p-1 hover:bg-slate-100 disabled:opacity-40"
				>
					{loading ? (
						<Loader2 className="size-3.5 animate-spin" />
					) : (
						<RefreshCw className="size-3.5" />
					)}
				</button>
			</div>
			{valid && (nchmf?.status === "UNAVAILABLE" || nchmf?.status === "PARTIAL") && (
				<output className="mt-1 block text-amber-800">
					{nchmf.status === "UNAVAILABLE"
						? "Chưa tải được vùng cảnh báo NCHMF."
						: "Dữ liệu cảnh báo NCHMF chưa đầy đủ."}
				</output>
			)}
			<div className="mt-1 flex items-center gap-2">
				<SafetySymbol kind="hazard" color={HAZARD_MARKER_COLOR} outlined={false} />
				<span>Điểm nguy hiểm</span>
				<SafetySymbol kind="water" color={WATER_COLOR} />
				<span>Nguồn nước</span>
			</div>
			<p className="mt-1 font-semibold">Vùng nguy hiểm</p>
			<div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
				{(["LOW", "MEDIUM", "HIGH", "VERY_HIGH"] as const)
					.filter(
						(level) =>
							level !== "LOW" || features.some((feature) => feature.properties.severity === "LOW")
					)
					.map((level) => (
						<span key={level} className="flex items-center gap-1">
							<i
								className="size-2.5 rounded-sm border border-black/10"
								style={{ backgroundColor: SAFETY_COLORS[level] }}
							/>
							{t.severity[level]}
						</span>
					))}
			</div>
			{showAccessRestriction && (
				<p className="mt-2 flex items-center gap-2 font-semibold text-violet-800">
					<Ban size={16} aria-hidden="true" /> Cấm hoặc hạn chế tiếp cận
				</p>
			)}
			{features.some(isMutedFeature) && (
				<p className="mt-1 text-slate-500">Màu nhạt: cũ/chưa rõ hiệu lực</p>
			)}
		</section>
	);
}
