import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccessDiscoveryReport } from "./AccessDiscoveryNotice";
import { IncidentReferencePanel } from "./IncidentReferencePanel";
import { type IncidentDiscovery, IncidentNotices, RoutePlanner } from "./RoutePlanner";
const post = vi.hoisted(() => vi.fn());
vi.mock("../../../core/api", () => ({ httpClient: { post } }));
beforeEach(() => {
	vi.useFakeTimers();
	post.mockReset();
});
afterEach(() => {
	vi.useRealTimers();
});
const referenceLinks = () => screen.queryAllByRole("link").map((link) => link.getAttribute("href"));
it("looks up access for stable Vietnamese text while the input method is still composing", async () => {
	const sourceUrl = "https://example.com/article";
	const report: AccessDiscoveryReport = {
		status: "COMPLETE",
		findings: [
			{
				status: "SEARCH_LEAD",
				sourceDomain: "example.com",
				sourceUrl,
				activities: ["PEDESTRIAN"],
				reportedRestrictions: [
					{
						scope: "Hục Lỡ",
						matchedName: "Ghềnh Bàng",
						activities: ["SELF_GUIDED_TREK"],
						restriction: "PROHIBITED",
					},
				],
			},
		],
		mappedRestrictions: [],
	};
	post.mockImplementation(async (url) =>
		url === "/trekking-routes/access-discovery"
			? report
			: { state: "LOCATION_NOT_FOUND", items: [] }
	);
	function PlannerWithAccess() {
		const [accessReport, setAccessReport] = useState<AccessDiscoveryReport>();
		return (
			<RoutePlanner onUse={vi.fn()} accessReport={accessReport} onAccessContext={setAccessReport} />
		);
	}
	render(<PlannerWithAccess />);
	const input = screen.getByRole("textbox");
	fireEvent.compositionStart(input);
	fireEvent.change(input, { target: { value: "ghềnh bàng" } });
	await act(async () => vi.advanceTimersByTimeAsync(1600));
	expect(post).toHaveBeenCalledWith(
		"/trekking-routes/access-discovery",
		{ query: "ghềnh bàng" },
		expect.objectContaining({ signal: expect.any(AbortSignal) })
	);
	expect(screen.getByText(/Chưa xác định được vị trí chính xác trên bản đồ/)).toBeTruthy();
	expect(screen.getByRole("heading", { name: /Ghềnh Bàng \(Hục Lỡ\)/ })).toBeTruthy();
	expect(screen.getByText("Trekking tự phát")).toBeTruthy();
	expect(referenceLinks()).toContain(sourceUrl);
});
it("waits for a place name before looking up a generic location type", async () => {
	post.mockResolvedValue({ items: [], state: "LOCATION_NOT_FOUND" });
	render(<RoutePlanner onUse={vi.fn()} onAccessContext={vi.fn()} />);
	const input = screen.getByRole("textbox");

	for (const query of ["vườn", "VUON QUOC"]) {
		fireEvent.change(input, { target: { value: query } });
		fireEvent.keyDown(input, { key: "Enter" });
		await act(async () => vi.advanceTimersByTimeAsync(1500));
		expect(screen.getByText("Nhập thêm tên địa điểm để tìm kiếm.")).toBeTruthy();
		expect(screen.queryByRole("button")).toBeNull();
		expect(post).not.toHaveBeenCalled();
	}

	fireEvent.change(input, { target: { value: "Vườn quốc gia Núi Gió" } });
	await act(async () => vi.advanceTimersByTimeAsync(1500));
	expect(post.mock.calls.map(([url]) => url)).toContain("/trekking-routes/locations/resolve");
	expect(post.mock.calls.map(([url]) => url)).toContain("/trekking-routes/access-discovery");
});
it("lists national parks and starts access discovery only after a park is chosen", async () => {
	const label = "Vườn quốc gia Núi Gió";
	post.mockResolvedValueOnce({
		items: [
			{ source: "MAP", label, token: "park" },
			{ source: "MAP", label: "Vườn quốc gia Rừng Mây", token: "another-park" },
		],
	});
	post.mockResolvedValue({ items: [] });
	render(<RoutePlanner onUse={vi.fn()} onAccessContext={vi.fn()} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "VUON QUOC GIA" } });
	await act(async () => vi.advanceTimersByTimeAsync(1500));

	expect(post).toHaveBeenCalledTimes(1);
	expect(screen.getByRole("button", { name: "Vườn quốc gia Rừng Mây" })).toBeTruthy();
	await act(async () => fireEvent.click(screen.getByRole("button", { name: label })));
	expect(post).toHaveBeenCalledWith(
		"/trekking-routes/access-discovery",
		{ query: label, token: "park" },
		expect.objectContaining({ signal: expect.any(AbortSignal) })
	);
});
it("focuses a single map result immediately and waits for a choice between multiple results", async () => {
	const center = [108.8, 15.1];
	const bbox = [107.3, 13.9, 109.4, 15.8];
	const city = { source: "MAP", label: "Quảng Ngãi", token: "city", center };
	const province = {
		source: "MAP",
		label: "Tỉnh Quảng Ngãi",
		token: "province",
		center,
		bbox,
		mapOnly: true,
	};
	const onView = vi.fn();
	post.mockResolvedValueOnce({ items: [city] }).mockResolvedValueOnce({ items: [city, province] });
	render(<RoutePlanner onUse={vi.fn()} onView={onView} />);

	const input = screen.getByRole("textbox");
	fireEvent.change(input, { target: { value: "quảng ngãi" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ center, locationPin: center }));
	expect(post).toHaveBeenCalledTimes(1);

	fireEvent.change(input, { target: { value: "Quảng Ngãi" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	expect(onView).toHaveBeenLastCalledWith();
	await act(async () => fireEvent.click(screen.getByRole("button", { name: province.label })));
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({ center, bbox, locationPin: undefined })
	);
	expect(post).toHaveBeenCalledTimes(2);
	expect(screen.getByText(/Chọn một điểm trekking cụ thể/)).toBeTruthy();
});
it("hides the access note and reference list once the map lookup finds a location", async () => {
	post.mockResolvedValue({ state: "LOCATION_NOT_FOUND", items: [] });
	render(
		<RoutePlanner
			onUse={vi.fn()}
			accessReport={{
				status: "PARTIAL",
				mappedRestrictions: [],
				findings: [
					{
						status: "SEARCH_LEAD",
						sourceUrl: "https://example.com/article",
						sourceDomain: "example.com",
						activities: ["TOURISM"],
					},
				],
			}}
		/>
	);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Đỉnh Gió" } });
	await act(async () => vi.advanceTimersByTimeAsync(1100));
	expect(screen.queryByText("Nguồn tin về hạn chế tiếp cận")).toBeNull();
	expect(screen.getByText("Xem nguồn tham khảo")).toBeTruthy();
	const unresolvedNotice = /Chưa đủ thông tin để xác định hạn chế/;
	expect(screen.getByText(unresolvedNotice)).toBeTruthy();

	post.mockResolvedValueOnce({ items: [{ source: "MAP", label: "Đỉnh Gió", token: "location" }] });
	expect(screen.queryByRole("button")).toBeNull();
	fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
	expect(post).toHaveBeenLastCalledWith(
		"/trekking-routes/locations/resolve",
		{ query: "Đỉnh Gió", explicit: true },
		expect.objectContaining({ signal: expect.any(AbortSignal) })
	);
	await act(async () => vi.advanceTimersByTimeAsync(0));
	const place = screen.getByRole("button", { name: "Đỉnh Gió" });
	expect(screen.queryByText(unresolvedNotice)).toBeNull();
	expect(screen.queryByText("Xem nguồn tham khảo")).toBeNull();

	await act(async () => fireEvent.click(place));
	expect(screen.queryByText(unresolvedNotice)).toBeNull();
	expect(screen.queryByText("Xem nguồn tham khảo")).toBeNull();
});
it("shows a single incomplete search notice while retaining the references", () => {
	const report: IncidentDiscovery = {
		status: "PARTIAL",
		searchCoverage: "INCOMPLETE",
		investigation: { status: "FAILED" },
		spatialFollowup: { status: "INCOMPLETE", planned: 4, completed: 2 },
		parentAreaStatus: "UNRESOLVED",
		candidates: [
			{
				sourceUrl: "https://example.com/article",
				sourceDomain: "example.com",
				extractionStatus: "NO_AUTHORIZED_CONTENT",
				physicalSearchSignal: true,
			},
		],
		validatedExtractions: [],
	};
	const { rerender } = render(<IncidentNotices result={report} />);
	const notice = screen.getByRole("complementary", { name: "Thông tin từ nguồn bên ngoài" });
	expect(notice.textContent).toBe("Tra cứu sự cố dọc tuyến chưa đầy đủ.");
	expect(referenceLinks()).toContain("https://example.com/article");
	rerender(<IncidentNotices result={{ ...report, investigation: { status: "RUNNING" } }} />);
	expect(notice.textContent).toBe("Đang tra cứu vị trí sự cố…");
	rerender(
		<IncidentNotices compact result={{ ...report, investigation: { status: "RUNNING" } }} />
	);
	expect(notice.textContent).toBe("");
	expect(referenceLinks()).toContain("https://example.com/article");
	rerender(
		<IncidentNotices
			result={{
				...report,
				status: "AVAILABLE",
				searchCoverage: "COMPLETE",
				parentAreaStatus: "RESOLVED",
				investigation: { status: "COMPLETE" },
				spatialFollowup: { status: "COMPLETE", planned: 4, completed: 4 },
			}}
		/>
	);
	expect(notice.textContent).toBe("");
	expect(referenceLinks()).toContain("https://example.com/article");
});
it("shows the newest dated references first and puts undated links last", () => {
	const common = { sourceDomain: "example.com" };
	render(
		<IncidentReferencePanel
			sources={[
				{
					...common,
					sourceUrl: "https://example.com/old",
					sourcePublishedDate: "2025-01-01",
					sourcePriority: "GOVERNMENT_DOMAIN_REVIEW",
				},
				{
					...common,
					sourceUrl: "https://example.com/undated",
					sourcePriority: "GOVERNMENT_DOMAIN_REVIEW",
				},
				{ ...common, sourceUrl: "https://example.com/new" },
				{ ...common, sourceUrl: "https://example.com/middle", sourcePublishedDate: "2026-10-01" },
				{ ...common, sourceUrl: "https://example.com/new", sourcePublishedDate: "2026-12-07" },
			]}
		/>
	);
	const hrefs = () => screen.getAllByRole("link").map((link) => link.getAttribute("href"));
	expect(hrefs()).toEqual([
		"https://example.com/new",
		"https://example.com/middle",
		"https://example.com/old",
	]);
	fireEvent.click(screen.getByRole("button", { name: "Hiện tất cả" }));
	expect(hrefs()).toEqual([
		"https://example.com/new",
		"https://example.com/middle",
		"https://example.com/old",
		"https://example.com/undated",
	]);
});
it("distinguishes source-backed physical, access, commercial and reopening leads without confirming them", () => {
	const common = {
		sourceDomain: "example.com",
		extractionStatus: "NO_AUTHORIZED_CONTENT",
		spatialApplicability: "UNRESOLVED",
	};
	render(
		<IncidentNotices
			result={{
				status: "AVAILABLE",
				parentAreaStatus: "UNRESOLVED",
				validatedExtractions: [],
				candidates: [
					{
						...common,
						sourceUrl: "https://example.com/physical",
						physicalSearchSignal: true,
						mentionedChainageMeters: [12000],
					},
					{ ...common, sourceUrl: "https://example.com/access", accessSearchSignal: true },
					{ ...common, sourceUrl: "https://example.com/commercial", commercialCandidate: true },
					{ ...common, sourceUrl: "https://example.com/reopening", reopeningSearchSignal: true },
				],
			}}
		/>
	);
	expect(screen.queryByText(/Có nguồn đề cập gián đoạn hoặc hạn chế đi lại/)).toBeNull();
	expect(screen.queryByText(/Mốc được nhắc đến: Km12/)).toBeNull();
	const references = within(screen.getByRole("region", { name: "Nguồn tham khảo" }));
	expect(references.getByText("4")).toBeTruthy();
	expect(references.getAllByRole("link")).toHaveLength(3);
	const toggle = references.getByRole("button", { name: "Hiện tất cả" });
	expect(toggle.getAttribute("aria-expanded")).toBe("false");
	fireEvent.click(toggle);
	expect(references.getAllByRole("link")).toHaveLength(4);
	const list = references.getByRole("list");
	list.scrollTop = 48;
	fireEvent.click(references.getByRole("button", { name: "Ẩn bớt" }));
	expect(references.getAllByRole("link")).toHaveLength(3);
	expect(list.scrollTop).toBe(0);
	expect(screen.queryByText("Chi tiết sự cố")).toBeNull();
	expect(screen.getByText(/Có thông tin về hạn chế tổ chức tour/)).toBeTruthy();
	expect(screen.queryByText(/Chưa xác định vị trí sự cố trên tuyến và hiện trạng/)).toBeNull();
	expect(screen.getByText("Chưa xác định thêm khu vực quản lý cấp trên.")).toBeTruthy();
	expect(screen.getAllByRole("link")).toHaveLength(3);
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
	fireEvent.click(screen.getByText("Sử dụng tuyến"));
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
	expect(screen.queryByText("Sử dụng tuyến")).toBeNull();
	fireEvent.click(screen.getByText("Tuyến ven suối"));
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({ line: other.geometry.coordinates })
	);
});
it("shows insufficient data without forcing import", async () => {
	await search();
	await choose([]);
	expect(screen.getByText(/Chưa có tuyến đi bộ gợi ý/)).toBeTruthy();
	expect(screen.queryByText("Sử dụng tuyến")).toBeNull();
});
it("shows the search error without a retry button and supports a new search with Enter", async () => {
	const onView = vi.fn();
	const center = [108.8, 15.1];
	post.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({
		items: [{ label: "Quảng Ngãi", source: "MAP", token: "city", center }],
	});
	render(
		<RoutePlanner
			onUse={vi.fn()}
			onView={onView}
			accessReport={{ status: "UNAVAILABLE", findings: [], mappedRestrictions: [] }}
		/>
	);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Quảng Ngãi" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));

	expect(screen.getByText("Không thể tra cứu địa điểm lúc này.")).toBeTruthy();
	expect(screen.queryByText("Tra cứu quyền tiếp cận")).toBeNull();
	expect(screen.queryByRole("button", { name: "Thử lại" })).toBeNull();
	await act(async () => fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" }));
	expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ center }));
	expect(screen.queryByRole("button", { name: "Thử lại" })).toBeNull();
});
it("focuses and pins a reference location without requesting a trekking route", async () => {
	const onView = vi.fn();
	const center = [108.31163, 16.11243];
	const label = "Ghềnh Bàng (Hục Lỡ), Sơn Trà, Đà Nẵng";
	post.mockResolvedValue({
		items: [{ label, source: "MAP", referenceOnly: true, mapOnly: true, token: "ref", center }],
	});
	render(<RoutePlanner onUse={vi.fn()} onView={onView} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Hục Lỡ" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ center, locationPin: center }));
	expect(screen.queryByText(/vị trí tham khảo/i)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: label }));
	expect(screen.queryByText(/vị trí tham khảo/i)).toBeNull();
	expect(post).toHaveBeenCalledTimes(1);
});
it("cannot use a restricted suggestion", async () => {
	await search();
	await choose([{ ...candidate, eligible: false, access: "BLOCKED" }]);
	fireEvent.click(screen.getByTitle("Tuyến đang bị cấm"));
	expect(screen.getByText(/Tuyến đang bị cấm/)).toBeTruthy();
	expect(screen.queryByText("Sử dụng tuyến")).toBeNull();
});
it("renders a compact route option without repeating assessment details", async () => {
	await search();
	const warning = { status: "WARNING", code: "NOTICE", message: "Đường bị hư hỏng" };
	await choose([
		{
			...candidate,
			source: "MAPTILER",
			lengthMeters: 13980,
			expectedDurationMinutes: 535,
			assessment: "UNVERIFIED",
			assessmentAvailable: true,
			coverage: "PARTIAL",
			findings: [warning],
			warnings: [warning],
			accessDecisions: [{ effect: "WARN_ONLY", reason: warning.message }],
		},
	]);
	const option = screen.getByRole("button", { name: "Đỉnh Núi Chúa · 13,98 km · 535 phút" });
	expect(option.textContent).toBe("Đỉnh Núi Chúa · 13,98 km · 535 phút");
	expect(screen.queryByText(/MapTiler · Lộ trình đi bộ dự kiến/)).toBeNull();
	expect(screen.queryByText("Chi tiết đánh giá tuyến")).toBeNull();
	expect(screen.queryByText("Đường bị hư hỏng")).toBeNull();
	expect(screen.getByText("Sử dụng tuyến")).toBeTruthy();
});
it("preserves draft eligibility without expanding unverified findings", async () => {
	await search();
	await choose([
		{
			...candidate,
			coverage: "PARTIAL",
			assessmentAvailable: true,
			assessment: "UNVERIFIED",
			findings: [
				{ code: "NO_PATH_PROOF", status: "UNVERIFIED", message: "Cần khảo sát" },
				{ code: "COMMERCIAL_UNKNOWN", status: "UNVERIFIED", message: "Cần xác minh tổ chức" },
			],
		},
	]);
	expect(screen.queryByText("Chi tiết đánh giá tuyến")).toBeNull();
	expect(screen.queryByText("Tổ chức chuyến: cần xác minh riêng.")).toBeNull();
	expect(screen.getByText("Sử dụng tuyến")).toBeTruthy();
});
it("keeps blocked routes unusable and explains the restriction when selected", async () => {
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
	expect(screen.getByTitle("Tuyến không thể sử dụng")).toBeTruthy();
	fireEvent.click(screen.getByText("Tuyến ven suối"));
	expect(screen.getByText(/Tuyến không thể sử dụng · Không thể đi qua/)).toBeTruthy();
	expect(screen.queryByText("Sử dụng tuyến")).toBeNull();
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
	expect(screen.queryByText("Sử dụng tuyến")).toBeNull();
	expect(use).not.toHaveBeenCalled();
});

