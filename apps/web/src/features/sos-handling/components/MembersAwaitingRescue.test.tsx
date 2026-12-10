import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMembersAwaitingRescue } from "../hooks/useMembersAwaitingRescue";
import type { MemberAwaitingRescue } from "../types";
import { MembersAwaitingRescue } from "./MembersAwaitingRescue";

vi.mock("../hooks/useMembersAwaitingRescue");

const member: MemberAwaitingRescue = {
	id: "stop",
	tripId: "trip",
	tripTitle: "Ngắm biển từ đỉnh Bàn Cờ",
	memberName: "Nguyễn Văn An",
	category: "injury",
	severity: "high",
	description: "Trật cổ chân",
	stoppedAt: "2026-12-10T15:49:00.000Z",
	reportedByName: "Nguyễn Minh Sơn",
	location: {
		latitude: 16.10441,
		longitude: 108.28634,
		accuracyMeters: 8,
		capturedAt: "2026-12-10T15:49:00.000Z",
	},
};

function mock(value: object) {
	vi.mocked(useMembersAwaitingRescue).mockReturnValue({
		isError: false,
		refetch: vi.fn(),
		...value,
	} as unknown as ReturnType<typeof useMembersAwaitingRescue>);
}

describe("MembersAwaitingRescue (BR-500)", () => {
	beforeEach(() => vi.clearAllMocks());

	it("shows who is waiting and opens the Porter's position on a map", () => {
		mock({ data: [member] });
		render(<MembersAwaitingRescue />);
		expect(screen.getByText("Nguyễn Văn An")).toBeInTheDocument();
		expect(screen.getByText("Chấn thương · Cao")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Xem bản đồ" })).toHaveAttribute(
			"href",
			"https://www.google.com/maps?q=16.10441,108.28634"
		);
		expect(screen.queryByText(/chỉ là ước lượng/)).not.toBeInTheDocument();
	});

	it("warns before anyone is sent to an imprecise position", () => {
		mock({
			data: [
				{
					...member,
					location: { ...member.location, accuracyMeters: 25000 } as typeof member.location,
				},
			],
		});
		render(<MembersAwaitingRescue />);
		expect(screen.getByText(/lệch tới 25.0 km/)).toBeInTheDocument();
	});

	it("says there is no position instead of offering a map", () => {
		mock({ data: [{ ...member, location: null }] });
		render(<MembersAwaitingRescue />);
		expect(screen.getByText(/Chưa có tọa độ/)).toBeInTheDocument();
		expect(screen.queryByRole("link", { name: "Xem bản đồ" })).not.toBeInTheDocument();
	});

	it("takes no room when nobody is waiting, but reports a failed load", () => {
		mock({ data: [] });
		const { container, rerender } = render(<MembersAwaitingRescue />);
		expect(container).toBeEmptyDOMElement();
		mock({ data: undefined, isError: true });
		rerender(<MembersAwaitingRescue />);
		expect(screen.getByRole("alert")).toHaveTextContent("Chưa tải được");
	});
});
