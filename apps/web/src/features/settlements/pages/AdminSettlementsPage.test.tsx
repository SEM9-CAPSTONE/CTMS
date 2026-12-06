import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSettlementsPage } from "./AdminSettlementsPage";

vi.mock("../../../shared/components/Toast", () => ({
	toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../../admin-refunds/hooks/useApproveRefund", () => ({
	useApproveRefund: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("../../../shared/components", () => ({
	Card: ({ children, className }: { children: React.ReactNode; className?: string }) => (
		<div className={className}>{children}</div>
	),
	Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
		<button type="button" {...props}>
			{children}
		</button>
	),
	Modal: ({ children, isOpen }: { children: React.ReactNode; isOpen: boolean }) =>
		isOpen ? <div>{children}</div> : null,
}));

vi.mock("../../admin-layout/components/AdminLayout", () => ({
	AdminLayout: ({
		children,
		activeItem,
	}: {
		children: React.ReactNode;
		activeItem?: string;
	}) => <div data-active-item={activeItem}>{children}</div>,
}));

vi.mock("../components/AdminSettlementsTable", () => ({
	AdminSettlementsTable: () => <div data-testid="settlements-table" />,
}));

vi.mock("../components/AdminPayoutsTable", () => ({
	AdminPayoutsTable: () => <div data-testid="payouts-table">Payouts Table</div>,
}));

vi.mock("../../admin-refunds/components/AdminRefundsTable", () => ({
	AdminRefundsTable: () => <div data-testid="refunds-table">Refunds Table</div>,
}));

vi.mock("../components/AdminAdjustmentsTable", () => ({
	AdminAdjustmentsTable: () => <div data-testid="adjustments-table">Adjustments Table</div>,
}));

vi.mock("../components/ConfirmPayoutModal", () => ({
	ConfirmPayoutModal: () => null,
}));

vi.mock("../components/RejectPayoutModal", () => ({
	RejectPayoutModal: () => null,
}));

vi.mock("../components/TripSettlementDetailModal", () => ({
	TripSettlementDetailModal: () => null,
}));

vi.mock("../components/AdminPayoutDetailModal", () => ({
	AdminPayoutDetailModal: () => null,
}));

vi.mock("../components/ReconcileExceptionModal", () => ({
	ReconcileExceptionModal: () => null,
}));

vi.mock("../components/AdjustmentDetailModal", () => ({
	AdjustmentDetailModal: () => null,
}));

vi.mock("../../admin-refunds/components/ConfirmTransferModal", () => ({
	ConfirmTransferModal: () => null,
}));

vi.mock("../../admin-refunds/components/RefundDetailsModal", () => ({
	RefundDetailsModal: () => null,
}));

vi.mock("../../admin-refunds/components/RejectRefundModal", () => ({
	RejectRefundModal: () => null,
}));

vi.mock("../hooks/useSettlements", () => ({
	useReconciliationBookings: () => ({ data: { items: [] }, isLoading: false, isError: false }),
	useAdminSettlements: () => ({
		data: {
			items: [
				{
					tripId: "a1736fee-62be-4991-9478-a62288e9b80a",
					tripTitle: "Khám phá bán đảo Sơn Trà",
				},
			],
			total: 1,
			totalPages: 1,
		},
		isLoading: false,
		refetch: vi.fn(),
		isFetching: false,
	}),
	useAdminPayouts: () => ({
		data: { items: [], total: 0, totalPages: 1 },
		isLoading: false,
		refetch: vi.fn(),
		isFetching: false,
	}),
	useAdminAdjustments: () => ({
		data: { items: [], total: 0, totalPages: 1 },
		isLoading: false,
		refetch: vi.fn(),
		isFetching: false,
	}),
	useConfirmPayout: () => ({
		mutateAsync: vi.fn(),
		isPending: false,
	}),
	useRejectPayout: () => ({
		mutateAsync: vi.fn(),
		isPending: false,
	}),
	useReconcileException: () => ({
		mutateAsync: vi.fn(),
		isPending: false,
	}),
	useResolveAdjustment: () => ({
		mutateAsync: vi.fn(),
		isPending: false,
	}),
}));

vi.mock("../../admin-refunds/hooks/useAdminRefunds", () => ({
	useAdminRefunds: () => ({
		refundsData: { items: [], total: 0, totalPages: 1 },
		isLoading: false,
		isError: false,
		error: null,
		refetch: vi.fn(),
		confirmTransfer: vi.fn(),
		isConfirming: false,
		rejectRefund: vi.fn(),
		isRejecting: false,
	}),
}));

describe("AdminSettlementsPage", () => {
	beforeEach(() => {
		window.history.replaceState({}, "", "/admin/settlements");
	});

	it("renders Quyết toán chuyến đi section by default without the horizontal tab bar", () => {
		const { container } = render(<AdminSettlementsPage />);

		expect(screen.getByRole("heading", { name: "Quyết toán chuyến đi" })).toBeInTheDocument();
		expect(container.querySelector("[data-active-item='settlements']")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Hoàn tiền Camper" })).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Yêu cầu rút tiền Ví Host" })
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Hoàn tiền sau quyết toán" })
		).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Xem yêu cầu hoàn tiền" })).not.toBeInTheDocument();
		expect(screen.getByTestId("settlements-table")).toBeInTheDocument();
	});

	it("renders Yêu cầu rút tiền Ví Host when initialTab='payouts'", () => {
		const { container } = render(<AdminSettlementsPage initialTab="payouts" />);

		expect(screen.getByRole("heading", { name: "Yêu cầu rút tiền Ví Host" })).toBeInTheDocument();
		expect(container.querySelector("[data-active-item='host-payouts']")).toBeInTheDocument();
		expect(screen.getByTestId("payouts-table")).toBeInTheDocument();
		expect(screen.queryByTestId("settlements-table")).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Xem yêu cầu hoàn tiền" })).not.toBeInTheDocument();
	});

	it("renders Hoàn tiền Camper when initialTab='refunds'", () => {
		const { container } = render(<AdminSettlementsPage initialTab="refunds" />);

		expect(screen.getByRole("heading", { name: "Hoàn tiền Camper" })).toBeInTheDocument();
		expect(container.querySelector("[data-active-item='camper-refunds']")).toBeInTheDocument();
		expect(screen.getByTestId("refunds-table")).toBeInTheDocument();
		expect(screen.queryByTestId("settlements-table")).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Xem yêu cầu hoàn tiền" })).not.toBeInTheDocument();
	});

	it("renders Hoàn tiền sau quyết toán when initialTab='adjustments' and navigates to /admin/refunds", () => {
		const { container } = render(<AdminSettlementsPage initialTab="adjustments" />);

		expect(screen.getByRole("heading", { name: "Hoàn tiền sau quyết toán" })).toBeInTheDocument();
		expect(
			container.querySelector("[data-active-item='financial-adjustments']")
		).toBeInTheDocument();
		expect(screen.getByTestId("adjustments-table")).toBeInTheDocument();
		expect(screen.queryByTestId("settlements-table")).not.toBeInTheDocument();

		const viewRefundsButton = screen.getByRole("button", { name: "Xem yêu cầu hoàn tiền" });
		expect(viewRefundsButton).toBeVisible();
		fireEvent.click(viewRefundsButton);

		expect(window.location.pathname).toBe("/admin/refunds");
		expect(screen.getByTestId("refunds-table")).toBeInTheDocument();
	});

	it("supports legacy ?tab=refunds query param and resets on popstate to /admin/settlements", () => {
		window.history.replaceState({}, "", "/admin/settlements?tab=refunds");
		render(<AdminSettlementsPage />);

		expect(screen.getByTestId("refunds-table")).toBeInTheDocument();

		window.history.pushState({}, "", "/admin/settlements");
		fireEvent(window, new PopStateEvent("popstate"));

		expect(screen.getByTestId("settlements-table")).toBeInTheDocument();
	});
});