it("moves to the confirmed location before discovery and keeps it on outage", async () => {
	const onView = vi.fn();
	const center = [105, 21];
	post
		.mockResolvedValueOnce({ items: [{ label: "Đồi Đá", center, source: "MAP", token: "test" }] })
		.mockResolvedValueOnce({
			items: [],
			discovery: "INCOMPLETE",
			sources: { maptiler: "NO_START" },
		});
	render(<RoutePlanner onUse={vi.fn()} onView={onView} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Đồi Đá" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	expect(screen.queryByText(/Chưa có tuyến đi bộ gợi ý/)).toBeNull();
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: /Đồi Đá/ }));
	});
	expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ center }));
	expect(screen.getByText(/Chưa có tuyến đi bộ gợi ý/)).toBeTruthy();
	expect(screen.queryByText(/MapTiler|Dữ liệu đường mòn chưa đầy đủ/)).toBeNull();
});

it("shows incident sources independently of route selection and hides rejected facts", async () => {
	post.mockResolvedValueOnce({
		items: [
			{ label: "Đèo Sao Bạc", source: "MAP", token: "abc", incidentDiscoveryAvailable: true },
		],
	});
	const use = vi.fn();
	render(<RoutePlanner onUse={use} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Đèo Sao Bạc" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	post.mockResolvedValueOnce({
		status: "AVAILABLE",
		candidates: [
			{
				sourceUrl: "https://example.com/rejected",
				sourceDomain: "example.com",
				extractionStatus: "REJECTED",
				physicalSearchSignal: true,
				mentionedChainageMeters: [9250],
				rejectedCandidate: { incidentType: "unsupported fact" },
			},
			{
				sourceUrl: "https://example.com/accepted",
				sourceDomain: "example.com",
				extractionStatus: "EVIDENCE_VALIDATED",
			},
		],
		validatedExtractions: [
			{
				sourceUrl: "https://example.com/accepted",
				accessRestriction: "CLOSED",
				temporalStatus: "HISTORICAL_REPORT",
			},
		],
	});
	post.mockResolvedValueOnce({ items: [candidate] });
	await act(async () => fireEvent.click(screen.getByRole("button", { name: "Đèo Sao Bạc" })));
	expect(screen.queryByText(/Có nguồn đề cập gián đoạn hoặc hạn chế đi lại/)).toBeNull();
	expect(screen.queryByText(/Mốc được nhắc đến: Km9\+250/)).toBeNull();
	expect(screen.queryByText("unsupported fact")).toBeNull();
	expect(screen.getByText(/Nguồn báo đóng đường — thông tin cũ hoặc hết hiệu lực/)).toBeTruthy();
	const references = within(screen.getByRole("region", { name: "Nguồn tham khảo" }));
	expect(references.getByText("2")).toBeTruthy();
	expect(references.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
		"https://example.com/rejected",
		"https://example.com/accepted",
	]);
	expect(references.queryByRole("button", { name: "Hiện tất cả" })).toBeNull();
	expect(screen.queryByText("Chi tiết sự cố")).toBeNull();
	fireEvent.click(screen.getByText("Sử dụng tuyến"));
	expect(use).toHaveBeenCalledWith(candidate);
});

