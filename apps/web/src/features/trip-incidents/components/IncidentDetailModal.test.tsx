import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { IncidentListItem } from "../types";
import { IncidentDetailModal } from "./IncidentDetailModal";

const incident: IncidentListItem = {
	id: "incident",
	tripId: "trip",
	reporterName: "Nguyễn Minh Sơn",
	category: "injury",
	severity: "high",
	status: "open",
	description: "Trật cổ chân",
	occurredAt: "2026-12-10T16:49:00.000Z",
	location: null,
	locationStatus: "unavailable",
	syncState: "synced",
	mediaState: "none",
	mediaUrl: null,
	lastError: null,
};

function show(item: IncidentListItem, canManage = true) {
	render(
		<IncidentDetailModal
			isOpen
			onClose={vi.fn()}
			incident={item}
			canManage={canManage}
			onOpenResolution={vi.fn()}
		/>
	);
}

describe("IncidentDetailModal", () => {
	it("sends the Host to the rescue page for an incident handled there", () => {
		show({ ...incident, handledAsRescue: true });
		expect(screen.queryByRole("button", { name: "Xử lý sự cố" })).not.toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Cứu trợ khẩn cấp" })).toHaveAttribute(
			"href",
			"/host/sos"
		);
	});

	it("keeps every other incident manageable", () => {
		show({ ...incident, category: "lost_member", handledAsRescue: false });
		expect(screen.getByRole("button", { name: "Xử lý sự cố" })).toBeInTheDocument();
		expect(screen.queryByRole("link", { name: "Cứu trợ khẩn cấp" })).not.toBeInTheDocument();
	});

	it("does not point someone who cannot manage it to the Host page", () => {
		show({ ...incident, handledAsRescue: true }, false);
		expect(screen.queryByRole("link", { name: "Cứu trợ khẩn cấp" })).not.toBeInTheDocument();
	});
});
