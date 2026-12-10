import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useGroupStatus } from "../../group-status/hooks/useGroupStatus";
import * as hookModule from "../hooks/useConfirmCheckpointArrival";
import type { TripOperationalProgress } from "../types";
import { CheckpointProgressCard } from "./CheckpointProgressCard";

vi.mock("../hooks/useConfirmCheckpointArrival");
vi.mock("../../group-status/hooks/useGroupStatus");

function groupMember(memberId: string, displayName: string, lost = false) {
	return {
		memberId,
		displayName,
		memberStatus: "joined" as const,
		arrivals: [],
		journeyStop: null,
		deviceLoss: lost ? { reason: "lost" as const } : null,
	};
}

function mockGroup(value: object) {
	vi.mocked(useGroupStatus).mockReturnValue({
		refetch: vi.fn(),
		isError: false,
		...value,
	} as unknown as ReturnType<typeof useGroupStatus>);
}

const visit = (memberId: string) => ({
	memberId,
	userId: null,
	displayName: null,
	arrivedAt: "2026-10-24T10:00:00.000Z",
	capturedOffline: false,
});

function wrapper({ children }: { children: ReactNode }) {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const sampleProgress: TripOperationalProgress = {
	tripId: "trip-1",
	status: "ongoing",
	totalCheckpoints: 2,
	visitedCheckpoints: 1,
	progressPercentage: 50,
	lastVisitedCheckpoint: {
		checkpointId: "cp-1",
		name: "Trạm Dừng Chân 1",
		arrivedAt: "2026-10-24T10:00:00.000Z",
		confirmedById: "porter-1",
	},
	checkpoints: [
		{
			checkpointId: "cp-1",
			name: "Trạm Dừng Chân 1",
			type: "rest",
			routePosition: 0.3,
			radiusMeters: 50,
			status: "arrival_confirmed",
			arrivedAt: "2026-10-24T10:00:00.000Z",
			confirmedById: "porter-1",
			visitedMembersCount: 2,
			totalJoinedMembersCount: 2,
			visits: [visit("m-1"), visit("m-2")],
		},
		{
			checkpointId: "cp-2",
			name: "Đỉnh Núi",
			type: "finish",
			routePosition: 1.0,
			radiusMeters: 50,
			status: "not_visited",
			arrivedAt: null,
			confirmedById: null,
			visitedMembersCount: 0,
			totalJoinedMembersCount: 4,
			visits: [],
		},
	],
};

describe("CheckpointProgressCard (CTMS-056 / BR-234)", () => {
	const mockConfirmArrival = vi.fn();
	const mockSyncOfflineArrivals = vi.fn();
	const mockRefetchProgress = vi.fn();

	beforeEach(() => {
		vi.clearAllMocks();
		mockGroup({
			data: {
				members: [groupMember("m-1", "Phạm Thu Trang", true), groupMember("m-2", "Vũ Đức Anh")],
			},
		});
		vi.mocked(hookModule.useConfirmCheckpointArrival).mockReturnValue({
			progress: sampleProgress,
			isProgressLoading: false,
			progressError: null,
			refetchProgress: mockRefetchProgress,
			confirmArrival: mockConfirmArrival,
			isConfirming: false,
			confirmError: null,
			pendingOfflineCount: 0,
			pendingQueue: [],
			syncOfflineArrivals: mockSyncOfflineArrivals,
			isSyncing: false,
			syncError: null,
		});
	});

	it("renders the progress overview and checkpoint list", () => {
		render(<CheckpointProgressCard tripId="trip-1" />, { wrapper });

		expect(screen.getByText("Tiến độ hành trình")).toBeInTheDocument();
		expect(screen.getByText("1 / 2 điểm kiểm soát")).toBeInTheDocument();
		expect(screen.getByText("50%")).toBeInTheDocument();

		expect(screen.getByText("Trạm Dừng Chân 1")).toBeInTheDocument();
		expect(screen.getByText("Đã đến")).toBeInTheDocument();

		expect(screen.getByText("Đỉnh Núi")).toBeInTheDocument();
		expect(screen.getByText("Chưa đến")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /Xác nhận đến/i })).toBeInTheDocument();
	});

	it("shows loading indicator while progress is being fetched", () => {
		vi.mocked(hookModule.useConfirmCheckpointArrival).mockReturnValue({
			progress: undefined,
			isProgressLoading: true,
			progressError: null,
			refetchProgress: mockRefetchProgress,
			confirmArrival: mockConfirmArrival,
			isConfirming: false,
			confirmError: null,
			pendingOfflineCount: 0,
			pendingQueue: [],
			syncOfflineArrivals: mockSyncOfflineArrivals,
			isSyncing: false,
			syncError: null,
		});

		render(<CheckpointProgressCard tripId="trip-1" />, { wrapper });
		expect(screen.getByText("Đang tải tiến độ hành trình...")).toBeInTheDocument();
	});

	it("shows error state when fetching fails", () => {
		vi.mocked(hookModule.useConfirmCheckpointArrival).mockReturnValue({
			progress: undefined,
			isProgressLoading: false,
			progressError: new Error("Network error"),
			refetchProgress: mockRefetchProgress,
			confirmArrival: mockConfirmArrival,
			isConfirming: false,
			confirmError: null,
			pendingOfflineCount: 0,
			pendingQueue: [],
			syncOfflineArrivals: mockSyncOfflineArrivals,
			isSyncing: false,
			syncError: null,
		});

		render(<CheckpointProgressCard tripId="trip-1" />, { wrapper });
		expect(screen.getByText("Không thể tải tiến độ hành trình.")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
	});

	it("confirms only the members the Porter ticked", async () => {
		mockConfirmArrival.mockResolvedValueOnce({
			success: true,
			offline: false,
			progress: sampleProgress,
		});

		render(<CheckpointProgressCard tripId="trip-1" />, { wrapper });

		const confirmBtn = screen.getByRole("button", { name: /Xác nhận đến/i });
		fireEvent.click(confirmBtn);
		expect(screen.getByRole("button", { name: "Xác nhận 0 người" })).toBeDisabled();
		expect(screen.getByText(/sẽ ghi là xác nhận thay/)).toBeInTheDocument();
		fireEvent.click(screen.getByLabelText(/Phạm Thu Trang/));
		fireEvent.click(screen.getByRole("button", { name: "Xác nhận 1 người" }));

		expect(mockConfirmArrival).toHaveBeenCalledWith({
			checkpointId: "cp-2",
			checkpointName: "Đỉnh Núi",
			payload: { memberIds: ["m-1"] },
		});
	});

	it("still offers a visited checkpoint to a member who arrives later", () => {
		mockGroup({
			data: {
				members: ["m-1", "m-2", "m-3"].map((id) => groupMember(id, `Thành viên ${id}`)),
			},
		});
		render(<CheckpointProgressCard tripId="trip-1" />, { wrapper });
		fireEvent.click(screen.getByRole("button", { name: /Xác nhận người đến sau/ }));
		expect(screen.getAllByRole("checkbox")).toHaveLength(1);
		expect(screen.getByLabelText(/m-3/)).toBeInTheDocument();
	});

	it("does not offer a checkpoint to someone waiting for rescue", () => {
		mockGroup({
			data: {
				members: [
					{ ...groupMember("m-1", "Phạm Thu Trang"), journeyStop: { status: "waiting" } },
					groupMember("m-2", "Vũ Đức Anh"),
				],
			},
		});
		render(<CheckpointProgressCard tripId="trip-1" />, { wrapper });
		fireEvent.click(screen.getByRole("button", { name: /Xác nhận đến/ }));
		expect(screen.getAllByRole("checkbox")).toHaveLength(1);
		expect(screen.getByLabelText(/Vũ Đức Anh/)).toBeInTheDocument();
	});

	it("does not confirm blindly when the group cannot be loaded", () => {
		mockGroup({ data: undefined, isError: true });
		render(<CheckpointProgressCard tripId="trip-1" />, { wrapper });
		expect(screen.getByRole("alert")).toHaveTextContent("Chưa tải được danh sách đoàn");
		expect(screen.getByRole("button", { name: /Xác nhận đến/ })).toBeDisabled();
	});

	it("displays offline banner and triggers sync when pending offline items exist", () => {
		vi.mocked(hookModule.useConfirmCheckpointArrival).mockReturnValue({
			progress: sampleProgress,
			isProgressLoading: false,
			progressError: null,
			refetchProgress: mockRefetchProgress,
			confirmArrival: mockConfirmArrival,
			isConfirming: false,
			confirmError: null,
			pendingOfflineCount: 2,
			pendingQueue: [
				{
					id: "off-1",
					tripId: "trip-1",
					checkpointId: "cp-2",
					checkpointName: "Đỉnh Núi",
					porterId: "porter-1",
					arrivedAt: "2026-10-24T11:00:00.000Z",
					location: null,
					syncStatus: "pending",
					createdAt: "2026-10-24T11:00:00.000Z",
				},
			],
			syncOfflineArrivals: mockSyncOfflineArrivals,
			isSyncing: false,
			syncError: null,
		});

		render(<CheckpointProgressCard tripId="trip-1" />, { wrapper });

		expect(screen.getByRole("status")).toHaveTextContent(
			/Có 2 điểm danh đang chờ đồng bộ ngoại tuyến/i
		);

		const syncBtn = screen.getByRole("button", { name: /Đồng bộ ngay/i });
		fireEvent.click(syncBtn);
		expect(mockSyncOfflineArrivals).toHaveBeenCalled();
	});
});
