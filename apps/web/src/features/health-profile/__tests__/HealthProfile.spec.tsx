import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HealthProfileContainer } from "../components/HealthProfileContainer";
import { healthProfileService } from "../services/health-profile.service";
import type { HealthProfileData } from "../types";

vi.mock("../services/health-profile.service", () => ({
	healthProfileService: {
		getHealthProfile: vi.fn(),
		updateHealthProfile: vi.fn(),
		grantConsent: vi.fn(),
		revokeConsent: vi.fn(),
	},
}));

const mockedService = vi.mocked(healthProfileService);

const sampleProfile: HealthProfileData = {
	id: "hp-001",
	camperId: "cmp-001",
	camperName: "Nguyễn Minh Quân",
	bloodType: "O+",
	physicalFitnessLevel: "INTERMEDIATE",
	dietaryRestrictions: "Kiêng hải sản",
	emergencyNotes: "Mang ống hít dự phòng",
	allergies: [{ id: "alg-1", name: "Đậu phộng", severity: "HIGH", reaction: "Nổi mẩn" }],
	medicalConditions: [
		{ id: "med-1", name: "Hen suyễn nhẹ", medication: "Salbutamol", notes: "Dùng khi leo dốc" },
	],
	consent: {
		isConsentGranted: true,
		allowedRoles: ["HOST", "PORTER"],
		activeTripScope: "Khám phá bán đảo Sơn Trà",
	},
	accountStatus: "ACTIVE",
	updatedAt: "2026-12-20T00:00:00.000Z",
	version: 1,
};

function renderContainer() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<HealthProfileContainer />
		</QueryClientProvider>
	);
}

describe("HealthProfileContainer access control and field transparency", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		localStorage.clear();
		mockedService.getHealthProfile.mockResolvedValue(sampleProfile);
	});

	afterEach(() => {
		localStorage.clear();
	});

	it.each([
		["admin", { id: "admin-1", role: "admin" }],
		["host", { id: "host-1", role: "host" }],
		["porter", { id: "porter-1", role: "porter" }],
		["guest", null],
	])("renders UnauthorizedViewGuard and skips API call for %s", (_role, user) => {
		if (user) {
			localStorage.setItem("authUser", JSON.stringify(user));
		}

		renderContainer();

		expect(screen.getByText("Bạn không có quyền xem thông tin này")).toBeInTheDocument();
		expect(mockedService.getHealthProfile).not.toHaveBeenCalled();
	});

	it("renders allergies, dietary restrictions, and medical conditions for authenticated camper", async () => {
		localStorage.setItem("authUser", JSON.stringify({ id: "cmp-001", role: "camper" }));

		renderContainer();

		await waitFor(() => {
			expect(screen.getByText("Tiền sử dị ứng")).toBeInTheDocument();
		});
		expect(screen.getByText("Đậu phộng")).toBeInTheDocument();
		expect(screen.getByDisplayValue("Kiêng hải sản")).toBeInTheDocument();
		expect(screen.getByText("Hen suyễn nhẹ")).toBeInTheDocument();
		expect(screen.getByLabelText(/Ghi chú bổ sung/)).toBeInTheDocument();
	});
});
