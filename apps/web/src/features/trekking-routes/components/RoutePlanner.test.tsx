import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RoutePlanner } from "./RoutePlanner";
const post = vi.hoisted(() => vi.fn());
vi.mock("../../../core/api", () => ({ httpClient: { post } }));
beforeEach(() => {
	vi.useFakeTimers();
	post.mockReset();
});
afterEach(() => {
	vi.useRealTimers();
});
const candidate = {
	id: "a",
	name: "Đỉnh Núi Chúa",
	lengthMeters: 1234,
	expectedDurationMinutes: 120,
	eligible: true,
	geometry: {
		type: "LineString",
		coordinates: [
			[109, 11],
			[109.01, 11.01],
		],
	},
};
async function search(onView = vi.fn()) {
	post.mockResolvedValueOnce({ items: [{ label: "Núi Chúa", source: "CTMS", token: "abc" }] });
	const use = vi.fn();
	render(<RoutePlanner onUse={use} onView={onView} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "nui chua" } });
	expect(post).not.toHaveBeenCalled();
	await act(async () => vi.advanceTimersByTimeAsync(400));
	return use;
}
async function choose(items: unknown[]) {
	post.mockResolvedValueOnce({ items });
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: /Núi Chúa/ }));
	});
}
it("previews a single line, only explicit use applies it", async () => {
	const onView = vi.fn();
	const use = await search(onView);
	await choose([candidate]);
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({ line: candidate.geometry.coordinates })
	);
	expect(screen.queryByText("Xem tuyến trên bản đồ bên dưới.")).toBeNull();
	expect(use).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("Sử dụng tuyến này"));
	expect(use).toHaveBeenCalledWith(candidate);
});
it("does not merge variants", async () => {
	const onView = vi.fn();
	await search(onView);
	const other = {
		...candidate,
		id: "b",
		name: "Tuyến ven suối",
		geometry: {
			type: "LineString",
			coordinates: [
				[109, 11],
				[109.03, 11.03],
			],
		},
	};
	await choose([candidate, other]);
	expect(screen.queryByText("Sử dụng tuyến này")).toBeNull();
	fireEvent.click(screen.getByText("Tuyến ven suối"));
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({ line: other.geometry.coordinates })
	);
});
it("shows insufficient data without forcing import", async () => {
	await search();
	await choose([]);
	expect(screen.getByText(/Chưa đủ dữ liệu/)).toBeTruthy();
	expect(screen.queryByText("Sử dụng tuyến này")).toBeNull();
});
it("cannot use a restricted suggestion", async () => {
	await search();
	await choose([{ ...candidate, eligible: false, access: "BLOCKED" }]);
	expect(screen.getByText(/Tuyến đang bị cấm/)).toBeTruthy();
	expect(screen.queryByText("Sử dụng tuyến này")).toBeNull();
});
it("renders warnings on selectable routes even with incomplete assessment", async () => {
	await search();
	const warning = { status: "WARNING", code: "NOTICE", message: "Đường bị hư hỏng" };
	await choose([
		{
			...candidate,
			assessment: "UNVERIFIED",
			assessmentAvailable: true,
			coverage: "PARTIAL",
			findings: [warning],
			warnings: [warning],
			accessDecisions: [{ effect: "WARN_ONLY", reason: warning.message }],
		},
	]);
	expect(screen.getByText("Đường bị hư hỏng")).toBeTruthy();
	expect(screen.getByText("Đánh giá chưa đầy đủ.")).toBeTruthy();
	expect(screen.getByText("Sử dụng tuyến này")).toBeTruthy();
});
it("shows unavailable safety separately from a blocked assessment", async () => {
	await search();
	await choose([
		{ ...candidate, coverage: "UNAVAILABLE", assessmentAvailable: false },
		{
			...candidate,
			id: "b",
			name: "Tuyến ven suối",
			eligible: false,
			access: "UNKNOWN",
			assessment: "BLOCKED",
			coverage: "PARTIAL",
			findings: [{ status: "BLOCKED", message: "Không thể đi qua" }],
		},
	]);
	expect(screen.getByText("Chưa kiểm tra được an toàn tuyến.")).toBeTruthy();
	expect(screen.getByText("Không thể đi qua")).toBeTruthy();
	expect(screen.getByText(/Tuyến không thể sử dụng/)).toBeTruthy();
	fireEvent.click(screen.getByText("Tuyến ven suối"));
	expect(screen.queryByText("Sử dụng tuyến này")).toBeNull();
});
it("late response cannot overwrite a cleared search", async () => {
	const use = await search();
	let finish!: (v: unknown) => void;
	post.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			})
	);
	fireEvent.click(screen.getByRole("button", { name: /Núi Chúa/ }));
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
	await act(async () => finish({ items: [candidate] }));
	expect(screen.queryByText("Sử dụng tuyến này")).toBeNull();
	expect(use).not.toHaveBeenCalled();
});

it("moves to the confirmed location before discovery and keeps it on outage", async () => {
	const onView = vi.fn();
	const center = [105, 21];
	post
		.mockResolvedValueOnce({ items: [{ label: "Đồi Đá", center, source: "MAP", token: "test" }] })
		.mockResolvedValueOnce({
			items: [],
			discovery: "OVERPASS_GATEWAY",
			sources: { maptiler: "NO_START" },
		});
	render(<RoutePlanner onUse={vi.fn()} onView={onView} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Đồi Đá" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	expect(screen.queryByText(/Chưa đủ dữ liệu/)).toBeNull();
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: /Đồi Đá/ }));
	});
	expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ center }));
	expect(screen.getByText(/MapTiler chưa xác định được lối vào/)).toBeTruthy();
	expect(screen.getByText(/Máy chủ Overpass/)).toBeTruthy();
});
