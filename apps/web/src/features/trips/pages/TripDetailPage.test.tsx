import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BookingDetails } from "../../booking-details/types";
import { useBookTrip } from "../hooks/useBookTrip";
import { useTripBooking } from "../hooks/useTripBooking";
import { useTripDetail } from "../hooks/useTripDetail";
import { useTripOperations } from "../hooks/useTripOperations";
import type { TripDetails } from "../types";
import { TripDetailPage } from "./TripDetailPage";

// The authenticated status card has its own query tests and real HTTP E2E.
vi.mock("../../offline-package-policy/components/DepartureBlockStatus", () => ({
	DepartureBlockStatus: () => null,
}));

vi.mock("../hooks/useTripDetail", () => ({
	useTripDetail: vi.fn(),
}));

vi.mock("../hooks/useBookTrip", () => ({
	useBookTrip: vi.fn(),
}));

vi.mock("../hooks/useTripBooking", () => ({
	useTripBooking: vi.fn(),
}));

vi.mock("../hooks/useTripOperations", () => ({
	useTripOperations: vi.fn(),
}));

vi.mock("../components/AvailablePortersPanel", () => ({
	AvailablePortersPanel: () => null,
}));

vi.mock("../hooks/useTripImages", () => ({
	useTripImageList: () => ({ data: [] }),
}));
vi.mock("../components/TripImageEditor", () => ({
	TripImageEditor: () => (
		<label>
			Thêm ảnh
			<input type="file" />
		</label>
	),
}));

vi.mock("../../trip-incidents", () => ({
	TripIncidentsPanel: () => <div data-testid="trip-incidents-panel" />,
}));

vi.mock("../../booking-equipment/components/BookingEquipmentPicker", () => ({
	BookingEquipmentPicker: ({ bookingId }: { bookingId: string }) => (
		<div data-testid="booking-equipment-picker">{bookingId}</div>
	),
}));

vi.mock("../../booking-members/components/InitializeBookingMembersPanel", () => ({
	InitializeBookingMembersPanel: ({
		booking,
		confirmedRoster,
	}: {
		booking: { id: string };
		confirmedRoster?: { members: unknown[] } | null;
	}) => (
		<div data-testid="booking-members-panel">
			{booking.id}:{confirmedRoster ? `confirmed-${confirmedRoster.members.length}` : "editable"}
		</div>
	),
}));

vi.mock("../../booking-payment/components/BookingPaymentPanel", () => ({
	BookingPaymentPanel: ({ booking }: { booking: { id: string } }) => (
		<div data-testid="booking-payment-panel">{booking.id}</div>
	),
}));

vi.mock("../../booking-equipment/services/booking-equipment.service", () => ({
	bookingEquipmentService: {
		listForTrip: vi.fn(),
		addBookingItem: vi.fn(),
		removeBookingItem: vi.fn(),
	},
}));

vi.mock("../../booking-members/components/TripMemberRoster", () => ({
	TripMemberRoster: ({ tripId }: { tripId: string }) => (
		<div data-testid="operational-trip-roster">{tripId}</div>
	),
}));
const mockTrip: TripDetails = {
	id: "trip-abc",
	hostId: "host-1",
	title: "Chinh Phục Đỉnh Núi Bidoup",
	description: "Mô tả hành trình",
	coverImageUrl: null,
	itinerary: null,
	includes: null,
	excludes: null,
	tripType: "overnight",
	durationNights: 1,
	startsAt: "2099-09-28T06:00:00.000Z",
	endsAt: "2099-09-29T17:00:00.000Z",
	meetingPoint: { type: "Point", coordinates: [108.45, 11.94] },
	meetingAt: null,
	bookingDeadline: "2099-09-26T23:00:00.000Z",
	capacityMin: 8,
	capacityMax: 16,
	seatsTaken: 10,
	remainingSeats: 6,
	pricePerPerson: 1850000,
	cancellationPolicy: null,
	status: "published",
	cancellationReason: null,
	cancelledAt: null,
	difficulty: "moderate",
	weatherRiskLevel: "green",
	registrationRisk: {
		status: "available",
		assessmentId: "risk-1",
		level: "green",
		assessedAt: "2026-09-25T00:00:00.000Z",
		ruleVersionId: "rule-1",
		factors: [
			{
				key: "rainfall",
				label: "Rainfall",
				value: 4,
				level: "green",
				weight: 0.3,
				score: 0,
			},
		],
		advice: "Điều kiện phù hợp để đăng ký.",
		recommendations: ["Mang áo mưa nhẹ"],
	},
	isBookable: true,
	createdAt: "2026-08-25T00:00:00.000Z",
	updatedAt: "2026-08-25T00:00:00.000Z",
	waypoints: [],
};

