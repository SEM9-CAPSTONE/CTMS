import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bookingCancellationNoticesService } from "../services/booking-cancellation-notices.service";
import { BookingCancellationNotices } from "./BookingCancellationNotices";

const markAllRead = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("../../in-app-notifications/hooks/useInAppNotifications", () => ({
	useInAppNotifications: () => ({
		list: { isPending: false },
		count: { data: { unreadCount: 0 } },
		items: [],
		refresh: vi.fn(),
		markAllRead,
	}),
}));
vi.mock("../../auth/utils/tokenStorage", () => ({ getStoredAuthUser: () => ({ id: "host" }) }));
beforeEach(() => {
	localStorage.setItem("accessToken", "test-token");
	HTMLDialogElement.prototype.showModal = function () {
		this.setAttribute("open", "");
	};
	HTMLDialogElement.prototype.close = function () {
		this.removeAttribute("open");
	};
});
afterEach(() => {
	localStorage.removeItem("accessToken");
	vi.restoreAllMocks();
});
const notice = {
	id: "notice",
	bookingId: "booking",
	tripId: "trip",
	tripTitle: "Bidoup",
	camperName: "Camper A",
	reason: "Đổi ngày",
	createdAt: "2030-01-01T00:00:00Z",
	readAt: null,
};

it("shows reason, an authorized Trip reference and marks read only after server confirmation", async () => {
	const list = vi.spyOn(bookingCancellationNoticesService, "list").mockResolvedValue([notice]);

	render(<BookingCancellationNotices />);
	fireEvent.click(screen.getByRole("button", { name: /Thông báo/ }));
	expect(await screen.findByText("Bidoup · Đổi ngày")).toBeVisible();
	expect(screen.getByRole("link", { name: /Camper A đã hủy đặt chỗ/ })).toHaveAttribute(
		"href",
		"/trips/trip"
	);
	expect(screen.queryByText("Chưa đọc", { selector: "span" })).not.toBeInTheDocument();
	list.mockResolvedValue([{ ...notice, readAt: "2030-01-01T01:00:00Z" }]);
	fireEvent.click(screen.getByRole("button", { name: "Đánh dấu đã đọc tất cả" }));
	await waitFor(() => expect(markAllRead).toHaveBeenCalledExactlyOnceWith());
	expect(await screen.findByRole("button", { name: "Thông báo (0 chưa đọc)" })).toBeVisible();
});

it("offers retry when the inbox request fails", async () => {
	vi.spyOn(bookingCancellationNoticesService, "list").mockRejectedValue(new Error("offline"));
	render(<BookingCancellationNotices />);
	fireEvent.click(screen.getByRole("button", { name: /Thông báo/ }));
	expect(await screen.findByRole("alert")).toHaveTextContent("Chưa tải được thông báo");
	expect(screen.getByRole("button", { name: "Thử lại" })).toBeVisible();
});
