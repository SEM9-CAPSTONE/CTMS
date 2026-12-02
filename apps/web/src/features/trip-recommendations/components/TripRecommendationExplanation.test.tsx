import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../../../core/api";
import { tripRecommendationsService } from "../services/trip-recommendations.service";
import type { TripRecommendationExplanation as Explanation } from "../types";
import { TripRecommendationExplanation } from "./TripRecommendationExplanation";

vi.mock("../services/trip-recommendations.service", () => ({
	tripRecommendationsService: {
		list: vi.fn(),
		getPreferences: vi.fn(),
		getExplanation: vi.fn(),
		replacePreferences: vi.fn(),
	},
}));

const service = vi.mocked(tripRecommendationsService);
const TRIP_ID = "6b1f2c4e-8d3a-4f7b-9c2e-1a5d7e9f0b3c";

const explanation = (overrides: Partial<Explanation> = {}): Explanation => ({
	tripTitle: "Săn mây đỉnh Bà Nà",
	reasons: ["fitness_match", "preferred_price"],
	healthConsidered: true,
	generatedAt: "2026-11-14T03:00:00.000Z",
	summary:
		"Chuyến đi phù hợp với sở thích và ngân sách của bạn. Cần xác nhận thêm về bệnh nền trước khi đặt.",
	sections: [
		{
			kind: "fitness",
			tone: "match",
			title: "Vừa sức với thể lực của bạn",
			quote: {
				source: "health_profile",
				field: "Mức thể lực",
				text: "Nâng cao (Trekking đèo dốc thường xuyên)",
			},
			detail: "Cung đường có độ khó Khó, dài 8,5 km, nằm trong mức bạn đã quen.",
			conclusion: "Vì vậy bạn có thể đi trọn cung đường mà không bị quá sức.",
		},
		{
			kind: "interest",
			tone: "match",
			title: "Có hoạt động bạn yêu thích: săn mây",
			quote: {
				source: "personal_profile",
				field: "Giới thiệu bản thân",
				text: "Cuối tuần mình mê săn mây trên núi",
			},
			detail: "Chuyến “Săn mây đỉnh Bà Nà” có săn mây trong lịch trình.",
			conclusion: "Vì vậy chuyến đi đúng với điều bạn đã chia sẻ là mình thích.",
		},
		{
			kind: "health_note",
			tone: "caution",
			title: "Cần lưu ý với bệnh nền của bạn",
			quote: { source: "health_profile", field: "Bệnh nền", text: "Hen suyễn" },
			detail: "Cung đường có độ khó Khó. Nhớ mang theo “Ventolin” như bạn ghi trong hồ sơ.",
			conclusion: "Vì vậy hãy hỏi ý kiến bác sĩ và báo trước cho chủ chuyến.",
		},
		{
			kind: "route",
			tone: "info",
			title: "Cung đường",
			quote: null,
			detail: "Dài 8,5 km, đi bộ khoảng 4 giờ 30 phút.",
			conclusion: null,
		},
		{
			kind: "timing",
			tone: "info",
			title: "Lịch khởi hành",
			quote: null,
			detail: "Khởi hành sau 6 ngày. Còn 7 chỗ.",
			conclusion: null,
		},
	],
	...overrides,
});

function renderPanel() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={client}>
			<TripRecommendationExplanation tripId={TRIP_ID} />
		</QueryClientProvider>
	);
}

const togglePanel = () =>
	fireEvent.click(screen.getByRole("button", { name: /Vì sao gợi ý chuyến này cho bạn/ }));