const defaultBookTripState = {
	book: vi.fn(),
	retry: vi.fn(),
	clearConflict: vi.fn(),
	reset: vi.fn(),
	updateBookingTotal: vi.fn(),
	isBooking: false,
	isSuccess: false,
	booking: null,
	error: null,
	fieldErrors: {},
	isConflict: false,
	canRetry: false,
	lastInput: null,
};

const cancelledBookingDetails: BookingDetails = {
	id: "booking-cancelled",
	tripId: mockTrip.id,
	userId: "camper-1",
	numPeople: 1,
	status: "cancelled",
	paymentStatus: "not_required",
	holdExpiresAt: null,
	tripStartsAtSnapshot: mockTrip.startsAt,
	tripEndsAtSnapshot: mockTrip.endsAt,
	basePrice: "0.00",
	totalAmount: "0.00",
	cancellationPolicySnapshot: null,
	createdAt: "2026-09-01T00:00:00Z",
	tripPresentation: null,
	members: [],
	equipmentItems: [],
};

const defaultTripBookingState = {
	booking: null,
	isLoading: false,
	error: null,
	retry: vi.fn(),
};

const defaultTripOperationsState = {
	isSubmitting: false,
	error: null,
	successMessage: null,
	updatedTrip: null,
	reschedule: vi.fn(),
	cancel: vi.fn(),
	retry: vi.fn(),
	reset: vi.fn(),
};

