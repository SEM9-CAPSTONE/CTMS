import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { HostOperationalLandscape } from "./HostOperationalLandscape";
import type { OperationalStatus } from "./HostOperationalTripSelector";

const updatedDate = new Intl.DateTimeFormat("vi-VN", {
	timeZone: "Asia/Ho_Chi_Minh",
	day: "2-digit",
	month: "2-digit",
	year: "numeric",
});
const updatedTime = new Intl.DateTimeFormat("vi-VN", {
	timeZone: "Asia/Ho_Chi_Minh",
	hour: "2-digit",
	minute: "2-digit",
	hourCycle: "h23",
});

const iconButton =
	"inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[#24352b] hover:bg-[#edf2eb] focus-visible:outline-2 focus-visible:outline-[#2d6a4f] disabled:opacity-50";

export function HostOperationalPanelHeader({
	title,
	showRefresh,
	refresh,
	isRefreshing,
	updatedAt,
	month,
	onShiftMonth,
}: {
	title: string;
	showRefresh: boolean;
	refresh: () => void;
	isRefreshing: boolean;
	updatedAt?: number;
	month?: string;
	onShiftMonth: (offset: number) => void;
}) {
	const [year, monthNumber] = month?.split("-") ?? [];
	return (
		<div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 pt-4 sm:px-6 sm:pt-5">
			<div>
				<h2 className="text-lg font-extrabold tracking-tight text-[#161e18] sm:text-xl">{title}</h2>
				{Boolean(updatedAt && updatedAt > 0) && (
					<p className="mt-0.5 text-[11px] leading-5 text-[#66736a]">
						Cập nhật bản đồ: {updatedTime.format(updatedAt)} {updatedDate.format(updatedAt)}
					</p>
				)}
			</div>
			<div className="flex max-w-full items-center gap-1">
				{showRefresh && (
					<button
						type="button"
						aria-label="Làm mới bản đồ"
						title="Làm mới bản đồ"
						className={`${iconButton} text-[#245c3c]`}
						onClick={refresh}
						disabled={isRefreshing}
					>
						<RefreshCw
							aria-hidden="true"
							className={isRefreshing ? "size-3.5 motion-safe:animate-spin" : "size-3.5"}
						/>
					</button>
				)}
				{month && (
					<fieldset aria-label="Tháng theo dõi" className="flex min-w-0 items-center">
						<button
							type="button"
							className={iconButton}
							aria-label="Tháng trước"
							onClick={() => onShiftMonth(-1)}
						>
							<ChevronLeft aria-hidden="true" className="size-3.5" />
						</button>
						<span
							aria-live="polite"
							className="min-w-14 text-center text-xs font-bold tabular-nums text-[#24352b]"
						>
							{monthNumber}/{year}
						</span>
						<button
							type="button"
							className={iconButton}
							aria-label="Tháng sau"
							onClick={() => onShiftMonth(1)}
						>
							<ChevronRight aria-hidden="true" className="size-3.5" />
						</button>
					</fieldset>
				)}
			</div>
		</div>
	);
}

export function HostOperationalEmptyState({
	status,
	showLandscape,
}: {
	status: OperationalStatus;
	showLandscape: boolean;
}) {
	return (
		<div className="flex min-h-48 flex-col items-center justify-center px-5 pt-5 pb-7 text-center sm:pt-6 sm:pb-8">
			{showLandscape && <HostOperationalLandscape />}
			<h3 className="mt-3 text-pretty text-base font-extrabold tracking-tight text-[#161e18] sm:text-lg">
				{status === "ongoing" ? "Chưa có chuyến đi cần giám sát" : "Chưa có chuyến sắp khởi hành"}
			</h3>
			{showLandscape && (
				<p className="mt-1 max-w-sm text-pretty text-sm leading-6 text-[#626b63]">
					{status === "ongoing"
						? "Các chuyến đi đang diễn ra sẽ hiển thị tại đây."
						: "Chọn tháng khác để xem lịch khởi hành."}
				</p>
			)}
		</div>
	);
}
