import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import type { CreatedTrekkingRoute } from "../../trekking-routes/types";
import { type CreateTripFormValues, createTripFormSchema } from "../schema/create-trip.schema";
import { CreateTripForm, type CreateTripFormHandle } from "./CreateTripForm";

const activeRoute: CreatedTrekkingRoute = {
	id: "11111111-1111-4111-8111-111111111111",
	name: "Bidoup Trail",
	description: null,
	geometry: {
		type: "LineString",
		coordinates: [
			[108.22, 16.04],
			[108.25, 16.06],
		],
	},
	difficulty: "moderate",
	expectedDurationMinutes: 180,
	lengthMeters: 2500,
	status: "active",
	createdAt: "2026-09-01T00:00:00.000Z",
	updatedAt: "2026-09-01T00:00:00.000Z",
};

const fiveKilometerRoute: CreatedTrekkingRoute = {
	...activeRoute,
	id: "22222222-2222-4222-8222-222222222222",
	name: "Five Kilometer Trail",
	expectedDurationMinutes: 50,
	lengthMeters: 5000,
};

function renderForm(overrides: Partial<React.ComponentProps<typeof CreateTripForm>> = {}) {
	const props: React.ComponentProps<typeof CreateTripForm> = {
		activeRoutes: [activeRoute],
		isRouteLoading: false,
		routeError: "",
		isSubmitting: false,
		error: null,
		onSubmit: vi.fn().mockResolvedValue(null),
		onRetry: vi.fn().mockResolvedValue(null),
		onRetryRoutes: vi.fn(),
		...overrides,
	};
	const view = render(<CreateTripForm {...props} />);
	return { ...props, ...view };
}

function fillValidForm() {
	fireEvent.change(screen.getByLabelText("Tuyến đã duyệt"), { target: { value: activeRoute.id } });
	fireEvent.click(screen.getByLabelText("Chọn điểm tập trung trên bản đồ"));
	fireEvent.change(screen.getByLabelText("Tên trip"), { target: { value: "  Bidoup morning  " } });
	fireEvent.change(screen.getByLabelText("Bắt đầu"), { target: { value: "2099-10-01T09:00" } });
	fireEvent.change(screen.getByLabelText("Kết thúc"), { target: { value: "2099-10-01T17:00" } });
	fireEvent.change(screen.getByLabelText("Thời gian tập trung"), {
		target: { value: "2099-10-01T08:30" },
	});
	fireEvent.change(screen.getByLabelText("Hạn đặt chỗ"), { target: { value: "2099-09-30T09:00" } });
	fireEvent.change(screen.getByLabelText("Số khách tối thiểu"), { target: { value: "2" } });
	fireEvent.change(screen.getByLabelText("Số khách tối đa"), { target: { value: "12" } });
	fireEvent.change(screen.getByLabelText("Giá mỗi người"), { target: { value: "0" } });
}

function submitFormDirectly() {
	const form = screen.getByRole("button", { name: "Bước tiếp theo" }).closest("form");
	if (!form) throw new Error("Create trip form not found");
	fireEvent.submit(form);
}

const rangePickerDefaults: CreateTripFormValues = {
	routeId: activeRoute.id,
	title: "Bidoup morning",
	description: "",
	coverImageUrl: "",
	tripType: "day_trip",
	startsAt: "2099-10-09T14:43",
	endsAt: "2099-10-10T13:28",
	meetingLongitude: "108.2208",
	meetingLatitude: "16.0471",
	meetingAt: "2099-10-09T14:00",
	bookingDeadline: "2099-10-08T14:00",
	capacityMin: "2",
	capacityMax: "12",
	pricePerPerson: "0",
	waypoints: [
		{
			type: "start",
			name: "Bidoup Trail - điểm bắt đầu",
			longitude: "108.22",
			latitude: "16.04",
			plannedAt: "2099-10-09T14:43",
		},
		{
			type: "finish",
			name: "Bidoup Trail - điểm kết thúc",
			longitude: "108.25",
			latitude: "16.06",
			plannedAt: "2099-10-10T13:28",
		},
	],
};

