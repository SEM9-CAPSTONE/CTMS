import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { groupStatusService } from "../services/group-status.service";
import type { EarlyLeave, GroupMember } from "../types";
import { EarlyLeaveCard } from "./EarlyLeaveCard";

const request: EarlyLeave = {
	id: "11111111-1111-4111-8111-111111111111",
	status: "approved",
	reason: "Công ty có việc gấp",
	emergencyPhone: "0905123456",
	commitment: {
		version: "2026-12",
		items: [{ code: "voluntary", text: "Tôi tự nguyện rời đoàn." }],
	},
	committedAt: "2026-12-20T03:00:00.000Z",
	resolvedAt: "2026-12-20T03:10:00.000Z",
	resolvedByName: "Nguyễn Minh Sơn",
};

function member(earlyLeave: EarlyLeave | null): GroupMember {
	return {
		memberId: "m",
		displayName: "Phạm Thu Trang",
		memberStatus: earlyLeave?.status === "approved" ? "left" : "joined",
		deviceLoss: null,
		journeyStop: null,
		earlyLeave,
		arrivals: [],
	};
}

function renderCard(members: GroupMember[]) {
	const get = vi
		.spyOn(groupStatusService, "get")
		.mockResolvedValue({ tripId: "t", status: "completed", openSosCount: 0, members });
	const view = render(
		<QueryClientProvider client={new QueryClient()}>
			<EarlyLeaveCard tripId="t" />
		</QueryClientProvider>
	);
	return { get, view };
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("EarlyLeaveCard (BR-501)", () => {
	it("shows the Host the commitment, the relative and who confirmed", async () => {
		renderCard([member(request)]);
		expect(await screen.findByText("Phạm Thu Trang")).toBeInTheDocument();
		expect(screen.getByText("Đã rời đoàn")).toBeInTheDocument();
		expect(screen.getByText(/Nguyễn Minh Sơn xác nhận/)).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "0905123456" })).toHaveAttribute(
			"href",
			"tel:0905123456"
		);
		expect(screen.getByText("Tôi tự nguyện rời đoàn.")).toBeInTheDocument();
		expect(document.body).not.toHaveTextContent(request.id);
	});

	it("says when the Porter has not decided", async () => {
		renderCard([member({ ...request, status: "pending", resolvedAt: null, resolvedByName: null })]);
		expect(await screen.findByText("Chờ Porter xác nhận")).toBeInTheDocument();
		expect(screen.queryByText(/Rời đoàn lúc/)).not.toBeInTheDocument();
	});

	it("stays hidden when nobody asked to leave", async () => {
		const { get, view } = renderCard([member(null)]);
		await waitFor(() => expect(get).toHaveBeenCalled());
		expect(view.container).toBeEmptyDOMElement();
	});
});
