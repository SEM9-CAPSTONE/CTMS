import {
	AlertTriangle,
	ArrowUpRight,
	BriefcaseBusiness,
	CalendarDays,
	RefreshCw,
	Users,
} from "lucide-react";
import { useState } from "react";
import { Button } from "../../../shared/components/Button";
import { useHostOperationalOverview } from "../hooks/useHostOperationalOverview";
import type { Metric } from "../types";
import type { ParticipantSelection } from "../types/active-trip-map";
import {
	getOperationalTripHeading,
	overlapsOperationalMonth,
	shiftOperationalMonth,
} from "../utils/host-operational-overview";
import { HostActiveTripMap } from "./HostActiveTripMap";
import {
	HostOperationalEmptyState,
	HostOperationalPanelHeader,
} from "./HostOperationalPanelContent";
import {
	HostOperationalStatusTabs,
	HostOperationalTripSelector,
	type OperationalStatus,
} from "./HostOperationalTripSelector";
import { HostTripMap } from "./HostTripMap";
import { MetricCard } from "./MetricCard";

const formatDateTime = (value: string | number) =>
	new Date(value).toLocaleString("vi-VN", {
		timeZone: "Asia/Ho_Chi_Minh",
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});

export function HostOperationalOverview({
	hostId,
	onNavigateToTripDetail,
	showMonthNavigation = false,
	showMetrics = true,
	showToolbar = true,
	initialStatus,
	monitorParticipants = false,
}: {
	hostId: string;
	onNavigateToTripDetail?: (tripId: string) => void;
	showMonthNavigation?: boolean;
	showMetrics?: boolean;
	showToolbar?: boolean;
	initialStatus?: OperationalStatus;
	monitorParticipants?: boolean;
}) {
	const data = useHostOperationalOverview(hostId);
	const [rosterContainer, setRosterContainer] = useState<HTMLDivElement | null>(null);
	const [participantSelection, setParticipantSelection] = useState<ParticipantSelection>();
	const [selectedTripId, setSelectedTripId] = useState<string>();
	const [statusFilter, setStatusFilter] = useState<OperationalStatus | undefined>(initialStatus);
	const [selectedMonth, setSelectedMonth] = useState<string>();
	if (data.isLoading) return <output>Đang tải tổng quan vận hành...</output>;
	if (data.isError)
		return (
			<div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5">
				<p>Không thể tải dữ liệu vận hành. Vui lòng thử lại.</p>
				<Button variant="ghost" onClick={data.refresh} className="mt-3 font-bold">
					Thử lại
				</Button>
			</div>
		);
	const metrics: Metric[] = [
		{
			label: "Chuyến đi hôm nay",
			value: String(data.todayTrips),
			helper: `${data.ongoingTrips} chuyến đang diễn ra`,
			tone: "green",
			icon: CalendarDays,
		},
		{
			label: "Chỗ giữ / đặt hôm nay",
			value: String(data.seatsToday),
			helper: "Tổng số chỗ trên các chuyến hôm nay",
			tone: "blue",
			icon: Users,
		},
		{
			label: "Cảnh báo thời tiết",
			value: String(data.weatherWarnings),
			helper: data.unknownWeather
				? `${data.unknownWeather} chuyến chưa có dữ liệu thời tiết`
				: "Các chuyến sắp khởi hành và đang diễn ra",
			tone: "amber",
			icon: AlertTriangle,
		},
		{
			label: "Người hỗ trợ được phân công hôm nay",
			value: data.portersUnavailable ? "—" : String(data.assignedPortersToday),
			helper: data.portersUnavailable ? "Chưa tải được dữ liệu phân công" : "Đang được phân công",
			tone: "blue",
			icon: BriefcaseBusiness,
		},
	];
	const month = showMonthNavigation ? (selectedMonth ?? data.currentMonth) : undefined;
	const trips = month
		? data.operationalTrips.filter((item) => overlapsOperationalMonth(item, month))
		: data.operationalTrips;
	const defaultTrip = trips.find((item) => item.id === selectedTripId) ?? trips[0];
	const activeStatus: OperationalStatus = monitorParticipants
		? "ongoing"
		: (statusFilter ?? (defaultTrip?.displayStatus === "published" ? "published" : "ongoing"));
	const filteredTrips = trips.filter((item) => item.displayStatus === activeStatus);
	const trip = filteredTrips.find((item) => item.id === selectedTripId) ?? filteredTrips[0];
	const panelTitle = monitorParticipants
		? "Chuyến đi cần theo dõi"
		: getOperationalTripHeading(trip ?? { displayStatus: activeStatus });
	const handleTripSelect = (id?: string) => {
		setParticipantSelection(undefined);
		setSelectedTripId(id);
	};
	const handleStatusChange = (status: OperationalStatus) => {
		setStatusFilter(status);
		handleTripSelect(trips.find((item) => item.displayStatus === status)?.id);
	};
	const handleMonthChange = (next: string) => {
		setSelectedMonth(next);
		handleTripSelect(undefined);
	};
	return (
		<>
			{showToolbar && (
				<div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#667a6d]">
					<p>Dữ liệu cập nhật lúc {formatDateTime(data.updatedAt)} · Tự làm mới mỗi 30 giây</p>
					<Button
						variant="ghost"
						size="sm"
						onClick={data.refresh}
						disabled={data.isRefreshing}
						className="inline-flex items-center gap-2 font-bold disabled:opacity-50"
					>
						<RefreshCw className="size-4" />
						Làm mới danh sách chuyến
					</Button>
				</div>
			)}
			{showMetrics && (
				<section aria-label="Chỉ số vận hành" className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
					{metrics.map((metric) => (
						<MetricCard key={metric.label} metric={metric} />
					))}
				</section>
			)}
			<section
				aria-label={monitorParticipants ? "Bản đồ giám sát chuyến đi" : "Theo dõi chuyến đi"}
				className="min-w-0 overflow-hidden rounded-[24px] border border-[#e4ebe3] bg-white shadow-sm"
			>
				<HostOperationalPanelHeader
					title={panelTitle}
					showRefresh={!showToolbar && !monitorParticipants}
					refresh={data.refresh}
					isRefreshing={data.isRefreshing}
					updatedAt={showMonthNavigation ? data.updatedAt : undefined}
					month={month}
					onShiftMonth={(offset) =>
						handleMonthChange(shiftOperationalMonth(month ?? data.currentMonth, offset))
					}
				/>
				{!monitorParticipants && (
					<div className="px-4 pt-2.5 sm:px-6">
						<HostOperationalStatusTabs
							trips={trips}
							status={activeStatus}
							onStatusChange={handleStatusChange}
						/>
					</div>
				)}
				{trip ? (
					<div
						className={`grid min-w-0 gap-5 p-4 sm:px-6 ${monitorParticipants ? "xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]" : "lg:grid-cols-[minmax(220px,280px)_minmax(0,1fr)]"}`}
					>
						<div
							className={
								monitorParticipants ? "min-w-0 space-y-4 xl:sticky xl:top-4" : "min-w-0 space-y-4"
							}
						>
							<HostOperationalTripSelector
								trips={filteredTrips}
								selectedTripId={trip.id}
								onSelect={handleTripSelect}
							/>
							{(trip.weatherRiskLevel === "yellow" || trip.weatherRiskLevel === "red") && (
								<p className="flex items-center gap-2 text-xs font-semibold text-amber-900">
									<AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
									{trip.weatherRiskLevel === "red"
										? "Rủi ro thời tiết cao"
										: "Thời tiết cần theo dõi"}
								</p>
							)}
							{onNavigateToTripDetail && (
								<Button
									variant="outline"
									className="gap-2 bg-white"
									onClick={() => onNavigateToTripDetail(trip.id)}
								>
									Xem chi tiết chuyến đi
									<ArrowUpRight aria-hidden="true" className="size-4" />
								</Button>
							)}
							{monitorParticipants && (
								<div ref={setRosterContainer} className="min-w-0 border-t border-[#dfe8df] pt-4" />
							)}
						</div>
						<div className="min-w-0">
							{monitorParticipants ? (
								<HostActiveTripMap
									key={hostId + trip.id}
									hostId={hostId}
									tripId={trip.id}
									rosterContainer={rosterContainer}
									selection={participantSelection}
									onSelect={setParticipantSelection}
									onRefreshTrips={data.refresh}
								/>
							) : (
								<HostTripMap key={trip.id} hostId={hostId} trip={trip} />
							)}
						</div>
					</div>
				) : (
					<HostOperationalEmptyState status={activeStatus} showLandscape={showMonthNavigation} />
				)}
			</section>
		</>
	);
}