it("displays canonical selection without searching it again, and invalidates it on edit", async () => {
	const onView = vi.fn();
	await search(onView);
	await choose([candidate]);
	expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Núi Chúa");
	await act(async () => vi.advanceTimersByTimeAsync(400));
	expect(post).toHaveBeenCalledTimes(2);
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({
			origin: { position: candidate.geometry.coordinates[0] },
			destination: { position: candidate.geometry.coordinates[1] },
		})
	);
	post.mockResolvedValueOnce({ items: [{ label: "Rừng Xanh", token: "new", source: "MAP" }] });
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "rung xanh" } });
	expect(screen.queryByText("Sử dụng tuyến")).toBeNull();
	await act(async () => vi.advanceTimersByTimeAsync(400));
	expect(post).toHaveBeenLastCalledWith(
		"/trekking-routes/locations/resolve",
		{ query: "rung xanh" },
		expect.anything()
	);
	expect(post).toHaveBeenCalledTimes(3);
});

it("reuses area results while switching destination and ignores late corridor responses", async () => {
	const area = {
		status: "AVAILABLE",
		candidates: [
			{
				sourceUrl: "https://example.com/area",
				sourceDomain: "area.example",
				extractionStatus: "NO_AUTHORIZED_CONTENT",
				geographicStatus: "ADMIN_CONTEXT_UNRESOLVED",
			},
		],
		validatedExtractions: [],
	};
	const other = {
		...candidate,
		id: "b",
		name: "Thác Bạc",
		geometry: {
			type: "LineString",
			coordinates: [
				[109, 11],
				[109.04, 11.04],
			],
		},
	};
	const onView = vi.fn();
	post.mockResolvedValueOnce({
		items: [
			{
				label: "Vườn quốc gia Rừng Xanh",
				token: "abc",
				source: "MAP",
				incidentDiscoveryAvailable: true,
			},
		],
	});
	render(<RoutePlanner onUse={vi.fn()} onView={onView} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "rung xanh" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	post
		.mockResolvedValueOnce(area)
		.mockResolvedValueOnce({ items: [candidate, other], incidentRouteContextAvailable: true });
	await act(async () =>
		fireEvent.click(screen.getByRole("button", { name: "Vườn quốc gia Rừng Xanh" }))
	);
	let finish!: (v: unknown) => void;
	post.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			})
	);
	fireEvent.click(screen.getByText(candidate.name));
	post.mockResolvedValueOnce({
		status: "PARTIAL",
		searchCoverage: "INCOMPLETE",
		candidates: [
			{
				sourceUrl: "https://example.com/second",
				sourceDomain: "second.example",
				extractionStatus: "REJECTED",
			},
		],
		validatedExtractions: [],
		routeAssessment: { blocked: true },
	});
	await act(async () => fireEvent.click(screen.getByText(other.name)));
	await act(async () =>
		finish({
			status: "AVAILABLE",
			candidates: [
				{
					sourceUrl: "https://example.com/old",
					sourceDomain: "old.example",
					extractionStatus: "REJECTED",
				},
			],
			validatedExtractions: [],
		})
	);
	expect(referenceLinks()).toContain("https://example.com/area");
	expect(screen.queryByText("Chưa xác minh địa bàn của nguồn.")).toBeNull();
	expect(screen.getByText("Tra cứu sự cố dọc tuyến chưa đầy đủ.")).toBeTruthy();
	expect(referenceLinks()).toContain("https://example.com/second");
	expect(referenceLinks()).not.toContain("https://example.com/old");
	expect(screen.queryByText("Sử dụng tuyến")).toBeNull();
	expect(post.mock.calls.filter(([url]) => url.endsWith("/incident-discovery"))).toHaveLength(1);
	expect(
		post.mock.calls
			.filter(([url]) => url.endsWith("/incident-route-context"))
			.map(([, body]) => body)
	).toEqual([
		{ token: "abc", routeId: "a" },
		{ token: "abc", routeId: "b" },
	]);
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({ destination: { position: [109.04, 11.04] } })
	);
});

