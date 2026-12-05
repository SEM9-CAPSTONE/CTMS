import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TripDetails } from "../../trips/types";
import { useHostOperationalOverview } from "../hooks/useHostOperationalOverview";
import { buildHostOperationalOverview } from "../utils/host-operational-overview";
import { HostOperationalOverview } from "./HostOperationalOverview";

vi.mock("../hooks/useHostOperationalOverview", () => ({ useHostOperationalOverview: vi.fn() }));
vi.mock("./HostOperationalLandscape", () => ({ HostOperationalLandscape: () => null }));
vi.mock("./HostTripMap", () => ({
	HostTripMap: ({ trip }: { trip: TripDetails }) => <div data-testid="selected-map">{trip.id}</div>,
}));

vi.mock("./HostActiveTripMap", () => ({
	HostActiveTripMap: ({ tripId }: { tripId: string }) => (
		<div data-testid="selected-map">{tripId}</div>
	),
}));

const now = Date.parse("2026-10-15T09:00:00+07:00");
function trip(id: string): TripDetails {
	return {
		id,
		title: id,
		hostId: "host",
		description: null,
		coverImageUrl: null,
		itinerary: null,
		includes: null,
		excludes: null,
		tripType: "day_trip",
		durationNights: 0,
		startsAt: "2026-10-15T08:00:00+07:00",
		endsAt: "2026-10-15T17:00:00+07:00",
		meetingPoint: { type: "Point", coordinates: [108, 16] },
		meetingAt: null,
		bookingDeadline: "2026-10-14T00:00:00+07:00",
		capacityMin: 1,
		capacityMax: 15,
		seatsTaken: 0,
		remainingSeats: 15,
		pricePerPerson: 100000,
		cancellationPolicy: null,
		status: "ongoing",
		cancellationReason: null,
		cancelledAt: null,
		weatherRiskLevel: "green",
		isBookable: false,
		createdAt: "2026-10-01T00:00:00Z",
		updatedAt: "2026-10-01T00:00:00Z",
		waypoints: [],
	};
}
function setTrips(trips: TripDetails[]) {
	vi.mocked(useHostOperationalOverview).mockReturnValue({
		...buildHostOperationalOverview(trips, [], now),
		isLoading: false,
		isError: false,
		portersUnavailable: false,
		isRefreshing: false,
		updatedAt: now,
		refresh: vi.fn(),
	});
}

describe("HostOperationalOverview trip selection", () => {
	beforeEach(() => vi.clearAllMocks());
	it("shows simultaneous trips and switches the map and details to the selected trip", () => {
		setTrips([trip("abcd"), trip("abc")]);
		const navigate = vi.fn();
		render(<HostOperationalOverview hostId="host" onNavigateToTripDetail={navigate} />);
		expect(screen.getByRole("button", { name: /Đang diễn ra\s*2/ })).toHaveAttribute(
			"aria-pressed",
			"true"
		);
		expect(screen.getByRole("button", { name: "abcd15/10/2026" })).toHaveAttribute(
			"aria-pressed",
			"true"
		);
		fireEvent.click(screen.getByRole("button", { name: "abc15/10/2026" }));
		expect(screen.getByRole("button", { name: "abc15/10/2026" })).toHaveAttribute(
			"aria-pressed",
			"true"
		);
		expect(screen.getByTestId("selected-map")).toHaveTextContent("abc");
		fireEvent.click(screen.getByRole("button", { name: "Xem chi tiết chuyến đi" }));
		expect(navigate).toHaveBeenCalledWith("abc");
	});

	it("preserves the selection on refresh and falls back if the selected trip finishes", () => {
		setTrips([trip("abcd"), trip("abc")]);
		const { rerender } = render(<HostOperationalOverview hostId="host" />);
		fireEvent.click(screen.getByRole("button", { name: "abc15/10/2026" }));
		setTrips([trip("abcd"), trip("abc")]);
		rerender(<HostOperationalOverview hostId="host" />);
		expect(screen.getByTestId("selected-map")).toHaveTextContent("abc");
		setTrips([trip("abcd"), { ...trip("abc"), status: "completed" }]);
		rerender(<HostOperationalOverview hostId="host" />);
		expect(screen.getByTestId("selected-map")).toHaveTextContent("abcd");
		expect(screen.queryByRole("button", { name: "abc15/10/2026" })).not.toBeInTheDocument();
	});

	it("filters the trip list by status and selects the first trip of the chosen status", () => {
		setTrips([
			trip("live"),
			{ ...trip("soon"), status: "published", startsAt: "2026-10-20T06:00:00+07:00" },
		]);
		render(<HostOperationalOverview hostId="host" />);
		expect(screen.getByRole("button", { name: "live15/10/2026" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "soon20/10/2026" })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: /Sắp khởi hành\s*1/ }));
		expect(screen.queryByRole("button", { name: "live15/10/2026" })).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "soon20/10/2026" })).toHaveAttribute(
			"aria-pressed",
			"true"
		);
		expect(screen.getByTestId("selected-map")).toHaveTextContent("soon");
	});

	it("shows only ongoing trips and hides published filter in monitorParticipants mode", () => {
		setTrips([
			trip("live"),
			{ ...trip("soon"), status: "published", startsAt: "2026-10-20T06:00:00+07:00" },
		]);
		render(<HostOperationalOverview hostId="host" monitorParticipants />);
		expect(screen.getByRole("button", { name: "live15/10/2026" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /Sắp khởi hành/ })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "soon20/10/2026" })).not.toBeInTheDocument();
	});

	it("changes months using the arrows and keeps the status counts in sync", () => {
		setTrips([
			trip("Chuyến tháng mười"),
			{
				...trip("Chuyến tháng mười một"),
				status: "published",
				startsAt: "2026-11-02T08:00:00+07:00",
				endsAt: "2026-11-02T17:00:00+07:00",
			},
		]);
		render(<HostOperationalOverview hostId="host" showMonthNavigation />);
		expect(screen.getByText("10/2026")).toBeVisible();
		expect(screen.getByRole("button", { name: /Sắp khởi hành\s*0/ })).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "Tháng sau" }));
		expect(screen.getByText("11/2026")).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: /Sắp khởi hành\s*1/ }));
		expect(screen.getByTestId("selected-map")).toHaveTextContent("Chuyến tháng mười một");
		expect(screen.queryByRole("button", { name: "Tháng này" })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Tháng trước" }));
		expect(screen.getByText("10/2026")).toBeVisible();
		expect(screen.getByText("Chưa có chuyến sắp khởi hành")).toBeVisible();
	});

	it("renders the empty monitoring state without a second create button", () => {
		setTrips([]);
		render(<HostOperationalOverview hostId="host" showMonthNavigation />);
		expect(screen.getByText("Chưa có chuyến đi cần giám sát")).toBeVisible();
		expect(screen.queryByTestId("selected-map")).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Tạo chuyến đi" })).not.toBeInTheDocument();
	});
});
