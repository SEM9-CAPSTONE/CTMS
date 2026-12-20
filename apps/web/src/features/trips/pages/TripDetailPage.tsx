import {
	AlertTriangle,
	ArrowLeft,
	BriefcaseBusiness,
	Compass,
	Loader2,
	Pencil,
	RefreshCw,
	Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../../../shared/components/Button";
import { Modal } from "../../../shared/components/Modal";
import type { BookingDetails } from "../../booking-details/types";
import { bookingEquipmentService } from "../../booking-equipment/services/booking-equipment.service";
import { TripMemberRoster } from "../../booking-members/components/TripMemberRoster";
import { DeviceSyncStatusCard } from "../../device-sync";
import {
	HostEmergencyBroadcastCard,
	ReceivedEmergencyBroadcastsCard,
	isBroadcastableTripStatus,
} from "../../emergency-broadcasts";
import { EarlyLeaveCard } from "../../group-status/components/EarlyLeaveCard";
import { MemberLastLocationsCard } from "../../member-locations/components/MemberLastLocationsCard";
import { DepartureBlockStatus } from "../../offline-package-policy/components/DepartureBlockStatus";
import { ReputationRefreshNotice } from "../../review-reputation/ReputationRefreshNotice";
import { TeamScheduleProgressCard } from "../../schedule-progress/components/TeamScheduleProgressCard";
import { HostTripSettlementCard } from "../../settlements/components/HostTripSettlementCard";
import { TripIncidentsPanel } from "../../trip-incidents";
import { TripRecommendationExplanation } from "../../trip-recommendations/components/TripRecommendationExplanation";
import type { BookingAccess } from "../components/BookingPanel";
import type { SelectedEquipmentItem } from "../components/RentableEquipmentModal";
import { TripDetailView } from "../components/TripDetailView";
import { TripImageEditor } from "../components/TripImageEditor";
import { useBookTrip } from "../hooks/useBookTrip";
import { useTripBooking } from "../hooks/useTripBooking";
import { useTripDetail } from "../hooks/useTripDetail";
import { useTripOperations } from "../hooks/useTripOperations";
import type { BookTripResponse } from "../types";

export interface TripDetailPageProps {
	tripId: string;
	onBackToList: () => void;
	backLabel?: string;
	onBook?: (
		tripId: string,
		numPeople: number,
		equipment?: SelectedEquipmentItem[]
	) => void | Promise<void>;
	bookingAccess?: BookingAccess;
	onSignIn?: () => void;
	onRegister?: () => void;
	onViewBookingDetails?: (bookingId: string) => void;
	restoredBookingDetails?: BookingDetails | null;
	onClearRestoredBooking?: () => void;
	showOperationalRoster?: boolean;
	canManageTrips?: boolean;
	currentUserId?: string | null;
	onEditTrip?: (tripId: string) => void;
	onManagePorters?: (tripId: string) => void;
	initialTab?: "overview" | "roster" | "incidents";
	/** The Camper opened this Trip from their suggestions: explain why it was suggested. */
	showRecommendationReason?: boolean;
}

function toBookTripResponse(booking: BookingDetails | null | undefined): BookTripResponse | null {
	if (
		!booking ||
		booking.numPeople === null ||
		booking.status === null ||
		booking.paymentStatus === null ||
		booking.tripStartsAtSnapshot === null ||
		booking.tripEndsAtSnapshot === null ||
		booking.basePrice === null ||
		booking.totalAmount === null
	) {
		return null;
	}
	return {
		id: booking.id,
		tripId: booking.tripId,
		userId: booking.userId,
		numPeople: booking.numPeople,
		status: booking.status,
		paymentStatus: booking.paymentStatus,
		holdExpiresAt: booking.holdExpiresAt,
		tripStartsAtSnapshot: booking.tripStartsAtSnapshot,
		tripEndsAtSnapshot: booking.tripEndsAtSnapshot,
		basePrice: booking.basePrice,
		totalAmount: booking.totalAmount,
		cancellationPolicySnapshot: booking.cancellationPolicySnapshot,
		createdAt: booking.createdAt,
	};
}

export function TripDetailPage({
	tripId,
	onBackToList,
	backLabel,
	onBook,
	bookingAccess = "camper",
	onSignIn,
	onRegister,
	onViewBookingDetails,
	restoredBookingDetails = null,
	onClearRestoredBooking,
	showOperationalRoster = false,
	canManageTrips = false,
	currentUserId = null,
	onEditTrip,
	onManagePorters,
	initialTab,
	showRecommendationReason = false,
}: TripDetailPageProps) {
	const [activeTab, setActiveTab] = useState<"overview" | "roster" | "incidents">(
		initialTab ?? "overview"
	);
	const [editingImagesFor, setEditingImagesFor] = useState<string | null>(null);
	const [savingImages, setSavingImages] = useState(false);
	const [isAddingEquipment, setIsAddingEquipment] = useState(false);
	const { trip, isLoading, error, isNotFound, retry } = useTripDetail(tripId);
	const {
		booking: serverBookingDetails,
		isLoading: isRestoringBooking,
		error: bookingRestoreError,
		retry: retryBookingRestore,
	} = useTripBooking(tripId, bookingAccess === "camper");
	const {
		book,
		retry: retryBooking,
		clearConflict,
		updateBookingTotal,
		isBooking,
		booking,
		error: bookingError,
		fieldErrors,
		isConflict,
		canRetry,
		reset: resetBooking,
	} = useBookTrip();
	const tripOperations = useTripOperations();
	const restoredBooking = useMemo(
		() =>
			restoredBookingDetails?.tripId === tripId ? toBookTripResponse(restoredBookingDetails) : null,
		[restoredBookingDetails, tripId]
	);
	const serverBooking = useMemo(
		() => toBookTripResponse(serverBookingDetails),
		[serverBookingDetails]
	);
	const [dismissedBookingId, setDismissedBookingId] = useState<string | null>(null);
	const rebookId = new URLSearchParams(window.location.search).get("rebook");
	useEffect(() => {
		// Only a server-confirmed cancelled Booking may be dismissed for a new booking.
		if (serverBooking?.status === "cancelled" && serverBooking.id === rebookId) {
			setDismissedBookingId(serverBooking.id);
		}
	}, [rebookId, serverBooking?.id, serverBooking?.status]);
	const temporaryBooking = restoredBooking ?? booking;
	const serverNeedsCancellationRefresh = Boolean(
		restoredBooking?.status === "cancelled" &&
			serverBooking?.id === restoredBooking.id &&
			serverBooking.status !== "cancelled"
	);
	const effectiveServerBooking = serverBooking?.id === dismissedBookingId ? null : serverBooking;
	const effectiveTemporaryBooking =
		temporaryBooking?.id === dismissedBookingId ? null : temporaryBooking;
	// Navigation state is temporary while loading. A completed server read is authoritative.
	const displayedBooking =
		isRestoringBooking || serverNeedsCancellationRefresh
			? effectiveTemporaryBooking
			: (effectiveServerBooking ?? effectiveTemporaryBooking);
	const displayedBookingDetails =
		displayedBooking &&
		serverBooking &&
		displayedBooking.id === serverBooking.id &&
		displayedBooking.status === serverBooking.status
			? serverBookingDetails
			: restoredBookingDetails;
	const cancelledBookingId = restoredBooking?.status === "cancelled" ? restoredBooking.id : null;
	useEffect(() => {
		if (!cancelledBookingId) return;
		void retry();
		if (restoredBooking?.id === cancelledBookingId) void retryBookingRestore();
	}, [cancelledBookingId, restoredBooking?.id, retry, retryBookingRestore]);
	const canManageThisTrip = Boolean(
		canManageTrips && currentUserId && trip?.hostId === currentUserId
	);
	const canEditTripDetails =
		canManageThisTrip && (trip?.status === "draft" || trip?.status === "pending_approval");
	const canEditPhotosSeparately =
		canManageThisTrip &&
		(trip?.status === "published" || trip?.status === "rejected") &&
		Date.parse(trip.startsAt) > Date.now();
	const isRosterVisible = useMemo(() => {
		if (!showOperationalRoster) return false;
		if (currentUserId && trip?.hostId) {
			return canManageThisTrip;
		}
		return true;
	}, [showOperationalRoster, currentUserId, trip?.hostId, canManageThisTrip]);

	const handleBook = useCallback(
		async (
			targetTripId: string,
			numPeople: number,
			equipmentItems?: SelectedEquipmentItem[],
			options?: { healthProfileConsent?: boolean }
		) => {
			if (onBook) {
				if (equipmentItems && equipmentItems.length > 0) {
					await onBook(targetTripId, numPeople, equipmentItems);
				} else {
					await onBook(targetTripId, numPeople);
				}
				return;
			}
			const result = await book({
				tripId: targetTripId,
				numPeople,
				...(options?.healthProfileConsent ? { healthProfileConsent: true } : {}),
			});
			if (result) {
				if (equipmentItems && equipmentItems.length > 0) {
					setIsAddingEquipment(true);
					try {
						const res = await bookingEquipmentService.syncItems(result.id, {
							items: equipmentItems.map((sel) => ({
								equipmentCatalogItemId: sel.item.id,
								quantity: sel.quantity,
							})),
						});
						if (res?.booking?.totalAmount) {
							updateBookingTotal(res.booking.totalAmount);
						}
					} catch (err) {
						console.error("Lỗi khi thêm thiết bị đã chọn:", err);
					} finally {
						setIsAddingEquipment(false);
					}
				}
				await retry(true);
				await retryBookingRestore(true);
			}
		},
		[book, onBook, retry, retryBookingRestore, updateBookingTotal]
	);

	const handleConflictReload = useCallback(async () => {
		clearConflict();
		await Promise.all([retry(), retryBookingRestore()]);
	}, [clearConflict, retry, retryBookingRestore]);
	const handleBookingReset = useCallback(() => {
		if (displayedBooking) {
			setDismissedBookingId(displayedBooking.id);
		}
		resetBooking();
		onClearRestoredBooking?.();
	}, [displayedBooking, onClearRestoredBooking, resetBooking]);

	return (
		<div className="min-h-screen bg-[#f4f7f2] font-sans text-[#10221b] antialiased">
			{/* Top Header */}
			<header className="border-b border-[#dfe8df] bg-white sticky top-0 z-20 backdrop-blur-sm bg-white/95">
				<div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
					<div className="flex items-center gap-4">
						<button
							type="button"
							aria-label={backLabel ?? "Quay lại danh sách chuyến đi"}
							onClick={onBackToList}
							className="rounded-2xl border border-[#dfe8df] p-2.5 text-[#55685a] transition hover:bg-[#f6f9f6] hover:text-[#164027]"
						>
							<ArrowLeft className="size-5" />
						</button>

						<h1 className="text-lg font-extrabold text-[#10221b] sm:text-xl">Chi tiết chuyến đi</h1>
					</div>
					{canEditTripDetails && trip && onEditTrip && (
						<Button
							variant="outline"
							className="shrink-0 gap-2"
							onClick={() => onEditTrip(trip.id)}
						>
							<Pencil className="size-4" aria-hidden="true" />
							Chỉnh sửa chuyến đi
						</Button>
					)}
					{canEditPhotosSeparately && trip && (
						<Button
							variant="outline"
							className="shrink-0 gap-2"
							onClick={() => setEditingImagesFor(trip.id)}
						>
							<Pencil className="size-4" aria-hidden="true" />
							Chỉnh sửa ảnh
						</Button>
					)}
				</div>
			</header>

			{canEditPhotosSeparately && trip && editingImagesFor === trip.id && (
				<Modal
					isOpen
					title="Chỉnh sửa ảnh chuyến đi"
					size="xl"
					isCloseDisabled={savingImages}
					onClose={() => setEditingImagesFor(null)}
				>
					<TripImageEditor tripId={trip.id} embedded onBusyChange={setSavingImages} />
				</Modal>
			)}

			{/* Main Content */}
			<main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
				{canManageThisTrip && currentUserId && (
					<DepartureBlockStatus
						key={`${currentUserId}-${tripId}`}
						actor={currentUserId}
						trip={tripId}
						tripStatus={trip?.status}
					/>
				)}
				{(isLoading || (bookingAccess === "camper" && isRestoringBooking && !temporaryBooking)) && (
					<div
						data-testid="trip-detail-loading"
						className="flex flex-col items-center justify-center gap-3 rounded-3xl bg-white p-16 text-sm font-bold text-[#164027] shadow-sm"
					>
						<Loader2 className="size-6 animate-spin" />
						<span>Đang tải thông tin chi tiết chuyến đi...</span>
					</div>
				)}

				{!isLoading && isNotFound && (
					<div
						data-testid="trip-not-found"
						className="rounded-3xl border border-dashed border-[#dfe8df] bg-white p-16 text-center shadow-sm"
					>
						<div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#164027]/5 text-[#164027]">
							<Compass className="size-7" />
						</div>
						<h3 className="mt-4 text-lg font-extrabold text-[#10221b]">
							Chuyến đi không tồn tại hoặc đã kết thúc
						</h3>
						<p className="mt-1.5 text-xs text-[#667a6d]">
							Chuyến đi bạn đang tìm kiếm có thể đã bị gỡ bỏ hoặc thay đổi lịch trình.
						</p>
						<button
							type="button"
							onClick={onBackToList}
							className="mt-6 inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-[#164027] px-6 py-3 text-xs font-bold text-white transition hover:bg-[#0f2e1c]"
						>
							<ArrowLeft className="size-4" />
							<span>Xem các chuyến đi khác</span>
						</button>
					</div>
				)}

				{!isLoading && !isNotFound && error && !trip && (
					<div
						role="alert"
						className="rounded-3xl border border-rose-200 bg-rose-50 p-8 text-center text-rose-800 shadow-sm"
					>
						<p className="font-extrabold">{error}</p>
						<p className="mt-1 text-xs text-rose-600">
							Vui lòng kiểm tra lại kết nối mạng và thử tải lại.
						</p>
						<div className="mt-5 flex justify-center gap-3">
							<button
								type="button"
								onClick={onBackToList}
								className="rounded-2xl border border-rose-300 px-5 py-2.5 text-xs font-bold text-rose-800 transition hover:bg-rose-100"
							>
								Quay lại danh sách
							</button>
							<button
								type="button"
								onClick={() => retry()}
								className="inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-rose-700 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-rose-800"
							>
								<RefreshCw className="size-4" />
								<span>Tải lại</span>
							</button>
						</div>
					</div>
				)}

				{!isLoading && !error && trip && bookingRestoreError && (
					<div
						role="alert"
						className="rounded-3xl border border-amber-200 bg-amber-50 p-8 text-center text-amber-950 shadow-sm"
					>
						<p className="font-extrabold">Không thể xác minh đơn đặt chỗ của bạn.</p>
						<p className="mt-1 text-xs text-amber-800">{bookingRestoreError.message}</p>
						{bookingRestoreError.canRetry && (
							<button
								type="button"
								onClick={() => void retryBookingRestore()}
								className="mt-5 inline-flex items-center gap-2 rounded-2xl bg-amber-800 px-5 py-2.5 text-xs font-bold text-white hover:bg-amber-900"
							>
								<RefreshCw className="size-4" /> Thử lại
							</button>
						)}
					</div>
				)}

				{!isLoading &&
					trip &&
					!bookingRestoreError &&
					(!isRestoringBooking || temporaryBooking) && (
						<>
							{error && (
								<ReputationRefreshNotice
									error={error}
									hasData={true}
									onRetry={() => void retry(true)}
								/>
							)}
							{isRosterVisible && (
								<div className="mb-6 flex gap-2 border-b border-[#dfe8df]">
									<button
										type="button"
										onClick={() => setActiveTab("overview")}
										className={`inline-flex items-center gap-2 border-b-2 px-5 py-3 text-sm font-extrabold transition ${
											activeTab === "overview"
												? "border-[#164027] text-[#164027]"
												: "border-transparent text-[#667a6d] hover:border-slate-300 hover:text-[#10221b]"
										}`}
									>
										<Compass className="size-4" />
										<span>Thông tin chuyến đi</span>
									</button>
									<button
										type="button"
										onClick={() => setActiveTab("roster")}
										className={`inline-flex items-center gap-2 border-b-2 px-5 py-3 text-sm font-extrabold transition ${
											activeTab === "roster"
												? "border-[#164027] text-[#164027]"
												: "border-transparent text-[#667a6d] hover:border-slate-300 hover:text-[#10221b]"
										}`}
									>
										<Users className="size-4" />
										<span>Điểm danh & Hoàn tất</span>
									</button>
									<button
										type="button"
										onClick={() => setActiveTab("incidents")}
										className={`inline-flex items-center gap-2 border-b-2 px-5 py-3 text-sm font-extrabold transition ${
											activeTab === "incidents"
												? "border-[#164027] text-[#164027]"
												: "border-transparent text-[#667a6d] hover:border-slate-300 hover:text-[#10221b]"
										}`}
									>
										<AlertTriangle className="size-4" />
										<span>Sự cố chuyến đi</span>
									</button>
								</div>
							)}

							<div hidden={isRosterVisible && activeTab !== "overview"}>
								{canManageThisTrip && trip.status === "completed" && (
									<div className="mb-6">
										<HostTripSettlementCard
											tripId={trip.id}
											onOpenWallet={() => {
												window.history.pushState({}, "", "/host/wallet");
												window.dispatchEvent(new PopStateEvent("popstate"));
											}}
										/>
									</div>
								)}
								{showRecommendationReason && bookingAccess === "camper" && (
									<div className="mb-6">
										<TripRecommendationExplanation tripId={trip.id} />
									</div>
								)}
								<TripDetailView
									trip={trip}
									onBook={handleBook}
									onRefreshBooking={() => void retryBookingRestore(true)}
									isBooking={isBooking || isAddingEquipment}
									bookingError={bookingError}
									booking={displayedBooking}
									restoredBookingDetails={displayedBookingDetails}
									bookingAccess={bookingAccess}
									fieldErrors={fieldErrors}
									canRetry={canRetry}
									isConflict={isConflict}
									onBookingRetry={retryBooking}
									onBookingReset={
										(!serverBooking && !isRestoringBooking) ||
										serverBooking?.status === "expired" ||
										serverBooking?.status === "cancelled" ||
										displayedBooking?.status === "expired" ||
										displayedBooking?.status === "cancelled" ||
										Boolean(
											displayedBooking?.holdExpiresAt &&
												new Date(displayedBooking.holdExpiresAt).getTime() < Date.now()
										)
											? handleBookingReset
											: undefined
									}
									onSignIn={onSignIn}
									onRegister={onRegister}
									onConflictDismiss={clearConflict}
									onConflictReload={handleConflictReload}
									onConflictRetry={retryBooking}
									onViewBookingDetails={onViewBookingDetails}
									canManageTrip={canManageThisTrip}
									hostPorterManagement={
										<section
											data-testid="host-porter-management-entry"
											className="rounded-3xl border border-[#dfe8df] bg-white p-5 shadow-sm"
										>
											<div className="flex items-start gap-3">
												<div className="rounded-2xl bg-[#164027]/5 p-3 text-[#164027]">
													<BriefcaseBusiness className="size-5" />
												</div>
												<div>
													<h3 className="text-base font-extrabold text-[#10221b]">
														Quản lý Porter
													</h3>
													<p className="mt-1 text-xs leading-5 text-[#667a6d]">
														Tìm Porter phù hợp và gửi yêu cầu theo chuyến đi này.
													</p>
												</div>
											</div>
											<button
												type="button"
												onClick={() => onManagePorters?.(trip.id)}
												disabled={!onManagePorters}
												className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#164027] px-4 py-3 text-xs font-extrabold text-white transition hover:bg-[#0f2e1c] disabled:cursor-not-allowed disabled:opacity-60"
											>
												<BriefcaseBusiness className="size-4" />
												<span>Quản lý Porter</span>
											</button>
										</section>
									}
									hostOperations={{
										trip,
										isSubmitting: tripOperations.isSubmitting,
										error: tripOperations.error,
										successMessage: tripOperations.successMessage,
										onReschedule: (input) => tripOperations.reschedule(trip.id, input),
										onCancel: (input) => tripOperations.cancel(trip.id, input),
										onRetry: tripOperations.retry,
										onReset: tripOperations.reset,
										onRefreshTrip: retry,
										onEditTrip: onEditTrip ? () => onEditTrip(trip.id) : undefined,
									}}
								/>
								{displayedBooking?.status === "confirmed" && !canManageThisTrip && (
									<div className="mt-6">
										<ReceivedEmergencyBroadcastsCard tripId={trip.id} />
									</div>
								)}
								{displayedBooking && displayedBooking.status !== "cancelled" && (
									<div className="mt-6">
										<DeviceSyncStatusCard tripId={trip.id} />
									</div>
								)}
							</div>

							{isRosterVisible && (
								<div hidden={activeTab !== "roster"} className="space-y-6">
									{trip.status === "ongoing" && <TeamScheduleProgressCard tripId={trip.id} />}
									{canManageThisTrip &&
										(trip.status === "ongoing" || trip.status === "completed") && (
											<EarlyLeaveCard tripId={trip.id} />
										)}
									{trip.status === "ongoing" && <MemberLastLocationsCard tripId={trip.id} />}
									<TripMemberRoster tripId={trip.id} />
								</div>
							)}
							{isRosterVisible && (
								<div hidden={activeTab !== "incidents"} className="space-y-6">
									{canManageThisTrip && isBroadcastableTripStatus(trip.status) && (
										<HostEmergencyBroadcastCard tripId={trip.id} />
									)}
									<div className="rounded-3xl border border-[#dfe8df] bg-white p-6 shadow-sm">
										<TripIncidentsPanel
											tripId={trip.id}
											tripStatus={trip.status}
											canManage={canManageThisTrip}
										/>
									</div>
								</div>
							)}
						</>
					)}
			</main>
		</div>
	);
}
