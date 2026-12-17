import { useEffect, useRef, useState } from "react";
import { httpClient } from "../../../core/api";
import type { RouteSafetyResult } from "../../route-safety/types";
import type { CreatedTrekkingRoute } from "../types";

type XY = [number, number];
export type DestinationView = {
	bbox?: [number, number, number, number];
	center: XY;
	edges?: XY[][];
	points?: { position: XY; name: string; start: boolean }[];
	line?: XY[];
	routeId?: string;
};
type Choice = {
	bbox?: DestinationView["bbox"];
	center?: XY;
	label: string;
	token: string;
	source: "MAP" | "CTMS";
};
type Option = Omit<CreatedTrekkingRoute, "status"> & {
	source?: "MAPTILER" | "OSM" | "CTMS" | "SURVEY";
	attribution?: string;
	assessment?: string;
	assessmentAvailable?: boolean;
	coverage?: RouteSafetyResult["coverage"] | "UNAVAILABLE";
	findings?: NonNullable<RouteSafetyResult["eligibility"]>["findings"];
	warnings?: NonNullable<RouteSafetyResult["eligibility"]>["findings"];
	accessDecisions?: Array<{ effect: string; reason: string; revision?: string }>;
	designStatus?: string;
	operationStatus?: string;
	ascent?: number;
	descent?: number;
	grade?: string;
	alternative?: boolean;
	structure?: boolean;
	ways?: number[];
	eligible: boolean;
	access: string;
	reason?: string;
};
function routeAlerts(route: Option) {
	return [
		...new Set(
			[
				...(route.warnings ?? []).map((f) => f.message),
				...(route.findings ?? [])
					.filter((f) => f.status === "WARNING" || f.status === "BLOCKED")
					.map((f) => f.message),
				...(route.accessDecisions ?? []).map((d) => d.reason),
			].filter(Boolean)
		),
	];
}
type Search = { items: Choice[]; provider?: string; state: string };
const missing = "Chưa đủ dữ liệu để nối các điểm trên tuyến.";
export function RoutePlanner({
	onUse,
	onView,
}: { onView?: (v?: DestinationView) => void; onUse: (item: Option) => void }) {
	const [text, setText] = useState("");
	const [locations, setLocations] = useState<Choice[]>([]);
	const [routes, setRoutes] = useState<Option[]>([]);
	const [selected, select] = useState<Option>();
	const [message, notify] = useState("");
	const view = useRef<DestinationView>();
	const current = useRef<AbortController>();
	const input = text.trim().normalize("NFC").replace(/\s+/g, " ");
	useEffect(() => {
		if (input.length < 3) return;
		const controller = new AbortController();
		current.current = controller;
		const { signal } = controller;
		const timeout = setTimeout(async () => {
			notify("Đang tìm địa điểm…");
			try {
				const result = await httpClient.post<Search>(
					"/trekking-routes/locations/resolve",
					{ query: input },
					{ signal }
				);
				if (signal.aborted) return;
				setLocations(result.items);
				notify(
					result.provider === "RATE_LIMITED"
						? "Dịch vụ bản đồ đang bận. Vui lòng thử lại sau."
						: result.state === "PROVIDER_UNAVAILABLE"
							? "Không kết nối được dịch vụ bản đồ. Bạn vẫn có thể tự vẽ tuyến."
							: result.items.length
								? result.provider && !["AVAILABLE", "EMPTY"].includes(result.provider)
									? "Tạm thời không khả dụng."
									: ""
								: "Không tìm thấy địa điểm phù hợp. Thử thêm tên xã hoặc tỉnh."
				);
			} catch {
				if (!signal.aborted) notify("Không thể tìm địa điểm lúc này. Vui lòng thử lại.");
			}
		}, 350);
		return () => {
			clearTimeout(timeout);
			controller.abort();
		};
	}, [input]);
	useEffect(() => () => current.current?.abort(), []);
	function clear() {
		current.current?.abort();
		view.current = undefined;
		onView?.();
		setRoutes([]);
		select(undefined);
		setLocations([]);
		notify("");
	}
	function preview(item: Option) {
		select(item);
		const coordinates = item.geometry.coordinates;
		if (coordinates.length < 2) return;
		onView?.({
			...view.current,
			center: view.current?.center ?? coordinates[0],
			line: coordinates,
			routeId: item.source === "CTMS" || !item.source ? item.id : undefined,
		});
	}
	async function discover(choice: Choice) {
		clear();
		const controller = new AbortController();
		current.current = controller;
		if (choice.center) {
			view.current = { center: choice.center, bbox: choice.bbox };
			onView?.(view.current);
		}
		notify("Đang tìm đường mòn, điểm xuất phát và kiểm tra các tuyến kết nối…");
		try {
			const result = await httpClient.post<{
				context?: DestinationView;
				items: Option[];
				discovery?: string;
				sources?: { maptiler?: string; maptilerDetails?: string };
			}>("/trekking-routes/suggestions", { token: choice.token }, { signal: controller.signal });
			if (controller.signal.aborted) return;
			const valid = result.items.filter((item) => item.eligible);
			setRoutes(result.items);
			if (choice.center) {
				view.current = { ...result.context, center: choice.center, bbox: choice.bbox };
				onView?.(view.current);
			}
			if (valid.length === 1) preview(valid[0]);
			const note: Record<string, string> = {
				OVERPASS_TIMEOUT:
					"Quá thời gian tải mạng đường mòn. Vị trí đã chọn vẫn được giữ trên bản đồ.",
				SPATIAL_ERROR: "Đã tải mạng đường nhưng chưa kiểm tra được vùng hạn chế.",
				SPATIAL_TIMEOUT: "Quá thời gian kiểm tra vùng hạn chế của tuyến.",
				OVERPASS_HTML: "Overpass trả về trang web thay vì dữ liệu đường mòn.",
				OVERPASS_GATEWAY: "Máy chủ Overpass tạm thời không phản hồi.",
				NO_START: "Có đường đi nhưng chưa xác định được lối vào.",
				NO_END: "Chưa xác định được đích đến trên mạng đường.",
				DISCONNECTED: "Không có đường đi bộ liên tục giữa các điểm đã tìm thấy.",
				NO_NETWORK: "Không tìm thấy đoạn đường đi bộ phù hợp trong vùng tìm kiếm.",
				RATE_LIMITED: "Nguồn đường mòn đang giới hạn lượt tìm. Vui lòng thử lại sau.",
				PROVIDER_UNAVAILABLE:
					"Không tải được mạng đường từ Overpass. Vị trí đã chọn vẫn được giữ trên bản đồ.",
				SOURCE_NOT_AUTHORIZED: "Chưa có nguồn đường mòn được cấp quyền sử dụng.",
				INCOMPLETE: "Dữ liệu đường mòn chưa đầy đủ.",
				NO_VALID_ALTERNATIVE: "Chưa tìm thấy đường thay thế phù hợp.",
			};
			notify(
				[
					choice.label,
					!result.items.length &&
						result.sources?.maptiler &&
						(result.sources.maptilerDetails?.includes("GEOCODING_")
							? "MapTiler chưa tải đủ các mốc trên đường."
							: result.sources.maptiler === "NO_START"
								? "MapTiler chưa xác định được lối vào."
								: result.sources.maptiler === "NO_END"
									? "MapTiler chưa xác định được đích đến."
									: result.sources.maptiler === "ENDPOINT_MISMATCH"
										? "Lộ trình đi bộ lệch khỏi điểm đã tìm thấy."
										: "Chưa có lộ trình đi bộ phù hợp từ MapTiler."),
					note[result.discovery ?? ""] || (!result.items.length ? missing : ""),
				]
					.filter(Boolean)
					.join(" ")
			);
		} catch {
			if (!controller.signal.aborted)
				notify("Không thể tải tuyến. Bản đồ vẫn giữ địa điểm đã chọn.");
		}
	}
	return (
		<section className="relative z-30 rounded-2xl border border-emerald-200 bg-white p-5 text-sm">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<label htmlFor="trek-location" className="font-bold">
					Tìm cung trekking hoặc địa điểm
				</label>
			</div>
			<input
				id="trek-location"
				className="my-2 w-full rounded-xl border p-3"
				placeholder="Nhập tên cung, địa danh hoặc địa chỉ"
				maxLength={120}
				value={text}
				onKeyDown={(e) => {
					if (e.key === "Enter") e.preventDefault();
				}}
				onChange={(e) => {
					if (input !== e.target.value.trim().normalize("NFC").replace(/\s+/g, " ")) clear();
					setText(e.target.value);
				}}
			/>
			<p aria-live="polite">{message}</p>
			<div className="absolute inset-x-0 top-full max-h-72 overflow-auto rounded-xl bg-white shadow-lg">
				{(["MAP", "CTMS"] as const).map(
					(group) =>
						locations.some((l) => l.source === group) && (
							<div className="p-3" key={group}>
								<strong>{group === "CTMS" ? "Tạo biến thể từ tuyến của bạn" : "Địa điểm"}</strong>
								{locations
									.filter((l) => l.source === group)
									.map((c) => (
										<button
											type="button"
											data-source={c.source}
											key={c.token}
											className="block w-full border-b py-3 text-left hover:bg-emerald-50"
											onClick={() => discover(c)}
										>
											{c.label} {c.source === "CTMS" && "· Tuyến của bạn"}
										</button>
									))}
							</div>
						)
				)}
			</div>
			{view.current && (
				<div className="flex flex-wrap gap-2">
					{view.current.points?.slice(0, 8).map((pt) => (
						<button
							key={JSON.stringify([pt.name, pt.position, pt.start])}
							type="button"
							className="underline"
							onClick={() => onView?.({ ...view.current, center: pt.position })}
						>
							{pt.start ? "Lối vào" : "Điểm đến"} · {pt.name}
						</button>
					))}
				</div>
			)}
			{routes.map((r) => {
				const alerts = routeAlerts(r);
				return (
					<button
						data-source={r.source}
						key={r.id}
						type="button"
						data-restricted={!r.eligible}
						aria-pressed={selected === r}
						className="mt-2 block w-full rounded-lg border p-3 text-left aria-pressed:bg-emerald-50 data-[restricted=true]:text-amber-900"
						onClick={() => preview(r)}
					>
						{r.source === "MAPTILER" && (
							<span className="block text-xs">MapTiler · Lộ trình đi bộ dự kiến</span>
						)}
						{r.source === "SURVEY" && (
							<span className="block text-xs">{"Tuy\u1ebfn kh\u1ea3o s\u00e1t"}</span>
						)}
						{r.source === "OSM" && (
							<span className="block text-xs">
								{r.alternative ? "Phương án tránh vùng hạn chế" : "Đường mòn trên bản đồ"}
							</span>
						)}
						<strong>{r.name}</strong> ·{" "}
						{(r.lengthMeters / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} km ·{" "}
						{r.expectedDurationMinutes} phút{" "}
						{!r.eligible && (
							<span className="block">
								{r.access === "BLOCKED"
									? "Tuyến đang bị cấm"
									: r.assessment === "BLOCKED"
										? "Tuyến không thể sử dụng"
										: r.access === "RESTRICTED"
											? "Cần đáp ứng điều kiện tiếp cận"
											: "Chưa xác minh quyền tiếp cận"}{" "}
								{r.reason && !alerts.includes(r.reason) && `· ${r.reason}`}
							</span>
						)}
						{r.coverage === "UNAVAILABLE" || r.assessmentAvailable === false || !r.coverage ? (
							<span className="block text-amber-800">Chưa kiểm tra được an toàn tuyến.</span>
						) : r.coverage === "PARTIAL" || r.assessment === "UNVERIFIED" ? (
							<span className="block text-amber-800">Đánh giá chưa đầy đủ.</span>
						) : null}
						{alerts.length > 0 && (
							<span className="mt-1 block text-amber-900">
								{alerts.slice(0, 3).map((alert) => (
									<span className="block" key={alert}>
										{alert}
									</span>
								))}
								{alerts.length > 3 && (
									<span className="block">Còn {alerts.length - 3} cảnh báo hoặc hạn chế.</span>
								)}
							</span>
						)}
					</button>
				);
			})}
			{selected && (
				<div className="mt-4 grid gap-3">
					<h3 className="font-bold">Tuyến đề xuất · {selected.name}</h3>
					{selected.source === "SURVEY" && selected.attribution && (
						<p className="text-xs">{selected.attribution}</p>
					)}
					{(routeAlerts(selected).length > 3 ||
						selected.findings?.some((finding) => finding.status === "UNVERIFIED")) && (
						<details className="text-sm text-amber-900">
							<summary>Chi tiết đánh giá tuyến</summary>
							<ul className="mt-2 max-h-60 space-y-1 overflow-auto">
								{[
									...new Set([
										...routeAlerts(selected),
										...(selected.findings ?? [])
											.filter((f) => f.status === "UNVERIFIED")
											.map((f) => f.message),
									]),
								].map((message) => (
									<li key={message}>{message}</li>
								))}
							</ul>
						</details>
					)}
					{selected.eligible && (
						<button
							type="button"
							className="justify-self-start rounded-xl bg-emerald-900 px-4 py-3 font-bold text-white"
							onClick={() => onUse(selected)}
						>
							Sử dụng tuyến này
						</button>
					)}
				</div>
			)}
		</section>
	);
}
