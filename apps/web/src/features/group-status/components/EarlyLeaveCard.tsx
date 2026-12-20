import { StatusBadge } from "../../../shared/components/StatusBadge";
import { useGroupStatus } from "../hooks/useGroupStatus";
import type { EarlyLeave } from "../types";

function formatMoment(value: string): string {
	return new Date(value).toLocaleString("vi-VN", {
		hour: "2-digit",
		minute: "2-digit",
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
	});
}

/** BR-501: who asked to leave by choice, with the commitment the Host may need to show later. */
export function EarlyLeaveCard({ tripId }: { tripId: string }) {
	const group = useGroupStatus(tripId);
	const leaving = (group.data?.members ?? []).flatMap((member) =>
		member.earlyLeave ? [{ name: member.displayName, request: member.earlyLeave }] : []
	);
	if (leaving.length === 0) return null;
	return (
		<section
			aria-label="Thành viên rời đoàn sớm"
			className="space-y-4 rounded-3xl border border-[#dfe8df] bg-white p-6 shadow-sm"
		>
			<h3 className="font-extrabold text-[#10221b]">Thành viên rời đoàn sớm</h3>
			<ul className="grid gap-3 md:grid-cols-2">
				{leaving.map(({ name, request }) => (
					<EarlyLeaveItem key={request.id} name={name} request={request} />
				))}
			</ul>
		</section>
	);
}

function EarlyLeaveItem({ name, request }: { name: string | null; request: EarlyLeave }) {
	return (
		<li className="space-y-2 rounded-2xl border border-[#e7eee7] p-4 text-sm text-[#10221b]">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p className="font-bold">{name ?? "Thành viên đi cùng đoàn"}</p>
				<StatusBadge tone={request.status === "pending" ? "warning" : "neutral"}>
					{request.status === "pending" ? "Chờ Porter xác nhận" : "Đã rời đoàn"}
				</StatusBadge>
			</div>
			<p>Lý do: {request.reason}</p>
			<p>
				Người thân:{" "}
				<a className="font-semibold underline" href={`tel:${request.emergencyPhone}`}>
					{request.emergencyPhone}
				</a>
			</p>
			{request.resolvedAt && (
				<p>
					Rời đoàn lúc {formatMoment(request.resolvedAt)},{" "}
					{request.resolvedByName ?? "Porter phụ trách"} xác nhận.
				</p>
			)}
			<details>
				<summary className="cursor-pointer font-semibold">
					Xem cam kết lúc {formatMoment(request.committedAt)}
				</summary>
				<ul className="mt-2 list-disc space-y-1 pl-5">
					{request.commitment.items.map((item) => (
						<li key={item.code}>{item.text}</li>
					))}
				</ul>
			</details>
		</li>
	);
}
