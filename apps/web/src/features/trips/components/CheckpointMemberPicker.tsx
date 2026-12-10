import { useState } from "react";
import { Button } from "../../../shared/components/Button";
import { DEVICE_LOSS_LABELS, type GroupMember } from "../../group-status/types";

/** The Porter ticks who is actually at the checkpoint; nobody is ticked by default. */
export function CheckpointMemberPicker({
	checkpointId,
	checkpointName,
	members,
	isConfirming,
	onConfirm,
	onCancel,
}: {
	checkpointId: string;
	checkpointName: string;
	members: GroupMember[];
	isConfirming: boolean;
	onConfirm: (memberIds: string[]) => void;
	onCancel: () => void;
}) {
	const [selected, setSelected] = useState<string[]>([]);
	const toggle = (id: string) =>
		setSelected((current) =>
			current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
		);

	return (
		<fieldset className="space-y-2 rounded-xl border border-[#dfe8df] bg-white p-3">
			<legend className="px-1 text-xs font-bold text-[#10221b]">
				Ai đang có mặt tại {checkpointName}?
			</legend>
			{members.map((member) => {
				const automatic = member.arrivals.some(
					(arrival) => arrival.checkpointId === checkpointId && arrival.source === "automatic"
				);
				return (
					<label
						key={member.memberId}
						className="flex flex-wrap items-center gap-2 text-sm text-[#10221b]"
					>
						<input
							type="checkbox"
							checked={selected.includes(member.memberId)}
							onChange={() => toggle(member.memberId)}
						/>
						<span>{member.displayName ?? "Thành viên đi cùng đoàn"}</span>
						{member.deviceLoss && (
							<span className="text-xs font-semibold text-amber-800">
								{DEVICE_LOSS_LABELS[member.deviceLoss.reason]} · sẽ ghi là xác nhận thay
							</span>
						)}
						{automatic && <span className="text-xs text-[#667a6d]">Điện thoại đã tự ghi nhận</span>}
					</label>
				);
			})}
			<div className="flex flex-wrap gap-2 pt-1">
				<Button
					size="sm"
					disabled={selected.length === 0 || isConfirming}
					onClick={() => onConfirm(selected)}
				>
					{isConfirming ? "Đang gửi..." : `Xác nhận ${selected.length} người`}
				</Button>
				<Button
					size="sm"
					variant="outline"
					onClick={() => setSelected(members.map((member) => member.memberId))}
				>
					Chọn tất cả
				</Button>
				<Button size="sm" variant="ghost" onClick={onCancel}>
					Đóng
				</Button>
			</div>
		</fieldset>
	);
}
