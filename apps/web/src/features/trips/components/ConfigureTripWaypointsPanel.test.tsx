import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "../../../shared/components/Toast";
import type { CreatedTrekkingRoute, RouteCheckpoint } from "../../trekking-routes/types";
import { tripsService } from "../services/trips.service";
import type { Trip } from "../types";
import { ConfigureTripWaypointsPanel } from "./ConfigureTripWaypointsPanel";
import { toDateTimeLocalInputValue } from "./TripDateTimePicker";

vi.mock("../../../shared/components/Toast", () => ({ toast: { success: vi.fn() } }));

vi.mock("../services/trips.service", () => ({
	tripsService: {
		createWaypoint: vi.fn(),
		updateWaypoint: vi.fn(),
		deleteWaypoint: vi.fn(),
		submitForApproval: vi.fn(),
		getById: vi.fn(),
		// Step 2 forecasts the Trip days automatically; no forecast keeps submission unblocked.
		forecastWeather: vi.fn().mockResolvedValue(null),
		getSubmittedWeatherForecast: vi.fn().mockResolvedValue(null),
		generateWeatherAdvice: vi.fn(),
	},
}));

const checkpoint: RouteCheckpoint = {
	id: "44444444-4444-4444-8444-444444444444",
	routeId: "22222222-2222-4222-8222-222222222222",
	name: "Ridge camp checkpoint",
	location: { type: "Point", coordinates: [108.24, 16.05] },
	radiusMeters: 50,
	type: "rest",
	expectedArrivalOffset: 120,
	instructions: "Rest here",
	nearbyWaterOrShelter: true,
	routePosition: 0.5,
	createdAt: "2026-09-01T00:00:00.000Z",
	updatedAt: "2026-09-01T00:00:00.000Z",
};

const route: CreatedTrekkingRoute = {
	id: "22222222-2222-4222-8222-222222222222",
	name: "Bidoup route",
	description: null,
	geometry: {
		type: "LineString",
		coordinates: [
			[108.22, 16.04],
			[108.24, 16.05],
			[108.25, 16.06],
		],
	},
	difficulty: "moderate",
	expectedDurationMinutes: 480,
	lengthMeters: 5000,
	status: "active",
	createdAt: "2026-09-01T00:00:00.000Z",
	updatedAt: "2026-09-01T00:00:00.000Z",
};

let checkpointState = {
	items: [checkpoint],
	isLoading: false,
	error: "",
	reload: vi.fn(),
};

vi.mock("../../trekking-routes/hooks/useRouteCheckpoints", () => ({
	useRouteCheckpoints: () => checkpointState,
}));

const draftTrip: Trip = {
	id: "33333333-3333-4333-8333-333333333333",
	hostId: "11111111-1111-4111-8111-111111111111",
	routeId: "22222222-2222-4222-8222-222222222222",
	title: "Bidoup draft",
	description: null,
	coverImageUrl: null,
	itinerary: null,
	includes: null,
	excludes: null,
	tripType: "day_trip",
	durationNights: 0,
	startsAt: "2026-10-01T02:00:00.000Z",
	endsAt: "2026-10-01T10:00:00.000Z",
	meetingPoint: { type: "Point", coordinates: [108.22, 16.04] },
	meetingAt: null,
	bookingDeadline: "2026-09-30T02:00:00.000Z",
	capacityMin: 2,
	capacityMax: 12,
	seatsTaken: 0,
	pricePerPerson: 0,
	cancellationPolicy: null,
	status: "draft",
	createdAt: "2026-09-22T00:00:00.000Z",
	updatedAt: "2026-09-22T00:00:00.000Z",
	waypoints: [
		{
			id: "66666666-6666-4666-8666-666666666666",
			tripId: "33333333-3333-4333-8333-333333333333",
			checkpointId: null,
			type: "start",
			name: "Trailhead",
			location: { type: "Point", coordinates: [108.22, 16.04] },
			dayNumber: 1,
			sequenceOrder: 1,
			plannedAt: "2026-10-01T02:00:00.000Z",
			durationMinutes: null,
			metadata: null,
		},
		{
			id: "77777777-7777-4777-8777-777777777777",
			tripId: "33333333-3333-4333-8333-333333333333",
			checkpointId: null,
			type: "finish",
			name: "Exit",
			location: { type: "Point", coordinates: [108.25, 16.06] },
			dayNumber: 1,
			sequenceOrder: 2,
			plannedAt: "2026-10-01T10:00:00.000Z",
			durationMinutes: null,
			metadata: null,
		},
	],
};