it("discards late area discovery when the search input is edited", async () => {
	post.mockResolvedValueOnce({
		items: [
			{ label: "Confirmed Area", token: "old", source: "MAP", incidentDiscoveryAvailable: true },
		],
	});
	const onIncidentContext = vi.fn();
	render(<RoutePlanner onUse={vi.fn()} onIncidentContext={onIncidentContext} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "typed area" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	let finish!: (v: unknown) => void;
	post
		.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				})
		)
		.mockResolvedValueOnce({ items: [] });
	await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirmed Area" })));
	post.mockResolvedValueOnce({ items: [{ label: "New Area", token: "new", source: "MAP" }] });
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "new area" } });
	await act(async () =>
		finish({
			status: "AVAILABLE",
			candidates: [
				{
					sourceUrl: "https://example.com/old",
					sourceDomain: "old.example",
					extractionStatus: "REJECTED",
				},
			],
			validatedExtractions: [],
		})
	);
	await act(async () => vi.advanceTimersByTimeAsync(400));
	expect(referenceLinks()).not.toContain("https://example.com/old");
	expect(onIncidentContext).toHaveBeenLastCalledWith();
	expect(
		post.mock.calls.filter(([url]) => url === "/trekking-routes/incident-discovery")
	).toHaveLength(1);
	expect(screen.getByRole("button", { name: "New Area" })).toBeTruthy();
});