describe("CreateTripForm", () => {
	it("shows a concrete trip type label instead of the pending auto-detect text", () => {
		renderForm();

		expect(screen.getByText("Trong ngày")).toBeVisible();
		expect(screen.queryByText(/Sẽ tự xác định/)).not.toBeInTheDocument();

		fireEvent.change(screen.getByLabelText("Bắt đầu"), { target: { value: "2099-10-01T09:00" } });
		fireEvent.change(screen.getByLabelText("Kết thúc"), { target: { value: "2099-10-02T17:00" } });

		expect(screen.getByText("Qua đêm")).toBeVisible();
		expect(screen.queryByText(/Sẽ tự xác định/)).not.toBeInTheDocument();
	});

	it("restores unsaved draft values after the form is mounted again", () => {
		const draftStorageKey = "ctms:test:create-trip-form:draft";
		window.localStorage.removeItem(draftStorageKey);
		const { unmount } = renderForm({ draftStorageKey });

		fireEvent.change(screen.getByLabelText("Tên trip"), { target: { value: "Nháp không mất" } });
		fireEvent.change(screen.getByLabelText("Bắt đầu"), { target: { value: "2099-10-01T09:00" } });
		fireEvent.change(screen.getByLabelText("Kết thúc"), { target: { value: "2099-10-01T17:00" } });

		unmount();
		renderForm({ draftStorageKey });

		expect(screen.getByLabelText("Tên trip")).toHaveValue("Nháp không mất");
		expect(screen.getByLabelText("Bắt đầu")).toHaveValue("2099-10-01T09:00");
		expect(screen.getByLabelText("Kết thúc")).toHaveValue("2099-10-01T17:00");

		window.localStorage.removeItem(draftStorageKey);
	});

	it("renders the Host create trip workflow and submits the backend payload", async () => {
		const props = renderForm();
		expect(screen.queryByRole("combobox", { name: "Khu vực" })).not.toBeInTheDocument();
		fillValidForm();

		fireEvent.click(screen.getByRole("button", { name: "Bước tiếp theo" }));

		await waitFor(() =>
			expect(props.onSubmit).toHaveBeenCalledWith(
				expect.objectContaining({
					routeId: activeRoute.id,
					title: "Bidoup morning",
					tripType: "day_trip",
					capacityMin: 2,
					capacityMax: 12,
					pricePerPerson: 0,
					waypoints: expect.arrayContaining([
						expect.objectContaining({
							type: "start",
							name: "Bidoup Trail - điểm bắt đầu",
							location: expect.objectContaining({ coordinates: [108.22, 16.04] }),
						}),
						expect.objectContaining({
							type: "finish",
							name: "Bidoup Trail - điểm kết thúc",
							location: expect.objectContaining({ coordinates: [108.25, 16.06] }),
						}),
					]),
				})
			)
		);
		expect(vi.mocked(props.onSubmit).mock.calls[0][0]).not.toHaveProperty("areaCode");
	});

	it("preserves the start position chosen in the itinerary when editing trip details", async () => {
		const defaults = {
			...rangePickerDefaults,
			waypoints: rangePickerDefaults.waypoints.map((waypoint) =>
				waypoint.type === "start"
					? { ...waypoint, longitude: "108.23", latitude: "16.045", routeOrder: "0.25" }
					: waypoint
			),
		};
		const props = renderForm({ defaultValues: defaults });
		fireEvent.change(screen.getByLabelText("Tên trip"), { target: { value: "Đèo Hải Vân" } });
		submitFormDirectly();

		await waitFor(() =>
			expect(props.onSubmit).toHaveBeenCalledWith(
				expect.objectContaining({
					waypoints: expect.arrayContaining([
						expect.objectContaining({
							type: "start",
							location: { type: "Point", coordinates: [108.23, 16.045] },
							metadata: { routeOrder: "0.25" },
						}),
					]),
				})
			)
		);
	});

	it("reports incomplete changes for autosave without a manual save button", async () => {
		const changed = vi.fn();
		const props = renderForm({ onDraftChange: changed });
		fireEvent.change(screen.getByLabelText("Tên trip"), { target: { value: "Chưa điền xong" } });
		await waitFor(() =>
			expect(changed).toHaveBeenLastCalledWith(
				expect.objectContaining({ title: "Chưa điền xong", startsAt: "", endsAt: "" }),
				[]
			)
		);
		expect(screen.queryByRole("button", { name: "Lưu nháp" })).not.toBeInTheDocument();
		expect(props.onSubmit).not.toHaveBeenCalled();
	});

	it("allows maximum guests to be empty and sends null", async () => {
		const props = renderForm();
		fillValidForm();
		fireEvent.change(screen.getByLabelText("Số khách tối đa"), { target: { value: "" } });

		submitFormDirectly();

		await waitFor(() =>
			expect(props.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ capacityMax: null }))
		);
		expect(screen.queryByText("Số khách tối đa phải là số nguyên dương")).not.toBeInTheDocument();
		expect(
			screen.queryByText("Số khách tối thiểu không được lớn hơn số khách tối đa")
		).not.toBeInTheDocument();
	});

	it("shows required field validation messages", async () => {
		renderForm();

		submitFormDirectly();

		expect(await screen.findByText("Tên trip là bắt buộc")).toBeVisible();
		expect(screen.getByText("Thời gian bắt đầu là bắt buộc")).toBeVisible();
		expect(screen.getByText("Vui lòng chọn điểm tập trung trên bản đồ")).toBeVisible();
		expect(screen.getByLabelText("Tuyến đã duyệt")).toHaveValue("");
	});

	it("requires the Host to choose a meeting point on the map before submitting", async () => {
		const props = renderForm();
		fireEvent.change(screen.getByLabelText("Tuyến đã duyệt"), {
			target: { value: activeRoute.id },
		});
		fireEvent.change(screen.getByLabelText("Tên trip"), { target: { value: "Bidoup morning" } });
		fireEvent.change(screen.getByLabelText("Bắt đầu"), { target: { value: "2099-10-01T09:00" } });
		fireEvent.change(screen.getByLabelText("Kết thúc"), { target: { value: "2099-10-01T17:00" } });
		fireEvent.change(screen.getByLabelText("Thời gian tập trung"), {
			target: { value: "2099-10-01T08:30" },
		});
		fireEvent.change(screen.getByLabelText("Hạn đặt chỗ"), {
			target: { value: "2099-09-30T09:00" },
		});
		fireEvent.change(screen.getByLabelText("Số khách tối thiểu"), { target: { value: "2" } });
		fireEvent.change(screen.getByLabelText("Số khách tối đa"), { target: { value: "12" } });
		fireEvent.change(screen.getByLabelText("Giá mỗi người"), { target: { value: "0" } });

		submitFormDirectly();

		expect(await screen.findByText("Vui lòng chọn điểm tập trung trên bản đồ")).toBeVisible();
		expect(props.onSubmit).not.toHaveBeenCalled();
	});

	it("validates date ranges and capacity without manual stop inputs", async () => {
		renderForm();
		fillValidForm();
		fireEvent.change(screen.getByLabelText("Kết thúc"), { target: { value: "2099-10-01T08:00" } });
		fireEvent.change(screen.getByLabelText("Hạn đặt chỗ"), {
			target: { value: "2099-10-01T10:00" },
		});
		fireEvent.change(screen.getByLabelText("Số khách tối thiểu"), { target: { value: "20" } });

		submitFormDirectly();

		expect(
			await screen.findByText("Thời gian bắt đầu không được sau thời gian kết thúc")
		).toBeVisible();
		expect(screen.getByText("Hạn đặt chỗ phải trước thời gian bắt đầu")).toBeVisible();
		expect(screen.getByText("Số khách tối thiểu không được lớn hơn số khách tối đa")).toBeVisible();
		expect(screen.queryByText("Điểm đầu tiên phải là điểm bắt đầu")).not.toBeInTheDocument();
		expect(screen.queryByLabelText("Kinh độ điểm tập trung")).not.toBeInTheDocument();
		expect(screen.queryByLabelText("Tên điểm dừng 1")).not.toBeInTheDocument();
	});

	it("derives overnight trip type when the schedule spans another date", async () => {
		const props = renderForm();
		fillValidForm();
		fireEvent.change(screen.getByLabelText("Kết thúc"), { target: { value: "2099-10-02T17:00" } });

		submitFormDirectly();

		await waitFor(() =>
			expect(props.onSubmit).toHaveBeenCalledWith(
				expect.objectContaining({ tripType: "overnight" })
			)
		);
	});

	it("limits date pickers to valid future ranges as soon as dates are selected", () => {
		renderForm();

		const startsAtInput = screen.getByLabelText("Bắt đầu");
		const endsAtInput = screen.getByLabelText("Kết thúc");
		const meetingAtInput = screen.getByLabelText("Thời gian tập trung");
		const bookingDeadlineInput = screen.getByLabelText("Hạn đặt chỗ");

		expect(startsAtInput).toHaveAttribute("min");
		expect(endsAtInput).toHaveAttribute("min");
		expect(meetingAtInput).toHaveAttribute("min");
		expect(bookingDeadlineInput).toHaveAttribute("min");

		fireEvent.change(startsAtInput, { target: { value: "2099-10-01T09:00" } });
		fireEvent.change(bookingDeadlineInput, { target: { value: "2099-09-30T09:00" } });

		expect(endsAtInput).toHaveAttribute("min", "2099-10-01T09:00");
		expect(meetingAtInput).toHaveAttribute("min", "2099-09-30T09:00");
		expect(meetingAtInput).toHaveAttribute("max", "2099-10-01T09:00");
		expect(bookingDeadlineInput).toHaveAttribute("max", "2099-10-01T09:00");
	});

	it("requires meeting time to be after the booking deadline", async () => {
		renderForm();
		fillValidForm();
		fireEvent.change(screen.getByLabelText("Hạn đặt chỗ"), {
			target: { value: "2099-10-01T08:45" },
		});

		submitFormDirectly();

		expect(await screen.findByText("Thời gian tập trung phải sau hạn đặt chỗ")).toBeVisible();
	});

	it("keeps the selected invalid range and shows an inline error", async () => {
		renderForm({ defaultValues: rangePickerDefaults });

		fireEvent.click(screen.getByRole("button", { name: "Mở thời gian kết thúc" }));
		fireEvent.click(screen.getByRole("button", { name: "9" }));

		await waitFor(() => expect(screen.getByLabelText("Kết thúc")).toHaveValue("2099-10-09T13:28"));
		expect(
			await screen.findByText("Thời gian bắt đầu không được sau thời gian kết thúc")
		).toBeVisible();
	});

	it("keeps a start date after the end date and shows an inline error", async () => {
		renderForm({ defaultValues: rangePickerDefaults });

		fireEvent.click(screen.getByRole("button", { name: "Mở thời gian bắt đầu" }));
		fireEvent.click(screen.getByRole("button", { name: "17" }));

		await waitFor(() => expect(screen.getByLabelText("Bắt đầu")).toHaveValue("2099-10-17T14:43"));
		expect(
			screen.getAllByText("Thời gian bắt đầu không được sau thời gian kết thúc").length
		).toBeGreaterThan(0);
	});

	it("does not block the trip info step with waypoint ordering errors", () => {
		const result = createTripFormSchema.safeParse({
			...rangePickerDefaults,
			startsAt: "2099-10-09T08:00",
			endsAt: "2099-10-17T18:00",
			meetingAt: "2099-10-09T07:00",
			waypoints: [
				{
					type: "start",
					name: "Bidoup Trail - điểm bắt đầu",
					longitude: "108.22",
					latitude: "16.04",
					plannedAt: "2099-10-09T08:00",
				},
				{
					type: "finish",
					name: "Bidoup Trail - điểm kết thúc",
					longitude: "108.25",
					latitude: "16.06",
					plannedAt: "2099-10-17T18:00",
				},
				{
					type: "checkpoint",
					name: "Điểm đã cấu hình trước đó",
					longitude: "108.24",
					latitude: "16.05",
					plannedAt: "2099-10-10T08:00",
				},
			],
		});

		expect(result.success).toBe(true);
	});

	it("rejects past dates even when values are typed manually", async () => {
		renderForm();
		fillValidForm();
		fireEvent.change(screen.getByLabelText("Bắt đầu"), { target: { value: "2020-01-01T09:00" } });
		fireEvent.change(screen.getByLabelText("Kết thúc"), { target: { value: "2020-01-01T17:00" } });

		submitFormDirectly();

		expect(await screen.findByText("Thời gian bắt đầu không được ở quá khứ")).toBeVisible();
		expect(screen.getByText("Thời gian kết thúc không được ở quá khứ")).toBeVisible();
	});

	it("rejects a trip duration that is too short for the selected route distance", async () => {
		const props = renderForm({ activeRoutes: [fiveKilometerRoute] });
		fireEvent.change(screen.getByLabelText("Tuyến đã duyệt"), {
			target: { value: fiveKilometerRoute.id },
		});
		fireEvent.change(screen.getByLabelText("Tên trip"), { target: { value: "Too fast" } });
		fireEvent.change(screen.getByLabelText("Bắt đầu"), { target: { value: "2099-10-01T09:00" } });
		fireEvent.change(screen.getByLabelText("Kết thúc"), { target: { value: "2099-10-01T09:12" } });
		fireEvent.change(screen.getByLabelText("Thời gian tập trung"), {
			target: { value: "2099-10-01T08:30" },
		});
		fireEvent.change(screen.getByLabelText("Hạn đặt chỗ"), {
			target: { value: "2099-09-30T09:00" },
		});
		fireEvent.change(screen.getByLabelText("Số khách tối thiểu"), { target: { value: "2" } });
		fireEvent.change(screen.getByLabelText("Số khách tối đa"), { target: { value: "12" } });
		fireEvent.change(screen.getByLabelText("Giá mỗi người"), { target: { value: "0" } });

		submitFormDirectly();

		expect(
			await screen.findByText(/Thời lượng trip quá ngắn cho tuyến 5.0 km/)
		).toBeInTheDocument();
		expect(screen.getByText(/Cần tối thiểu 50 phút/)).toBeVisible();
		expect(props.onSubmit).not.toHaveBeenCalled();
	});

	it("shows the route duration warning even when maximum guests is empty", async () => {
		renderForm({ activeRoutes: [fiveKilometerRoute] });
		fireEvent.change(screen.getByLabelText("Tuyến đã duyệt"), {
			target: { value: fiveKilometerRoute.id },
		});
		fireEvent.change(screen.getByLabelText("Bắt đầu"), { target: { value: "2099-10-01T09:00" } });
		fireEvent.change(screen.getByLabelText("Kết thúc"), { target: { value: "2099-10-01T09:01" } });
		fireEvent.change(screen.getByLabelText("Số khách tối thiểu"), { target: { value: "12" } });
		fireEvent.change(screen.getByLabelText("Số khách tối đa"), { target: { value: "" } });

		expect(
			await screen.findByText(/Thời lượng trip quá ngắn cho tuyến 5.0 km/)
		).toBeInTheDocument();
		expect(screen.queryByText("Số khách tối đa phải là số nguyên dương")).not.toBeInTheDocument();
		expect(
			screen.queryByText("Số khách tối thiểu không được lớn hơn số khách tối đa")
		).not.toBeInTheDocument();
	});

	it("selects and previews images before creating the Trip", async () => {
		const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
		Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
		Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
		const props = renderForm();
		fillValidForm();
		const first = new File(["first"], "first.png", { type: "image/png" });
		const second = new File(["second"], "second.png", { type: "image/png" });
		fireEvent.change(screen.getByLabelText("Thêm ảnh"), { target: { files: [first, second] } });
		expect(screen.getByAltText("first.png")).toBeVisible();
		expect(screen.getByAltText("second.png")).toBeVisible();
		expect(screen.getByText("Ảnh bìa")).toBeVisible();
		expect(props.onSubmit).not.toHaveBeenCalled();
		submitFormDirectly();
		await waitFor(() =>
			expect(props.onSubmit).toHaveBeenCalledWith(
				expect.objectContaining({ title: "Bidoup morning" }),
				[first, second]
			)
		);
	});

	it("does not select a route automatically and clears the map when the selection is cleared", () => {
		renderForm();
		expect(screen.getByLabelText("Tuyến đã duyệt")).toHaveValue("");
		expect(screen.getByText("Điểm tập trung: Chưa chọn")).toBeVisible();
		fireEvent.change(screen.getByLabelText("Tuyến đã duyệt"), {
			target: { value: activeRoute.id },
		});
		const map = screen.getByTestId("trip-route-map");
		expect(map.querySelector("polyline")).toBeInTheDocument();
		expect(screen.queryByText(/Điểm bắt đầu:/)).not.toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("Tuyến đã duyệt"), { target: { value: "" } });
		expect(screen.getByText("Điểm tập trung: Chưa chọn")).toBeVisible();
		expect(map.querySelector("polyline")).not.toBeInTheDocument();
		expect(screen.queryByText("Xem checkpoint và vùng nguy hiểm")).not.toBeInTheDocument();
	});
	it("reports draft edits even when no approved route is available", async () => {
		const changed = vi.fn();
		renderForm({ activeRoutes: [], onDraftChange: changed });
		fireEvent.change(screen.getByLabelText("Tên trip"), {
			target: { value: "Nháp chưa chọn tuyến" },
		});
		await waitFor(() =>
			expect(changed).toHaveBeenLastCalledWith(
				expect.objectContaining({ title: "Nháp chưa chọn tuyến", routeId: "" }),
				[]
			)
		);
		expect(screen.queryByRole("button", { name: "Lưu nháp" })).not.toBeInTheDocument();
	});

	it("exposes the latest form values synchronously when leaving", () => {
		const handle = createRef<CreateTripFormHandle>();
		renderForm({ draftHandle: handle });
		fireEvent.change(screen.getByLabelText("Tên trip"), { target: { value: "Vừa nhập" } });
		fireEvent.change(screen.getByLabelText("Tuyến đã duyệt"), {
			target: { value: activeRoute.id },
		});
		expect(handle.current?.getSnapshot().values).toMatchObject({
			title: "Vừa nhập",
			routeId: activeRoute.id,
		});
	});

	it("shows the map-driven route section", () => {
		renderForm();

		expect(screen.getByTestId("trip-route-map")).toBeVisible();
		expect(screen.getByText("Tuyến và điểm tập trung")).toBeVisible();
		expect(screen.getByText(/bấm trên bản đồ để đặt điểm tập trung/)).toBeVisible();
	});

	it("does not overwrite a selected meeting point when the route changes", () => {
		renderForm({ activeRoutes: [activeRoute, fiveKilometerRoute] });
		fireEvent.change(screen.getByLabelText("Tuyến đã duyệt"), {
			target: { value: activeRoute.id },
		});

		fireEvent.click(screen.getByLabelText("Chọn điểm tập trung trên bản đồ"));
		expect(screen.getByText("Điểm tập trung: 108.2022, 16.0544")).toBeVisible();

		fireEvent.change(screen.getByLabelText("Tuyến đã duyệt"), {
			target: { value: fiveKilometerRoute.id },
		});

		expect(screen.getByText("Điểm tập trung: 108.2022, 16.0544")).toBeVisible();
	});

	it("keeps draft inputs editable while there is no approved route", () => {
		const { rerender } = render(
			<CreateTripForm
				activeRoutes={[activeRoute]}
				isRouteLoading={false}
				routeError=""
				isSubmitting
				error={null}
				onSubmit={vi.fn()}
				onRetry={vi.fn()}
				onRetryRoutes={vi.fn()}
			/>
		);
		expect(screen.getByRole("button", { name: /Đang tạo trip/ })).toBeDisabled();

		rerender(
			<CreateTripForm
				activeRoutes={[]}
				isRouteLoading={false}
				routeError=""
				isSubmitting={false}
				error={null}
				onSubmit={vi.fn()}
				onRetry={vi.fn()}
				onRetryRoutes={vi.fn()}
			/>
		);
		expect(screen.getByText(/Chưa có tuyến trekking đã duyệt/)).toBeVisible();
		expect(screen.getByLabelText("Tên trip")).not.toBeDisabled();
		fireEvent.change(screen.getByLabelText("Tên trip"), {
			target: { value: "Draft while waiting" },
		});
		expect(screen.getByLabelText("Tên trip")).toHaveValue("Draft while waiting");
		expect(screen.getByRole("button", { name: "Cần tuyến đã duyệt để tạo trip" })).toBeDisabled();
	});

	it("preserves user-entered values after a recoverable backend failure", () => {
		renderForm({
			error: {
				status: 409,
				message: "Tuyến chưa ở trạng thái đã duyệt, nên chưa thể tạo trip.",
				canRetry: true,
				fieldErrors: {},
			},
		});
		fireEvent.change(screen.getByLabelText("Tên trip"), { target: { value: "Keep this trip" } });

		expect(screen.getByLabelText("Tên trip")).toHaveValue("Keep this trip");
		expect(screen.getByRole("alert")).toHaveTextContent("Tuyến chưa ở trạng thái đã duyệt");
	});

	it("maps backend 422 field errors back onto the form", async () => {
		renderForm({
			error: {
				status: 422,
				message: "Thông tin trip chưa hợp lệ.",
				canRetry: false,
				fieldErrors: { bookingDeadline: "bookingDeadline must be before startsAt" },
			},
		});

		expect(await screen.findByText("bookingDeadline must be before startsAt")).toBeVisible();
	});
});

describe("Trip price in whole VND", () => {
	it.each(["0", "150000"])("accepts integer price %s", (pricePerPerson) => {
		expect(createTripFormSchema.safeParse({ ...rangePickerDefaults, pricePerPerson }).success).toBe(
			true
		);
	});
	it.each(["150000.50", "150000.00", "-1", "150,000", ""])("rejects price %s", (pricePerPerson) => {
		const result = createTripFormSchema.safeParse({ ...rangePickerDefaults, pricePerPerson });
		expect(result.success).toBe(false);
		if (!result.success)
			expect(result.error.issues).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						path: ["pricePerPerson"],
						message: "Giá phải là số nguyên không âm",
					}),
				])
			);
	});
});