function clickRouteAt(x: number, y: number) {
	const map = screen.getByTestId("trip-waypoint-location-map");
	vi.spyOn(map, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 500));
	fireEvent.click(map, { clientX: x, clientY: y });
}

describe("ConfigureTripWaypointsPanel", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		checkpointState = {
			items: [checkpoint],
			isLoading: false,
			error: "",
			reload: vi.fn(),
		};
	});

	it.each(["start", "finish"] as const)("can move the trip %s inside the route", async (type) => {
		const index = type === "start" ? 0 : 1;
		vi.mocked(tripsService.updateWaypoint).mockResolvedValue(draftTrip);
		render(<ConfigureTripWaypointsPanel trip={draftTrip} route={route} />);

		expect(
			screen.queryByRole("button", { name: /Chọn vị trí tuyến|cố định/ })
		).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: `Mở chỉnh sửa điểm dừng ${index + 1}` }));
		clickRouteAt(623, 250);
		fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

		await waitFor(() =>
			expect(tripsService.updateWaypoint).toHaveBeenCalledWith(
				draftTrip.id,
				draftTrip.waypoints[index].id,
				expect.objectContaining({
					type,
					location: {
						type: "Point",
						coordinates: [expect.closeTo(108.24, 4), expect.closeTo(16.05, 4)],
					},
					metadata: { routeOrder: expect.stringMatching(/^0\./) },
				})
			)
		);
		expect(tripsService.createWaypoint).not.toHaveBeenCalled();
	});

	it("saves a new route point to the database, then submits the stored waypoints", async () => {
		const savedRest = {
			...draftTrip.waypoints[0],
			id: "99999999-9999-4999-8999-999999999999",
			type: "rest" as const,
			name: "",
			location: { type: "Point" as const, coordinates: [108.24, 16.05] as [number, number] },
			sequenceOrder: 2,
			plannedAt: "2026-10-01T05:00:00.000Z",
			metadata: { routeOrder: "0.5" },
		};
		const savedTrip: Trip = {
			...draftTrip,
			waypoints: [
				draftTrip.waypoints[0],
				savedRest,
				{ ...draftTrip.waypoints[1], sequenceOrder: 3 },
			],
		};
		vi.mocked(tripsService.createWaypoint).mockResolvedValue(savedTrip);
		vi.mocked(tripsService.submitForApproval).mockResolvedValue({
			...savedTrip,
			status: "pending_approval",
		});
		render(<ConfigureTripWaypointsPanel trip={draftTrip} route={route} />);

		clickRouteAt(623, 250);
		fireEvent.change(screen.getByLabelText("Thời gian điểm dừng 2"), {
			target: { value: "2026-10-01T12:00" },
		});
		expect(screen.getByText("Chưa lưu")).toBeVisible();
		expect(screen.getByRole("button", { name: "Gửi duyệt" })).toBeDisabled();

		fireEvent.click(screen.getByRole("button", { name: "Lưu điểm dừng" }));

		await waitFor(() =>
			expect(tripsService.createWaypoint).toHaveBeenCalledWith(
				draftTrip.id,
				expect.objectContaining({
					type: "rest",
					name: "",
					location: expect.objectContaining({
						coordinates: [expect.closeTo(108.24, 4), expect.closeTo(16.05, 4)],
					}),
					plannedAt: expect.any(String),
					metadata: { routeOrder: expect.any(String) },
				})
			)
		);
		await waitFor(() => expect(screen.queryByText("Chưa lưu")).not.toBeInTheDocument());

		fireEvent.click(screen.getByRole("button", { name: "Gửi duyệt" }));
		await waitFor(() =>
			expect(tripsService.submitForApproval).toHaveBeenCalledWith(draftTrip.id, {})
		);
		expect(await screen.findByTestId("configure-trip-status")).toHaveTextContent("Chờ duyệt");
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				"Lịch trình đã được lưu và chuyến đi đang chờ duyệt."
			)
		);
		expect(
			screen.queryByText("Lịch trình đã được lưu và chuyến đi đang chờ duyệt.")
		).not.toBeInTheDocument();
	});

	it("deletes a saved stop waypoint from the database", async () => {
		const stop = {
			...draftTrip.waypoints[0],
			id: "99999999-9999-4999-8999-999999999999",
			type: "rest" as const,
			name: "Picnic",
			sequenceOrder: 2,
			plannedAt: "2026-10-01T05:00:00.000Z",
			metadata: { routeOrder: "0.5" },
		};
		vi.mocked(tripsService.deleteWaypoint).mockResolvedValue(draftTrip);
		render(
			<ConfigureTripWaypointsPanel
				trip={{ ...draftTrip, waypoints: [draftTrip.waypoints[0], stop, draftTrip.waypoints[1]] }}
			/>
		);

		fireEvent.click(screen.getByRole("button", { name: "Mở chỉnh sửa điểm dừng 2" }));
		fireEvent.click(screen.getByRole("button", { name: "Xóa" }));

		await waitFor(() =>
			expect(tripsService.deleteWaypoint).toHaveBeenCalledWith(draftTrip.id, stop.id)
		);
		await waitFor(() => expect(screen.queryByText(/Picnic/)).not.toBeInTheDocument());
	});

	it("does not offer overnight stops on a day trip", () => {
		render(<ConfigureTripWaypointsPanel trip={draftTrip} route={route} />);

		clickRouteAt(623, 250);

		const options = Array.from(
			(screen.getByLabelText("Điểm dừng 2") as HTMLSelectElement).options
		).map((option) => option.value);
		expect(options).not.toContain("overnight");
	});

	it("validates the waypoint time before saving it", () => {
		render(<ConfigureTripWaypointsPanel trip={draftTrip} route={route} />);

		clickRouteAt(623, 250);
		fireEvent.click(screen.getByRole("button", { name: "Lưu điểm dừng" }));

		expect(screen.getByText("Thời gian điểm dừng là bắt buộc.")).toBeVisible();
		expect(tripsService.createWaypoint).not.toHaveBeenCalled();
	});

	it("forecasts the Trip days and requires acknowledgement before submitting a Red forecast", async () => {
		vi.mocked(tripsService.forecastWeather).mockResolvedValueOnce({
			id: "forecast-red",
			tripId: draftTrip.id,
			status: "available",
			tripStartsAt: draftTrip.startsAt,
			tripEndsAt: draftTrip.endsAt,
			forecastFrom: draftTrip.startsAt,
			forecastTo: draftTrip.endsAt,
			coversWholeTrip: true,
			worstReading: null,
			riskLevel: "red",
			compositeScore: 1.5,
			criteriaScores: {
				rainfall: { value: 80, level: "red", weight: 0.3, score: 2 },
				wind: { value: 90, level: "red", weight: 0.25, score: 2 },
				temperature: { value: 22, level: "green", weight: 0.15, score: 0 },
				visibility: { value: 200, level: "red", weight: 0.15, score: 2 },
				thunderstorm: { value: true, level: "red", weight: 0.15, score: 2 },
			},
			advice: { text: "Nên đổi ngày.", actions: [], generatedAt: draftTrip.startsAt },
			horizonDays: 15,
			createdAt: draftTrip.startsAt,
		});
		vi.mocked(tripsService.submitForApproval).mockResolvedValue({
			...draftTrip,
			status: "pending_approval",
		});
		render(<ConfigureTripWaypointsPanel trip={draftTrip} route={route} />);

		expect(await screen.findByText("Nguy hiểm (Đỏ)")).toBeInTheDocument();
		expect(tripsService.forecastWeather).toHaveBeenCalledWith(draftTrip.id);
		const submit = screen.getByRole("button", { name: "Gửi duyệt" });
		expect(submit).toBeDisabled();

		fireEvent.click(screen.getByRole("checkbox", { name: /rủi ro thời tiết cao/ }));
		await waitFor(() => expect(submit).toBeEnabled());
		fireEvent.click(submit);

		await waitFor(() =>
			expect(tripsService.submitForApproval).toHaveBeenCalledWith(draftTrip.id, {
				acknowledgeWeatherRisk: true,
			})
		);
	});

	it("discards an unsaved new waypoint when its editor is closed", async () => {
		render(<ConfigureTripWaypointsPanel trip={draftTrip} route={route} />);

		clickRouteAt(623, 250);
		expect(screen.getByText("Chưa lưu")).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "Đóng form điểm dừng" }));

		expect(screen.queryByText("Chưa lưu")).not.toBeInTheDocument();
		// Submission waits for the automatic Trip forecast to finish.
		await waitFor(() => expect(screen.getByRole("button", { name: "Gửi duyệt" })).toBeEnabled());
	});

	it("keeps selected day-trip route points on day one before arrival time is chosen", () => {
		render(<ConfigureTripWaypointsPanel trip={draftTrip} route={route} />);

		clickRouteAt(623, 250);

		expect(screen.getAllByText("Ngày 1").length).toBeGreaterThanOrEqual(3);
	});

	it("deduplicates duplicated finish waypoints from existing draft data", () => {
		const finishWaypoint = draftTrip.waypoints[1];

		if (!finishWaypoint) {
			throw new Error("Expected finish waypoint to exist");
		}

		render(
			<ConfigureTripWaypointsPanel
				trip={{
					...draftTrip,
					waypoints: [
						...draftTrip.waypoints,
						{
							...finishWaypoint,
							id: "88888888-8888-4888-8888-888888888888",
						},
					],
				}}
				route={route}
			/>
		);

		expect(screen.getAllByText(/Kết thúc/)).toHaveLength(1);
	});

	it("shows empty checkpoint state while preserving custom location editing", () => {
		checkpointState = {
			items: [],
			isLoading: false,
			error: "",
			reload: vi.fn(),
		};

		render(<ConfigureTripWaypointsPanel trip={draftTrip} />);

		expect(screen.getByTestId("trip-waypoint-location-map")).toBeVisible();
		expect(screen.getByRole("button", { name: "Chọn điểm dừng trên bản đồ" })).toBeVisible();
	});

	it("shows blocked state and disables submit when Trip is already published", () => {
		render(<ConfigureTripWaypointsPanel trip={{ ...draftTrip, status: "published" }} />);

		expect(screen.getByText(/không thể cấu hình điểm dừng/)).toBeVisible();
		expect(screen.getByRole("button", { name: "Gửi duyệt" })).toBeDisabled();
	});

	it("blocks the legacy direct-write view after a Trip enters pending approval", () => {
		render(<ConfigureTripWaypointsPanel trip={{ ...draftTrip, status: "pending_approval" }} />);
		expect(screen.getByRole("button", { name: "Hoàn tất cập nhật" })).toBeDisabled();
		fireEvent.click(screen.getByRole("button", { name: "Mở chỉnh sửa điểm dừng 1" }));
		expect(screen.getByLabelText("Mô tả điểm dừng 1")).toBeDisabled();
		fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
		expect(tripsService.updateWaypoint).not.toHaveBeenCalled();
		expect(tripsService.submitForApproval).not.toHaveBeenCalled();
	});

	it("shows retry for a failed save without clearing form values", async () => {
		vi.mocked(tripsService.updateWaypoint).mockRejectedValue(new Error("conflict while saving"));
		render(<ConfigureTripWaypointsPanel trip={draftTrip} />);

		fireEvent.click(screen.getByRole("button", { name: "Mở chỉnh sửa điểm dừng 1" }));
		fireEvent.change(screen.getByLabelText("Mô tả điểm dừng 1"), {
			target: { value: "Keep me" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

		expect(await screen.findByRole("alert")).toHaveTextContent("Không thể cấu hình điểm dừng");
		expect(screen.getByLabelText("Mô tả điểm dừng 1")).toHaveValue("Keep me");
		expect(screen.getByRole("button", { name: "Thử lại" })).toBeVisible();
	});
	it("keeps itinerary edits local until Finish Update is pressed", async () => {
		const pending: Trip = { ...draftTrip, status: "pending_approval" };
		const stage = vi.fn();
		const finish = vi.fn().mockResolvedValue(pending);
		const { rerender } = render(
			<ConfigureTripWaypointsPanel
				trip={pending}
				onStageTripChange={stage}
				onFinalizeUpdate={finish}
			/>
		);
		fireEvent.click(screen.getByRole("button", { name: "Mở chỉnh sửa điểm dừng 1" }));
		fireEvent.change(screen.getByLabelText("Mô tả điểm dừng 1"), {
			target: { value: "Local description" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
		expect(stage).toHaveBeenCalledTimes(1);
		expect(tripsService.updateWaypoint).not.toHaveBeenCalled();
		expect(tripsService.createWaypoint).not.toHaveBeenCalled();
		expect(finish).not.toHaveBeenCalled();
		const preview = stage.mock.calls[0][0] as Trip;
		rerender(
			<ConfigureTripWaypointsPanel
				trip={preview}
				onStageTripChange={stage}
				onFinalizeUpdate={finish}
			/>
		);
		await waitFor(() =>
			expect(screen.getByRole("button", { name: "Hoàn tất cập nhật" })).toBeEnabled()
		);
		fireEvent.click(screen.getByRole("button", { name: "Hoàn tất cập nhật" }));
		await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
		expect(tripsService.submitForApproval).not.toHaveBeenCalled();
	});
	it("shows the next-stop time error immediately when choosing a time, before Save", async () => {
		const first = {
			...draftTrip.waypoints[0],
			id: "rest-one",
			type: "rest" as const,
			name: "",
			sequenceOrder: 2,
			plannedAt: "2026-10-01T05:00:00.000Z",
			metadata: { routeOrder: "0.3" },
		};
		const second = {
			...first,
			id: "rest-two",
			sequenceOrder: 3,
			plannedAt: "2026-10-01T06:00:00.000Z",
			metadata: { routeOrder: "0.6" },
		};
		render(
			<ConfigureTripWaypointsPanel
				trip={{
					...draftTrip,
					waypoints: [
						draftTrip.waypoints[0],
						first,
						second,
						{ ...draftTrip.waypoints[1], sequenceOrder: 4 },
					],
				}}
			/>
		);
		fireEvent.click(screen.getByRole("button", { name: "Mở chỉnh sửa điểm dừng 2" }));
		fireEvent.change(screen.getByLabelText("Thời gian điểm dừng 2"), {
			target: { value: toDateTimeLocalInputValue(new Date("2026-10-01T07:00:00.000Z")) },
		});
		expect(await screen.findByText("Thời gian phải trước điểm đứng sau trên tuyến")).toBeVisible();
		expect(tripsService.updateWaypoint).not.toHaveBeenCalled();
		fireEvent.change(screen.getByLabelText("Thời gian điểm dừng 2"), {
			target: { value: toDateTimeLocalInputValue(new Date("2026-10-01T05:30:00.000Z")) },
		});
		await waitFor(() =>
			expect(
				screen.queryByText("Thời gian phải trước điểm đứng sau trên tuyến")
			).not.toBeInTheDocument()
		);
	});
});