it("selects a matching destination landmark without replacing the confirmed area or origin", async () => {
	const onView = vi.fn();
	post.mockResolvedValueOnce({
		items: [{ label: "Confirmed Park", token: "abc", source: "MAP", center: [109, 11] }],
	});
	render(<RoutePlanner onUse={vi.fn()} onView={onView} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "park" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	const from = { name: "Entrance", position: [109, 11] };
	const first = { ...candidate, from, to: { name: "First waterfall", position: [109.01, 11.01] } };
	const second = {
		...candidate,
		id: "b",
		name: "Other route",
		from,
		to: { name: "Other waterfall", position: [109.02, 11.02] },
		geometry: {
			type: "LineString",
			coordinates: [
				[109, 11],
				[109.02, 11.02],
			],
		},
	};
	post.mockResolvedValueOnce({
		items: [first, second],
		context: {
			points: [
				{ ...from, start: true },
				{ ...first.to, start: false },
				{ name: "Unrouted peak", start: false, position: [109.05, 11.05] },
			],
		},
	});
	await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirmed Park" })));
	expect(screen.queryByRole("button", { name: /Unrouted peak/ })).toBeNull();
	expect(screen.getAllByRole("button", { name: "Lối vào · Entrance" })).toHaveLength(1);
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({
			points: [
				{ ...from, start: true },
				{ ...first.to, start: false },
				{ ...second.to, start: false },
			],
		})
	);
	fireEvent.click(screen.getByRole("button", { name: /First waterfall/ }));
	fireEvent.click(screen.getByRole("button", { name: /Other waterfall/ }));
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({
			origin: from,
			destination: second.to,
			line: second.geometry.coordinates,
		})
	);
	expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Confirmed Park");
	expect(post).toHaveBeenCalledTimes(2);
});

