import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GeoJsonLineString } from "../types";
import { CreateTrekkingRouteForm } from "./CreateTrekkingRouteForm";

// Ensure the shared form binds this test's editor mock under isolate:false.
vi.hoisted(() => vi.resetModules());

vi.mock("./RouteGeometryEditor", () => ({
	RouteGeometryEditor: ({
		value,
		onChange,
	}: { value: GeoJsonLineString; onChange: (value: GeoJsonLineString) => void }) => (
		<div>
			<span data-testid="vertex-count">{value.coordinates.length}</span>
			<button
				type="button"
				onClick={() =>
					onChange({
						type: "LineString",
						coordinates: [
							[108.45, 11.94],
							[108.46, 11.95],
						],
					})
				}
			>
				Draw test route
			</button>
			<button
				type="button"
				onClick={() =>
					onChange({
						type: "LineString",
						coordinates: [
							[108.45, 11.94],
							[108.49, 11.98],
						],
					})
				}
			>
				Extend route
			</button>
		</div>
	),
}));

describe("CreateTrekkingRouteForm", () => {
	it("updates automatic duration on edits and preserves manual overrides", async () => {
		render(<CreateTrekkingRouteForm isSubmitting={false} error={null} onSubmit={vi.fn()} />);
		const field = screen.getByLabelText("Thời lượng dự kiến (phút)") as HTMLInputElement;
		const draw = () => fireEvent.click(screen.getByText("Draw test route"));
		draw();
		await waitFor(() => expect(Number(field.value)).toBeGreaterThan(0));
		const short = field.value;
		fireEvent.click(screen.getByText("Extend route"));
		await waitFor(() => expect(Number(field.value)).toBeGreaterThan(Number(short)));
		fireEvent.change(field, { target: { value: "535" } });
		draw();
		expect(field.value).toBe("535");
		expect(screen.queryByText("Dùng thời lượng tự tính")).toBeNull();
		expect(field.value).toBe("535");
	});
	it("rejects a duration below the distance minimum and allows correcting it", async () => {
		const submit = vi.fn().mockResolvedValue(null);
		render(<CreateTrekkingRouteForm isSubmitting={false} error={null} onSubmit={submit} />);
		fireEvent.change(screen.getByLabelText("Tên tuyến"), { target: { value: "Ridge" } });
		fireEvent.change(screen.getByLabelText("Thời lượng dự kiến (phút)"), {
			target: { value: "1" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Draw test route" }));
		fireEvent.click(screen.getByRole("button", { name: "Lưu tuyến" }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(
				/Thời lượng di chuyển dự kiến tối thiểu \d+ phút\./
			)
		);
		expect(submit).not.toHaveBeenCalled();
		fireEvent.change(screen.getByLabelText("Thời lượng dự kiến (phút)"), {
			target: { value: "120" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Lưu tuyến" }));
		await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
	});
	it("validates metadata and submits the exact payload", async () => {
		const submit = vi.fn().mockResolvedValue(null);
		render(<CreateTrekkingRouteForm isSubmitting={false} error={null} onSubmit={submit} />);
		fireEvent.change(screen.getByLabelText("Tên tuyến"), { target: { value: "  Ridge  " } });
		fireEvent.change(screen.getByLabelText("Độ khó"), { target: { value: "hard" } });
		fireEvent.change(screen.getByLabelText("Thời lượng dự kiến (phút)"), {
			target: { value: "120" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Draw test route" }));
		fireEvent.click(screen.getByRole("button", { name: "Lưu tuyến" }));
		await waitFor(() =>
			expect(submit).toHaveBeenCalledWith({
				name: "Ridge",
				geometry: {
					type: "LineString",
					coordinates: [
						[108.45, 11.94],
						[108.46, 11.95],
					],
				},
				difficulty: "hard",
				expectedDurationMinutes: 120,
			})
		);
	});

	it("preserves values and geometry when an API error is displayed", () => {
		render(
			<CreateTrekkingRouteForm
				isSubmitting={false}
				error={{ status: 422, message: "invalid", canRetry: false }}
				onSubmit={vi.fn()}
			/>
		);
		fireEvent.change(screen.getByLabelText("Tên tuyến"), { target: { value: "Keep me" } });
		fireEvent.click(screen.getByRole("button", { name: "Draw test route" }));
		expect(screen.getByLabelText("Tên tuyến")).toHaveValue("Keep me");
		expect(screen.getByTestId("vertex-count")).toHaveTextContent("2");
		expect(screen.getByRole("alert")).toHaveTextContent("invalid");
	});

	it("disables submission while a request is in flight", () => {
		render(
			<CreateTrekkingRouteForm
				isSubmitting
				isSendingForApproval
				error={null}
				onSubmit={vi.fn()}
				onSubmitForApproval={vi.fn()}
			/>
		);
		expect(screen.getByRole("button", { name: /Đang gửi duyệt/ })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Lưu nháp" })).toBeDisabled();
	});
});