describe("TripRecommendationExplanation", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		localStorage.setItem(
			"authUser",
			JSON.stringify({ id: "camper-1", role: "camper", roles: ["camper"], status: "active" })
		);
	});
	afterEach(() => localStorage.clear());

	it("starts collapsed and shows every server-written section when expanded", async () => {
		service.getExplanation.mockResolvedValue(explanation());
		renderPanel();
		await waitFor(() =>
			expect(service.getExplanation).toHaveBeenCalledWith(TRIP_ID, expect.anything(), false)
		);
		const trigger = screen.getByRole("button", { name: /Vì sao gợi ý chuyến này cho bạn/ });
		expect(trigger).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByRole("list", { name: "Lý do gợi ý chi tiết" })).not.toBeInTheDocument();

		togglePanel();
		expect(trigger).toHaveAttribute("aria-expanded", "true");
		const list = await screen.findByRole("list", { name: "Lý do gợi ý chi tiết" });
		const items = within(list).getAllByRole("listitem");
		expect(items).toHaveLength(4);
		const fitness = items[0];
		expect(within(fitness).getByText("Vừa sức với thể lực của bạn")).toBeInTheDocument();
		expect(within(fitness).getByText("Phù hợp")).toBeInTheDocument();
		expect(
			within(fitness).getByText("“Nâng cao (Trekking đèo dốc thường xuyên)”")
		).toBeInTheDocument();
		expect(within(fitness).queryByText(/Hồ sơ sức khỏe:/)).not.toBeInTheDocument();
		expect(screen.getByText("2 phù hợp · 1 cần lưu ý · 1 thông tin")).toBeInTheDocument();
		expect(
			within(fitness).queryByText("Vì vậy bạn có thể đi trọn cung đường mà không bị quá sức.")
		).not.toBeInTheDocument();
		const conclusion = screen.getByRole("region", { name: "Kết luận" });
		expect(
			within(conclusion).queryByText("Vì vậy bạn có thể đi trọn cung đường mà không bị quá sức.")
		).not.toBeInTheDocument();
		expect(within(conclusion).getByText(explanation().summary)).toBeInTheDocument();
		expect(within(conclusion).queryByRole("list")).not.toBeInTheDocument();
		expect(within(items[1]).getByText("“Cuối tuần mình mê săn mây trên núi”")).toBeInTheDocument();
		expect(within(items[2]).getByText("Cần lưu ý")).toBeInTheDocument();
		// A trip-only fact has no quote and no conclusion; redundant timing is omitted.
		expect(within(items[3]).queryByText(/Bạn đã cung cấp/)).not.toBeInTheDocument();
		expect(within(items[3]).queryByText(/^→/)).not.toBeInTheDocument();
		expect(screen.queryByRole("heading", { name: "Lịch khởi hành" })).not.toBeInTheDocument();
		expect(screen.getByText("Kết luận")).toBeInTheDocument();
		expect(screen.getByText(explanation().summary)).toBeInTheDocument();
		expect(document.body.textContent).not.toContain(TRIP_ID.slice(0, 8));

		togglePanel();
		expect(trigger).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByRole("list", { name: "Lý do gợi ý chi tiết" })).not.toBeInTheDocument();
	});

	it("groups known conclusions while hiding the incomplete summary and unknown criteria", async () => {
		service.getExplanation.mockResolvedValue(
			explanation({
				summary: "Độ khó nằm trong mức thể lực bạn khai báo.",
				healthAssessment: {
					status: "insufficient_data",
					summary: "Chưa đủ thông tin từ hồ sơ hoặc cung đường để đánh giá mức phù hợp.",
					comparisons: [
						{
							label: "Thể lực và độ khó",
							profileValue: "Trung bình",
							tripValue: "Dễ",
							result: "match",
							detail: "Độ khó nằm trong mức thể lực bạn khai báo.",
						},
						{
							label: "Thời gian đi bộ",
							profileValue: "Chưa khai báo",
							tripValue: "120 phút",
							result: "unknown",
							detail: "Chưa đủ dữ liệu để đối chiếu.",
						},
					],
					missingInformation: ["Bạn chưa khai báo thời gian đi bộ."],
					profileConfirmedAt: null,
				},
			})
		);
		renderPanel();
		togglePanel();
		expect(await screen.findByRole("heading", { name: "Thể lực và độ khó" })).toBeInTheDocument();
		expect(screen.getByText("Có hoạt động bạn yêu thích: săn mây")).toBeInTheDocument();
		const conclusion = screen.getByRole("region", { name: "Kết luận" });
		expect(
			within(conclusion).getByText("Độ khó nằm trong mức thể lực bạn khai báo.")
		).toBeInTheDocument();
		const comparison = screen.getByRole("list", { name: "Lý do gợi ý chi tiết" });
		expect(within(comparison).getAllByRole("listitem")).toHaveLength(4);
		expect(
			within(comparison).getByRole("heading", { name: "Thể lực và độ khó" })
		).toBeInTheDocument();
		expect(
			within(comparison).getByRole("heading", { name: "Có hoạt động bạn yêu thích: săn mây" })
		).toBeInTheDocument();
		expect(
			within(comparison).queryByText("Độ khó nằm trong mức thể lực bạn khai báo.")
		).not.toBeInTheDocument();
		expect(within(conclusion).queryByText("Chưa đủ dữ liệu để đối chiếu.")).not.toBeInTheDocument();
		expect(screen.queryByText(/Chưa đủ thông tin/)).not.toBeInTheDocument();
		expect(screen.queryByRole("heading", { name: "Thời gian đi bộ" })).not.toBeInTheDocument();
	});

	it("suggests sharing the health profile when it was not considered", async () => {
		service.getExplanation.mockResolvedValue(explanation({ healthConsidered: false }));
		renderPanel();
		togglePanel();
		expect(
			await screen.findByText(/Bật chia sẻ hồ sơ sức khỏe để gợi ý xét thêm thể lực/)
		).toBeInTheDocument();
	});

	it("renders nothing for a Trip that is not in the latest suggestions", async () => {
		service.getExplanation.mockRejectedValue(new HttpError("Not Found", 404, {}));
		const { container } = renderPanel();
		await waitFor(() => expect(service.getExplanation).toHaveBeenCalled());
		await waitFor(() => expect(container).toBeEmptyDOMElement());
	});

	it("requires sharing before showing an explanation after consent is revoked", async () => {
		service.getExplanation.mockRejectedValue(
			new HttpError("Consent required", 403, { code: "HEALTH_CONSENT_REQUIRED" })
		);
		renderPanel();
		expect(
			await screen.findByRole("heading", { name: "Cần cho phép chia sẻ hồ sơ sức khỏe" })
		).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Mở hồ sơ sức khỏe" })).toBeInTheDocument();
		expect(screen.queryByText("Kết luận")).not.toBeInTheDocument();
	});

	it("hides previously loaded reasons if the AI request finds that consent was revoked", async () => {
		service.getExplanation
			.mockResolvedValueOnce(explanation({ aiInsightAvailable: true }))
			.mockRejectedValueOnce(
				new HttpError("Consent required", 403, { code: "HEALTH_CONSENT_REQUIRED" })
			);
		renderPanel();
		togglePanel();
		expect(
			await screen.findByRole("heading", { name: "Cần cho phép chia sẻ hồ sơ sức khỏe" })
		).toBeInTheDocument();
		expect(screen.queryByRole("region", { name: "Kết luận" })).not.toBeInTheDocument();
	});

	it("shows a Vietnamese error with retry, never the API message", async () => {
		service.getExplanation
			.mockRejectedValueOnce(new HttpError("Internal server error", 500, {}))
			.mockResolvedValueOnce(explanation());
		renderPanel();
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("Không tải được lý do gợi ý.");
		expect(alert).not.toHaveTextContent("Internal server error");
		fireEvent.click(within(alert).getByRole("button", { name: "Thử lại" }));
		togglePanel();
		expect(await screen.findByText("Vừa sức với thể lực của bạn")).toBeInTheDocument();
	});

	it("shows the reasons while the AI insight is pending and adds it when ready", async () => {
		let finishInsight!: (result: Explanation) => void;
		const pendingInsight = new Promise<Explanation>((resolve) => {
			finishInsight = resolve;
		});
		const base = explanation({ aiInsightAvailable: true });
		service.getExplanation.mockResolvedValueOnce(base).mockReturnValueOnce(pendingInsight);
		renderPanel();
		togglePanel();
		expect(await screen.findByRole("region", { name: "Kết luận" })).toHaveTextContent(base.summary);
		await waitFor(() => expect(service.getExplanation).toHaveBeenCalledTimes(2));
		expect(screen.queryByText("Đang tải lý do gợi ý...")).not.toBeInTheDocument();
		expect(
			screen.queryByRole("region", { name: "Phân tích từ trợ lý AI" })
		).not.toBeInTheDocument();

		finishInsight(
			explanation({
				aiInsight: {
					insight:
						"Chuyến qua đêm Bà Nà chia đều trong 2 ngày nên vừa sức với thể lực của bạn và hợp sở thích săn mây.",
					preparationTips: [
						"Mang theo áo giữ ấm cho sáng sớm trên đỉnh.",
						"Đặt thuốc Ventolin ở ngăn balo dễ lấy.",
					],
					cautionNote: "Vì có khai báo hen suyễn, bạn nên hỏi ý kiến bác sĩ trước chuyến đi.",
				},
			})
		);
		const aiRegion = await screen.findByRole("region", { name: "Phân tích từ trợ lý AI" });
		expect(within(aiRegion).getByText("Phân tích cá nhân hóa từ AI")).toBeInTheDocument();
		expect(within(aiRegion).getByText(/Chuyến qua đêm Bà Nà chia đều/)).toBeInTheDocument();
		expect(within(aiRegion).getByText("Gợi ý chuẩn bị")).toBeInTheDocument();
		expect(
			within(aiRegion).getByText("Mang theo áo giữ ấm cho sáng sớm trên đỉnh.")
		).toBeInTheDocument();
		expect(within(aiRegion).getByText(/nên hỏi ý kiến bác sĩ trước chuyến đi/)).toBeInTheDocument();
	});
});