it("preserves a confirmed blocked geometry for manual draft editing when no alternative exists", async () => {
	const onView = vi.fn();
	const use = await search(onView);
	const incident = {
		id: "physical",
		category: "PHYSICAL",
		effect: "BLOCKED",
		precision: "VERIFIED_POINT",
		applicability: "CONFIRMED_INTERSECTION",
		geometry: { type: "Point", coordinates: [109.005, 11.005] },
		reason: "Đường hư hỏng",
		sourceUrl: "https://example.invalid",
	};
	post
		.mockResolvedValueOnce({ items: [candidate], incidentRouteContextAvailable: true })
		.mockResolvedValueOnce({
			status: "NO_RELEVANT_DATA",
			candidates: [],
			validatedExtractions: [],
			spatialIncidents: [incident],
			rerouteStatus: "NO_VERIFIED_ALTERNATIVE",
			routeAssessment: { blocked: true },
		});
	await act(async () => fireEvent.click(screen.getByRole("button", { name: /Núi Chúa/ })));
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({ line: candidate.geometry.coordinates, spatialIncidents: [incident] })
	);
	expect(screen.queryByText("Sử dụng tuyến")).toBeNull();
	fireEvent.click(screen.getByText("Chỉnh sửa bản nháp"));
	expect(use).toHaveBeenCalledWith(
		expect.objectContaining({ id: candidate.id, geometry: candidate.geometry, eligible: false })
	);
});
it("previews a local alternative on the same map without silently adopting it", async () => {
	const onView = vi.fn();
	const use = await search(onView);
	const replacement = {
		type: "LineString",
		coordinates: [
			[109, 11],
			[109.005, 11.01],
			[109.01, 11.01],
		],
	};
	const alternative = {
		...candidate,
		id: "alt",
		name: "Đường tránh",
		geometry: replacement,
		replacement,
		source: "OSM",
		alternative: true,
		rerouteMode: "LOCAL",
	};
	post
		.mockResolvedValueOnce({ items: [candidate], incidentRouteContextAvailable: true })
		.mockResolvedValueOnce({
			status: "AVAILABLE",
			candidates: [],
			validatedExtractions: [],
			spatialIncidents: [],
			rerouteStatus: "LOCAL_ALTERNATIVE",
			routeAssessment: { blocked: true },
			alternative,
		});
	await act(async () => fireEvent.click(screen.getByRole("button", { name: /Núi Chúa/ })));
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({
			line: candidate.geometry.coordinates,
			alternativeLine: replacement.coordinates,
		})
	);
	expect(use).not.toHaveBeenCalled();
	const estimated = {
		id: "estimated",
		precision: "ESTIMATED_POINT",
		applicability: "POTENTIAL_APPLICABILITY",
		category: "PHYSICAL",
		effect: "UNVERIFIED",
		geometry: { type: "Point", coordinates: replacement.coordinates[0] },
	};
	post.mockResolvedValueOnce({
		status: "NO_RELEVANT_DATA",
		candidates: [],
		validatedExtractions: [],
		spatialIncidents: [estimated],
	});
	await act(async () => fireEvent.click(screen.getByText("Đường tránh")));
	fireEvent.click(screen.getByText("Sử dụng tuyến"));
	expect(use).toHaveBeenCalledWith(
		expect.objectContaining({
			id: "alt",
			geometry: replacement,
			spatialIncidents: [estimated],
		})
	);
});