describe("TripDetailPage", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(useBookTrip).mockReturnValue({ ...defaultBookTripState });
		vi.mocked(useTripBooking).mockReturnValue({ ...defaultTripBookingState });
		vi.mocked(useTripOperations).mockReturnValue({
			...defaultTripOperationsState,
		});
	});

	it("opens photo editing from the header for the owner of a published trip", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: { ...mockTrip, bookingDeadline: "2000-01-01T00:00:00Z" },
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		const { container } = render(
			<TripDetailPage
				tripId={mockTrip.id}
				onBackToList={vi.fn()}
				canManageTrips
				currentUserId={mockTrip.hostId}
			/>
		);
		expect(container.querySelector('input[type="file"]')).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa ảnh" }));
		expect(screen.getByRole("dialog", { name: "Chỉnh sửa ảnh chuyến đi" })).toBeVisible();
		expect(screen.getByLabelText("Thêm ảnh")).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
		expect(container.querySelector('input[type="file"]')).not.toBeInTheDocument();
	});

	it("hides photo editing after departure when the trip still has published status", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: { ...mockTrip, startsAt: "2000-01-01T00:00:00Z", endsAt: "2000-01-02T00:00:00Z" },
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		render(
			<TripDetailPage
				tripId={mockTrip.id}
				onBackToList={vi.fn()}
				canManageTrips
				currentUserId={mockTrip.hostId}
			/>
		);
		expect(screen.queryByRole("button", { name: "Chỉnh sửa ảnh" })).not.toBeInTheDocument();
	});

	it("opens the trip edit page from the header for the owner of a draft", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: { ...mockTrip, status: "draft" },
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		const edit = vi.fn();
		render(
			<TripDetailPage
				tripId={mockTrip.id}
				onBackToList={vi.fn()}
				canManageTrips
				currentUserId={mockTrip.hostId}
				onEditTrip={edit}
			/>
		);
		fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa chuyến đi" }));
		expect(edit).toHaveBeenCalledExactlyOnceWith(mockTrip.id);
		expect(screen.queryByRole("button", { name: "Chỉnh sửa ảnh" })).not.toBeInTheDocument();
	});

	it("uses cancelled detail state over the same Booking's stale creation result and refreshes capacity", () => {
		const retry = vi.fn();
		const retryBookingRestore = vi.fn();
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry,
		});
		const created = {
			id: "booking-cancelled",
			tripId: mockTrip.id,
			userId: "camper-1",
			numPeople: 1,
			status: "confirmed" as const,
			paymentStatus: "not_required" as const,
			holdExpiresAt: null,
			tripStartsAtSnapshot: mockTrip.startsAt,
			tripEndsAtSnapshot: mockTrip.endsAt,
			basePrice: "0.00",
			totalAmount: "0.00",
			cancellationPolicySnapshot: null,
			createdAt: "2026-09-01T00:00:00Z",
		};
		vi.mocked(useBookTrip).mockReturnValue({
			...defaultBookTripState,
			booking: created,
		});
		vi.mocked(useTripBooking).mockReturnValue({
			booking: { ...cancelledBookingDetails, status: "confirmed" },
			isLoading: false,
			error: null,
			retry: retryBookingRestore,
		});
		const view = render(
			<TripDetailPage
				tripId={mockTrip.id}
				onBackToList={vi.fn()}
				restoredBookingDetails={cancelledBookingDetails}
			/>
		);
		expect(document.querySelector('[data-booking-state="cancelled"]')).toBeInTheDocument();
		expect(retry).toHaveBeenCalledTimes(1);
		expect(retryBookingRestore).toHaveBeenCalledTimes(1);
		vi.mocked(useTripBooking).mockReturnValue({
			booking: cancelledBookingDetails,
			isLoading: false,
			error: null,
			retry: retryBookingRestore,
		});
		view.rerender(
			<TripDetailPage
				tripId={mockTrip.id}
				onBackToList={vi.fn()}
				restoredBookingDetails={{ ...cancelledBookingDetails }}
			/>
		);
		expect(retry).toHaveBeenCalledTimes(1);
		expect(retryBookingRestore).toHaveBeenCalledTimes(1);
	});

	it("lets fresh server data override stale navigation state", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		vi.mocked(useTripBooking).mockReturnValue({
			...defaultTripBookingState,
			booking: cancelledBookingDetails,
		});

		render(
			<TripDetailPage
				tripId={mockTrip.id}
				onBackToList={vi.fn()}
				restoredBookingDetails={{
					...cancelledBookingDetails,
					status: "confirmed",
				}}
			/>
		);

		expect(document.querySelector('[data-booking-state="cancelled"]')).toBeInTheDocument();
	});

	it("restores a cancelled Booking on a full load without navigation state", () => {
		const book = vi.fn();
		const storageSet = vi.spyOn(Storage.prototype, "setItem");
		vi.mocked(useTripDetail).mockReturnValue({
			trip: { ...mockTrip, seatsTaken: 9, remainingSeats: 7 },
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		vi.mocked(useBookTrip).mockReturnValue({ ...defaultBookTripState, book });
		vi.mocked(useTripBooking).mockReturnValue({
			...defaultTripBookingState,
			booking: cancelledBookingDetails,
		});

		render(<TripDetailPage tripId={mockTrip.id} onBackToList={vi.fn()} />);

		expect(document.querySelector('[data-booking-state="cancelled"]')).toBeInTheDocument();
		expect(screen.getByTestId("trip-remaining-seats")).toHaveTextContent("7 chỗ");
		expect(screen.queryByRole("button", { name: /đặt chỗ ngay/i })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /tạo đặt chỗ khác/i })).not.toBeInTheDocument();
		expect(book).not.toHaveBeenCalled();
		expect(storageSet).not.toHaveBeenCalled();
		storageSet.mockRestore();
	});

	it("blocks creation and shows a truthful error when Booking restoration fails", () => {
		const book = vi.fn();
		const retryBookingRestore = vi.fn();
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		vi.mocked(useBookTrip).mockReturnValue({ ...defaultBookTripState, book });
		vi.mocked(useTripBooking).mockReturnValue({
			booking: null,
			isLoading: false,
			error: {
				kind: "retryable",
				message: "Không thể tải danh sách đơn đặt chỗ. Vui lòng thử lại.",
				canRetry: true,
			},
			retry: retryBookingRestore,
		});

		render(<TripDetailPage tripId={mockTrip.id} onBackToList={vi.fn()} />);

		expect(screen.getByRole("alert")).toHaveTextContent("Không thể xác minh đơn đặt chỗ");
		expect(screen.queryByRole("button", { name: /đặt chỗ ngay/i })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
		expect(retryBookingRestore).toHaveBeenCalledTimes(1);
		expect(book).not.toHaveBeenCalled();
	});

	it("renders loading state", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: null,
			isLoading: true,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});

		render(<TripDetailPage tripId="trip-abc" onBackToList={vi.fn()} />);

		expect(screen.getByTestId("trip-detail-loading")).toBeInTheDocument();
	});

	it("renders not found state", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: null,
			isLoading: false,
			error: "Chuyến đi không tồn tại hoặc đã kết thúc.",
			isNotFound: true,
			retry: vi.fn(),
		});

		const onBackToList = vi.fn();
		render(<TripDetailPage tripId="invalid-id" onBackToList={onBackToList} />);

		expect(screen.getByTestId("trip-not-found")).toBeInTheDocument();
		expect(screen.getByText("Chuyến đi không tồn tại hoặc đã kết thúc")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "Xem các chuyến đi khác" }));
		expect(onBackToList).toHaveBeenCalled();
	});

	it("renders error state and triggers retry", () => {
		const retryMock = vi.fn();
		vi.mocked(useTripDetail).mockReturnValue({
			trip: null,
			isLoading: false,
			error: "Không thể tải thông tin chuyến đi. Vui lòng thử lại.",
			isNotFound: false,
			retry: retryMock,
		});

		render(<TripDetailPage tripId="trip-abc" onBackToList={vi.fn()} />);

		expect(screen.getByRole("alert")).toBeInTheDocument();
		expect(screen.getByRole("alert")).toHaveTextContent("Không thể tải thông tin chuyến đi");

		fireEvent.click(screen.getByRole("button", { name: "Tải lại" }));
		expect(retryMock).toHaveBeenCalled();
	});

	it("renders trip detail content and allows navigating back", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});

		const onBackToList = vi.fn();
		render(<TripDetailPage tripId="trip-abc" onBackToList={onBackToList} />);

		expect(screen.getByText("Chinh Phục Đỉnh Núi Bidoup")).toBeInTheDocument();

		fireEvent.click(
			screen.getAllByRole("button", {
				name: "Quay lại danh sách chuyến đi",
			})[0]
		);
		expect(onBackToList).toHaveBeenCalled();

		expect(screen.queryByRole("button", { name: "Trang chủ" })).not.toBeInTheDocument();
	});

	it("uses the source-specific back label and hides the home action when returning to Host Dashboard", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});

		render(
			<TripDetailPage
				tripId="trip-abc"
				onBackToList={vi.fn()}
				backLabel="Quay về tổng quan vận hành"
			/>
		);

		expect(screen.getByRole("button", { name: "Quay về tổng quan vận hành" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Trang chủ" })).not.toBeInTheDocument();
	});

	it("delegates to onBook prop when provided", async () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});

		const onBook = vi.fn();
		render(<TripDetailPage tripId="trip-abc" onBackToList={vi.fn()} onBook={onBook} />);

		fireEvent.click(screen.getByRole("button", { name: /đặt chỗ ngay/i }));
		expect(onBook).toHaveBeenCalledWith("trip-abc", 1);
	});

	it("uses useBookTrip and re-fetches trip on booking success", async () => {
		const retryTripDetail = vi.fn();
		const bookMock = vi.fn().mockResolvedValueOnce({
			id: "booking-1",
			tripId: "trip-abc",
			numPeople: 1,
			status: "confirmed",
		});

		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: retryTripDetail,
		});

		vi.mocked(useBookTrip).mockReturnValue({
			...defaultBookTripState,
			book: bookMock,
		});

		render(<TripDetailPage tripId="trip-abc" onBackToList={vi.fn()} />);

		fireEvent.click(screen.getByRole("button", { name: /đặt chỗ ngay/i }));
		expect(bookMock).toHaveBeenCalledWith({ tripId: "trip-abc", numPeople: 1 });
		await vi.waitFor(() => {
			expect(retryTripDetail).toHaveBeenCalled();
		});
	});

	it("renders capacity from the authoritative Trip refresh after Booking success (BR-264)", async () => {
		const refreshedTrip = {
			...mockTrip,
			seatsTaken: 11,
			remainingSeats: 5,
			updatedAt: "2026-09-27T01:00:00.000Z",
		};
		vi.mocked(useTripDetail).mockImplementation(function useAuthoritativeTripDetail() {
			const [trip, setTrip] = useState(mockTrip);
			return {
				trip,
				isLoading: false,
				error: null,
				isNotFound: false,
				retry: async () => setTrip(refreshedTrip),
			};
		});
		vi.mocked(useBookTrip).mockReturnValue({
			...defaultBookTripState,
			book: vi.fn().mockResolvedValueOnce({ id: "booking-1" }),
		});

		render(<TripDetailPage tripId="trip-abc" onBackToList={vi.fn()} />);
		expect(screen.getByTestId("trip-remaining-seats")).toHaveTextContent("6 chỗ");

		fireEvent.click(screen.getByRole("button", { name: /đặt chỗ ngay/i }));

		await vi.waitFor(() => {
			expect(screen.getByTestId("trip-remaining-seats")).toHaveTextContent("5 chỗ");
		});
	});

	it("passes the authoritative Booking response through to the result UI", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		vi.mocked(useBookTrip).mockReturnValue({
			...defaultBookTripState,
			isSuccess: true,
			booking: {
				id: "booking-page-1",
				tripId: mockTrip.id,
				userId: "camper-1",
				numPeople: 2,
				status: "pending_payment",
				paymentStatus: "unpaid",
				holdExpiresAt: "2099-09-26T12:15:00.000Z",
				tripStartsAtSnapshot: mockTrip.startsAt,
				tripEndsAtSnapshot: mockTrip.endsAt,
				basePrice: "765432.00",
				totalAmount: "765432.00",
				cancellationPolicySnapshot: null,
				createdAt: "2099-09-26T12:00:00.000Z",
			},
		});

		render(<TripDetailPage tripId="trip-abc" onBackToList={vi.fn()} />);

		expect(document.querySelector("[data-booking-state]")).toHaveTextContent("Chờ thanh toán");
		expect(screen.getByTestId("authoritative-booking-price")).toHaveTextContent(/765\.432/);
	});

	it("passes Booking detail navigation through the page", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		vi.mocked(useBookTrip).mockReturnValue({
			...defaultBookTripState,
			booking: {
				id: "booking-page-1",
				tripId: mockTrip.id,
				userId: "camper-1",
				numPeople: 1,
				status: "confirmed",
				paymentStatus: "not_required",
				holdExpiresAt: null,
				tripStartsAtSnapshot: mockTrip.startsAt,
				tripEndsAtSnapshot: mockTrip.endsAt,
				basePrice: "100000.00",
				totalAmount: "100000.00",
				cancellationPolicySnapshot: null,
				createdAt: "2026-09-26T12:00:00.000Z",
			},
		});
		const onViewBookingDetails = vi.fn();
		render(
			<TripDetailPage
				tripId="trip-abc"
				onBackToList={vi.fn()}
				onViewBookingDetails={onViewBookingDetails}
			/>
		);
		fireEvent.click(screen.getByRole("button", { name: "Xem chi tiết đặt chỗ" }));
		expect(onViewBookingDetails).toHaveBeenCalledWith("booking-page-1");
	});

	it("restores an authoritative Booking after returning from a refreshed detail route", () => {
		const book = vi.fn();
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		vi.mocked(useBookTrip).mockReturnValue({ ...defaultBookTripState, book });
		vi.mocked(useTripBooking).mockReturnValue({
			...defaultTripBookingState,
			isLoading: true,
		});

		render(
			<TripDetailPage
				tripId="trip-abc"
				onBackToList={vi.fn()}
				canManageTrips={true}
				currentUserId="host-2"
			/>
		);

		expect(screen.queryByRole("button", { name: "Đổi lịch" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Huỷ chuyến" })).not.toBeInTheDocument();
	});

	it("renders the server-restored expired Booking with server capacity and no active actions", () => {
		const expiredBooking: BookingDetails = {
			...cancelledBookingDetails,
			id: "booking-expired",
			status: "expired",
			paymentStatus: "paid",
			holdExpiresAt: "2020-01-01T00:00:00.000Z",
		};
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		vi.mocked(useBookTrip).mockReturnValue({
			...defaultBookTripState,
			book: vi.fn(),
		});
		vi.mocked(useTripBooking).mockReturnValue({
			...defaultTripBookingState,
			booking: expiredBooking,
		});

		render(<TripDetailPage tripId={mockTrip.id} onBackToList={vi.fn()} />);

		const expiredPanel = screen.getByText("Đơn đặt chỗ đã hết hạn").closest("section");
		expect(expiredPanel).toHaveAttribute("data-booking-state", "expired");
		expect(expiredPanel).toHaveClass("border-rose-200", "bg-rose-50");
		expect(expiredPanel).not.toHaveTextContent("Đã tạo đặt chỗ thành công");
		expect(screen.getByTestId("trip-remaining-seats")).toHaveTextContent("6 chỗ");
		expect(screen.queryByRole("button", { name: /đặt chỗ ngay/i })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Thanh toán ngay" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Yêu cầu hủy đơn" })).not.toBeInTheDocument();
	});

	it("displays conflict dialog and reloads authoritative state on conflict reload (BR-210)", () => {
		const retryTripDetail = vi.fn();
		const retryBookingRestore = vi.fn();
		const clearConflict = vi.fn();
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: retryTripDetail,
		});
		vi.mocked(useTripBooking).mockReturnValue({
			...defaultTripBookingState,
			retry: retryBookingRestore,
		});
		vi.mocked(useBookTrip).mockReturnValue({
			...defaultBookTripState,
			clearConflict,
			error: "Số chỗ vừa có thay đổi",
			isConflict: true,
			retry: vi.fn(),
		});

		render(
			<TripDetailPage
				tripId="trip-abc"
				onBackToList={vi.fn()}
				canManageTrips={true}
				currentUserId="host-1"
			/>
		);

		fireEvent.click(screen.getByRole("button", { name: /tải lại dữ liệu/i }));
		expect(clearConflict).toHaveBeenCalledTimes(1);
		expect(retryTripDetail).toHaveBeenCalledTimes(1);
		expect(retryBookingRestore).toHaveBeenCalledTimes(1);
	});

	it("lets the owning host open edit flow for pending approval trips", () => {
		const onEditTrip = vi.fn();
		vi.mocked(useTripDetail).mockReturnValue({
			trip: { ...mockTrip, status: "pending_approval" },
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});

		render(
			<TripDetailPage
				tripId="trip-abc"
				onBackToList={vi.fn()}
				canManageTrips={true}
				currentUserId="host-1"
				onEditTrip={onEditTrip}
			/>
		);

		fireEvent.click(screen.getByRole("button", { name: /mở màn hình chỉnh sửa/i }));
		expect(onEditTrip).toHaveBeenCalledWith("trip-abc");
	});

	it("routes the owning Host to Porter management instead of rendering request UI inline", () => {
		const onManagePorters = vi.fn();
		vi.mocked(useTripDetail).mockReturnValue({
			trip: { ...mockTrip, hostId: "host-1" },
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});

		render(
			<TripDetailPage
				tripId="trip-abc"
				onBackToList={vi.fn()}
				canManageTrips={true}
				currentUserId="host-1"
				onManagePorters={onManagePorters}
			/>
		);

		expect(screen.getByTestId("host-porter-management-entry")).toBeInTheDocument();
		expect(screen.queryByLabelText("Vai trò Porter")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Quản lý Porter" }));
		expect(onManagePorters).toHaveBeenCalledWith("trip-abc");
	});

	it("mounts the operational roster only when the authorized role context requests it", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		const { rerender } = render(<TripDetailPage tripId="trip-abc" onBackToList={vi.fn()} />);
		expect(screen.queryByTestId("operational-trip-roster")).not.toBeInTheDocument();
		rerender(
			<TripDetailPage tripId="trip-abc" onBackToList={vi.fn()} showOperationalRoster={true} />
		);
		expect(screen.getByTestId("operational-trip-roster")).toHaveTextContent("trip-abc");
	});

	it("switches between overview and roster tabs when operational roster is enabled", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: mockTrip,
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		render(
			<TripDetailPage tripId="trip-abc" onBackToList={vi.fn()} showOperationalRoster={true} />
		);
		expect(screen.getByRole("button", { name: /Thông tin chuyến đi/ })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /Điểm danh & Hoàn tất/ })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: /Điểm danh & Hoàn tất/ }));
		expect(screen.getByTestId("operational-trip-roster")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: /Thông tin chuyến đi/ }));
		expect(screen.getByText("Chinh Phục Đỉnh Núi Bidoup")).toBeInTheDocument();
	});

	it("hides roster tab if logged-in Host is not the owning Host of this trip", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: { ...mockTrip, hostId: "host-1" },
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		render(
			<TripDetailPage
				tripId="trip-abc"
				onBackToList={vi.fn()}
				showOperationalRoster={true}
				canManageTrips={true}
				currentUserId="other-host"
			/>
		);
		expect(screen.queryByRole("button", { name: /Điểm danh & Hoàn tất/ })).not.toBeInTheDocument();
		expect(screen.queryByTestId("operational-trip-roster")).not.toBeInTheDocument();
	});

	it("shows roster tab if logged-in Host is the owning Host of this trip", () => {
		vi.mocked(useTripDetail).mockReturnValue({
			trip: { ...mockTrip, hostId: "host-1" },
			isLoading: false,
			error: null,
			isNotFound: false,
			retry: vi.fn(),
		});
		render(
			<TripDetailPage
				tripId="trip-abc"
				onBackToList={vi.fn()}
				showOperationalRoster={true}
				canManageTrips={true}
				currentUserId="host-1"
			/>
		);
		expect(screen.getByRole("button", { name: /Điểm danh & Hoàn tất/ })).toBeInTheDocument();
	});
	it.each([
		["cancelled", "booking-cancelled", true],
		["confirmed", "booking-cancelled", false],
		["cancelled", "different-booking", false],
	] as const)(
		"honors rebook navigation only for an authoritative cancelled matching Booking (%s/%s)",
		(status, rebookId, allowed) => {
			const previousUrl = window.location.href;
			window.history.replaceState({}, "", `/trips/${mockTrip.id}?rebook=${rebookId}`);
			try {
				vi.mocked(useTripDetail).mockReturnValue({
					trip: mockTrip,
					isLoading: false,
					error: null,
					isNotFound: false,
					retry: vi.fn(),
				});
				vi.mocked(useTripBooking).mockReturnValue({
					...defaultTripBookingState,
					booking: { ...cancelledBookingDetails, status },
				});
				render(<TripDetailPage tripId={mockTrip.id} onBackToList={vi.fn()} />);
				const action = screen.queryByRole("button", { name: /Đặt chỗ ngay/ });
				if (allowed) expect(action).toBeEnabled();
				else expect(action).not.toBeInTheDocument();
			} finally {
				window.history.replaceState({}, "", previousUrl);
			}
		}
	);
});
