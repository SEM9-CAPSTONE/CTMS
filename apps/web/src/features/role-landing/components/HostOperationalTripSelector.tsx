import { ArrowRight, Filter } from "lucide-react";
import type { TripDetails, TripStatus } from "../../trips/types";

type OperationalTrip = TripDetails & { displayStatus: TripStatus };
export type OperationalStatus = "ongoing" | "published";

const statusTabs: Array<{ key: OperationalStatus; label: string }> = [
	{ key: "ongoing", label: "Đang diễn ra" },
	{ key: "published", label: "Sắp khởi hành" },
];

const tripDate = new Intl.DateTimeFormat("vi-VN", {
	day: "2-digit",
	month: "2-digit",
	year: "numeric",
	timeZone: "Asia/Ho_Chi_Minh",
});

export function HostOperationalStatusTabs({
	trips,
	status,
	onStatusChange,
}: {
	trips: OperationalTrip[];
	status: OperationalStatus;
	onStatusChange: (status: OperationalStatus) => void;
}) {
	return (
		<fieldset aria-label="Lọc chuyến theo trạng thái" className="flex flex-wrap items-center gap-2">
			<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#526157]">
				<Filter aria-hidden="true" className="size-3.5" />
				Lọc trạng thái:
			</span>
			{statusTabs.map(({ key, label }) => {
				const isActive = status === key;
				const count = trips.filter((trip) => trip.displayStatus === key).length;
				return (
					<button
						key={key}
						type="button"
						onClick={() => onStatusChange(key)}
						aria-pressed={isActive}
						className={`inline-flex min-h-7 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2d6a4f] ${isActive ? "bg-[#164027] text-white" : "bg-[#f1f4ee] text-[#475e50] hover:bg-[#e7eee5]"}`}
					>
						{label}
						<span
							className={`min-w-4 rounded-full px-1 text-center text-[10px] tabular-nums ${isActive ? "bg-white/20" : "bg-[#e6ece3]"}`}
						>
							{count}
						</span>
					</button>
				);
			})}
		</fieldset>
	);
}

export function HostOperationalTripSelector({
	trips,
	selectedTripId,
	onSelect,
}: {
	trips: OperationalTrip[];
	selectedTripId?: string;
	onSelect: (tripId: string) => void;
}) {
	return (
		<ul aria-label="Chọn chuyến đi vận hành" className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
			{trips.map((trip) => {
				const selected = selectedTripId === trip.id;
				return (
					<li key={trip.id}>
						<button
							type="button"
							aria-pressed={selected}
							onClick={() => onSelect(trip.id)}
							className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2d6a4f] ${selected ? "border-[#aec8b1] bg-[#eaf2e8]" : "border-transparent hover:bg-[#f0f4ee]"}`}
						>
							<span className="min-w-0">
								<span className="block break-words text-sm font-bold text-[#10221b]">
									{trip.title}
								</span>
								<span className="mt-1 block text-xs tabular-nums text-[#53695a]">
									{tripDate.format(new Date(trip.startsAt))}
								</span>
							</span>
							<ArrowRight aria-hidden="true" className="size-4 shrink-0 text-[#467352]" />
						</button>
					</li>
				);
			})}
		</ul>
	);
}