it("shows initial leads and updates the map as background investigation completes", async () => {
	const initial = {
		status: "AVAILABLE",
		investigation: { status: "RUNNING" },
		candidates: [
			{
				sourceUrl: "https://example.com/initial",
				sourceDomain: "initial.example",
				extractionStatus: "NO_AUTHORIZED_CONTENT",
				physicalSearchSignal: true,
			},
		],
		validatedExtractions: [],
	};
	const marker = {
		id: "supported-point",
		precision: "VERIFIED_POINT",
		category: "PHYSICAL",
		effect: "UNVERIFIED",
		applicability: "POTENTIAL_APPLICABILITY",
		geometry: { type: "Point", coordinates: [109, 11] },
		sourceUrl: "https://example.com/initial",
	};
	const onView = vi.fn();
	post.mockResolvedValueOnce({
		items: [{ label: "Rừng Sao", source: "MAP", token: "abc", incidentDiscoveryAvailable: true }],
	});
	render(<RoutePlanner onUse={vi.fn()} onView={onView} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Rừng Sao" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	post
		.mockResolvedValueOnce(initial)
		.mockResolvedValueOnce({ items: [candidate], incidentRouteContextAvailable: true })
		.mockResolvedValueOnce(initial);
	await act(async () => fireEvent.click(screen.getByRole("button", { name: "Rừng Sao" })));
	expect(screen.getByText("Đang tra cứu vị trí sự cố…")).toBeTruthy();
	expect(referenceLinks()).toContain("https://example.com/initial");
	expect(screen.getByText("Sử dụng tuyến")).toBeTruthy();
	post
		.mockResolvedValueOnce({ ...initial, investigation: { status: "COMPLETE" } })
		.mockResolvedValueOnce({
			...initial,
			investigation: { status: "COMPLETE" },
			spatialIncidents: [marker],
		});
	await act(async () => vi.advanceTimersByTimeAsync(4000));
	expect(screen.queryByText("Đang tra cứu vị trí sự cố…")).toBeNull();
	expect(onView).toHaveBeenLastCalledWith(
		expect.objectContaining({ spatialIncidents: [marker], line: candidate.geometry.coordinates })
	);
});

it("retains initial evidence if background lookup fails and cancels polling on input change", async () => {
	const initial = {
		status: "AVAILABLE",
		investigation: { status: "QUEUED" },
		candidates: [
			{
				sourceUrl: "https://example.com/initial",
				sourceDomain: "initial.example",
				extractionStatus: "NO_AUTHORIZED_CONTENT",
			},
		],
		validatedExtractions: [],
	};
	post.mockResolvedValueOnce({
		items: [{ label: "Rừng Sao", source: "MAP", token: "abc", incidentDiscoveryAvailable: true }],
	});
	const onIncidentContext = vi.fn();
	render(<RoutePlanner onUse={vi.fn()} onIncidentContext={onIncidentContext} />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Rừng Sao" } });
	await act(async () => vi.advanceTimersByTimeAsync(400));
	post.mockResolvedValueOnce(initial).mockResolvedValueOnce({ items: [] });
	await act(async () => fireEvent.click(screen.getByRole("button", { name: "Rừng Sao" })));
	post.mockRejectedValueOnce(new Error("timeout"));
	await act(async () => vi.advanceTimersByTimeAsync(4000));
	// No suggested route exists, so references remain in the parent context
	// rather than displaying a panel before the Host selects a suggestion.
	expect(referenceLinks()).toHaveLength(0);
	expect(onIncidentContext).toHaveBeenLastCalledWith(
		"abc",
		expect.objectContaining({
			status: "PARTIAL",
			investigation: { status: "FAILED" },
			candidates: initial.candidates,
		})
	);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Khác" } });
	post.mockResolvedValueOnce({ items: [] });
	await act(async () => vi.advanceTimersByTimeAsync(9000));
	expect(referenceLinks()).toHaveLength(0);
	expect(onIncidentContext).toHaveBeenLastCalledWith();
	expect(post.mock.calls.filter(([url]) => url.endsWith("/incident-discovery"))).toHaveLength(2);
});

it("summarizes distinct reported conditions without duplicating source links", () => {
	const common = { sourceDomain: "example.com", extractionStatus: "EVIDENCE_VALIDATED" };
	const a = "https://example.com/a";
	const b = "https://example.com/b";
	render(
		<IncidentNotices
			result={{
				status: "AVAILABLE",
				candidates: [
					{ ...common, sourceUrl: a },
					{ ...common, sourceUrl: b },
				],
				validatedExtractions: [
					{
						sourceUrl: a,
						incidentId: "same",
						evidenceId: "first",
						temporalStatus: "HISTORICAL_REPORT",
						incidentType: "Sạt lở cũ",
					},
					{
						sourceUrl: b,
						incidentId: "same",
						evidenceId: "second",
						temporalStatus: "HISTORICAL_REPORT",
						incidentType: "Sạt lở cũ",
					},
					{
						sourceUrl: a,
						incidentId: "different",
						evidenceId: "third",
						temporalStatus: "RECENT_REPORTED_STATUS_REVIEW",
						incidentType: "Cây đổ",
					},
				],
			}}
		/>
	);
	expect(screen.queryByText("Chi tiết sự cố")).toBeNull();
	expect(screen.getByText(/Sạt lở cũ.*Cây đổ/)).toBeTruthy();
	expect(screen.getAllByRole("link")).toHaveLength(2);
});
