import type { RouteSafetyResult } from "../types";
const labels: Record<string, string> = {
	geometry: "Hình dạng tuyến",
	authenticity: "Đường đi thực tế",
	traversability: "Khả năng đi qua",
	feasibility: "Tính hợp lý",
	safety: "An toàn tuyến",
	legal: "Quyền tiếp cận",
	permit: "Giấy phép",
	freshness: "Thời hạn",
	coverage: "Nguồn dữ liệu",
};
export function EligibilityPanel({ data }: { data?: RouteSafetyResult }) {
	const rows = data?.eligibility?.findings;
	if (!rows) return null;
	const trip = rows.filter(
		(f) =>
			f.status !== "BLOCKED" &&
			(f.dimension === "permit" || f.code === "COMMERCIAL_UNKNOWN" || f.code === "PERMIT_GATE_HELD")
	);
	const design = rows.filter((f) => !trip.includes(f));
	const blocked = rows.some((f) => f.status === "BLOCKED");
	const terrain = data?.eligibility?.terrain;
	const evidence = data?.eligibility?.evidence ?? [];
	const kinds: Record<string, string> = {
		NETWORK: "Mạng đường đi bộ",
		FIELD: "Thực địa",
		SURVEY: "Khảo sát",
		TERRAIN: "Địa hình",
		CROSSING: "Điểm vượt nước",
		COMMERCIAL_ACCESS: "Quyền tổ chức chuyến",
		PERMIT: "Giấy phép",
		IMPASSABLE: "Trở ngại",
	};
	return (
		<section className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-slate-800">
			<h3 className="font-bold">Kiểm tra tuyến đường</h3>
			<p className={blocked ? "font-bold text-red-800" : "text-amber-900"}>
				{blocked
					? "Không được phép khai thác"
					: rows.some((f) => f.status === "UNVERIFIED")
						? "Chưa xác minh"
						: rows.length
							? "Có cảnh báo"
							: "Đủ bằng chứng"}{" "}
				· Đánh giá tham khảo
			</p>
			<p className="text-xs">
				Nét đứt màu cam chỉ đoạn chưa xác minh, tím chỉ giao cắt nước, đỏ chỉ đoạn không thể đi qua.
			</p>
			{terrain && terrain.ascentMeters != null && terrain.descentMeters != null && (
				<p>
					Lên {Math.round(terrain.ascentMeters)} m · Xuống {Math.round(terrain.descentMeters)} m
				</p>
			)}
			{evidence.length > 0 && (
				<details>
					<summary>Bằng chứng theo đoạn</summary>
					{evidence.map((e) => (
						<p key={JSON.stringify(e)}>
							{kinds[e.kind] ?? "Bằng chứng"} · Đoạn {e.first}–{e.last}
						</p>
					))}
				</details>
			)}
			<ul className="mt-2 max-h-60 space-y-2 overflow-auto">
				{design.map((f) => (
					<li key={JSON.stringify(f)}>
						<strong>
							{labels[f.dimension]}
							{f.first && ` · Đoạn ${f.first}${f.last !== f.first ? `–${f.last}` : ""}`}
						</strong>
						<p>{f.message}</p>
					</li>
				))}
			</ul>
			{trip.length > 0 && (
				<div className="mt-3 border-t border-amber-300 pt-2">
					<strong>Điều kiện tổ chức chuyến</strong>
					{trip.map((f) => (
						<p key={JSON.stringify(f)}>
							{labels[f.dimension]} · {f.message}
						</p>
					))}
					<p className="text-xs">
						Kiểm tra theo chủ chuyến và ngày đi. Việc lưu nháp không xác nhận quyền tổ chức.
					</p>
				</div>
			)}
		</section>
	);
}
