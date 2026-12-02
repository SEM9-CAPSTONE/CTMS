import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../../../core/api/httpClient";
import { toast } from "../../../shared/components/Toast";
import { sourceSchema } from "../schema/source.schema";
import {
	survivalDocumentsService as service,
	sourceActionErrorMessage,
} from "../services/survival-documents.service";
import type { DocumentDetail, EditDraft, EditorSection, SourceMetadata } from "../types";
import { SurvivalDocumentsPage } from "./SurvivalDocumentsPage";

vi.mock("../../admin-layout/components/AdminLayout", () => ({
	AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
const metadata: SourceMetadata = {
	sourceTitle: "Tài liệu giả định",
	publisher: "Tổ chức giả định",
	classification: "TREKKING_SAFETY",
	locale: "vi",
	originalLocale: "vi",
	retrievedAt: "2026-01-01",
	licenseType: "Giấy phép giả định",
	permissionEvidence: "Tác giả giả định cho phép sử dụng",
	attribution: "Tác giả giả định",
	changeSummary: "Phiên bản đầu tiên",
};
const doc: DocumentDetail = {
	id: "document-1",
	revision: 1,
	versionCount: 1,
	currentPublishedVersionId: null,
	createdBy: "actor",
	createdAt: "2026-01-01",
	updatedAt: "2026-01-01",
	processingSyncStatus: "NOT_PROCESSED",
	history: [],
	versions: [
		{
			id: "version-1",
			documentId: "document-1",
			versionNumber: 1,
			revision: 1,
			status: "DRAFT",
			preparationEligible: true,
			knowledgeRevision: 1,
			metadata: {
				...metadata,
				licenseType: undefined,
				permissionEvidence: undefined,
				attribution: undefined,
			},
			rights: {
				rightsReviewStatus: "NOT_REVIEWED",
				sourceReviewConfirmed: false,
				internalRagUseAllowed: false,
				offlineRedistributionAllowed: false,
				translationAllowed: false,
				medicalContentReviewStatus: "NOT_REVIEWED",
				evidence: "",
			},
			originalVersionId: null,
			originalFilename: "fictional.pdf",
			checksum: "a".repeat(64),
			size: 100,
			contentType: "application/pdf",
			createdBy: "actor",
			createdAt: "2026-01-01",
			reviewedBy: null,
			reviewedAt: null,
			publishedBy: null,
			publishedAt: null,
			reason: null,
		},
	],
};
const queue = {
	items: [{ ...doc, latestVersion: doc.versions[0] }],
	total: 1,
	page: 1,
	limit: 20,
	maxBytes: 52_428_800,
};
function view() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<SurvivalDocumentsPage />
		</QueryClientProvider>
	);
}
async function detail() {
	view();
	await userEvent.click(await screen.findByRole("button", { name: "Xem Tài liệu giả định" }));
	return within(await screen.findByRole("dialog"));
}
beforeEach(() => {
	vi.spyOn(service, "chunkSets").mockResolvedValue([
		{
			status: "READY",
			input_revision: 1,
			active: false,
			chunk_count: 4,
			error_code: null,
			automatic_recovery_pending: false,
			quality_report: { issues: [] },
		},
	]);
	vi.spyOn(service, "list").mockResolvedValue(queue);
	vi.spyOn(service, "detail").mockResolvedValue(structuredClone(doc));
	vi.spyOn(service, "upload").mockResolvedValue(doc);
	vi.spyOn(service, "importUrl").mockResolvedValue(doc);
	vi.spyOn(service, "edit").mockResolvedValue(doc);
	vi.spyOn(service, "action").mockResolvedValue(doc);
	vi.spyOn(service, "file").mockReturnValue(new Promise(() => {}));
	vi.spyOn(service, "verification").mockResolvedValue({
		extractionId: "set",
		revision: 0,
		preparing: false,
		available: true,
		complete: true,
		positions: [],
	});
});
afterEach(() => vi.restoreAllMocks());
describe("CTMS-050 Admin source management", () => {
	const published: DocumentDetail = {
		...doc,
		currentPublishedVersionId: doc.versions[0].id,
		processingSyncStatus: "REGENERATION_NEEDED",
		versions: [{ ...doc.versions[0], status: "PUBLISHED" }],
	};

	it("opens the version editor and requires explicit confirmation before creating a PDF", async () => {
		vi.mocked(service.detail).mockResolvedValue(published);
		vi.spyOn(service, "chunkSets").mockResolvedValue([]);
		const section: EditorSection = {
			id: "section-a",
			heading: "Chuẩn bị",
			items: [{ kind: "paragraph", text: "Kiểm tra điều kiện trước khi xuất phát.", rows: [] }],
			pages: [1],
			source: { versionNumber: 1 },
		};
		const snapshot = {
			title: metadata.sourceTitle,
			baseSections: [section],
			sections: [section],
			changes: [],
		};
		const draft: EditDraft = { id: "edit-draft", revision: 1, confirmedRevision: null, snapshot };
		const start = vi.spyOn(service, "startEdit").mockResolvedValue(draft);
		const basis = "Đã kiểm tra nội dung và điều kiện áp dụng.";
		const verify = vi.spyOn(service, "confirmEdit").mockResolvedValue({
			...draft,
			revision: 2,
			confirmedRevision: 2,
			snapshot: { ...snapshot, reviewBasis: basis },
		});
		const save = vi
			.spyOn(service, "commitEdit")
			.mockResolvedValue({ document: doc, versionId: doc.versions[0].id });
		const panel = await detail();
		await userEvent.click(panel.getByRole("button", { name: "Tạo phiên bản mới" }));
		await userEvent.click(
			await screen.findByRole("button", { name: "Chỉnh sửa từ phiên bản hiện tại" })
		);
		const dialog = within(
			await screen.findByRole("dialog", { name: "Chỉnh sửa từ phiên bản hiện tại" })
		);
		await userEvent.click(dialog.getByRole("button", { name: "Chuẩn bị bản nháp" }));
		expect(start).toHaveBeenCalledWith(doc.id, doc.revision);
		const commit = await dialog.findByRole("button", { name: "Tạo bản nháp PDF" });
		expect(commit).toBeDisabled();
		await userEvent.type(dialog.getByRole("textbox", { name: "Căn cứ xác nhận nội dung" }), basis);
		await userEvent.click(dialog.getByRole("button", { name: "Xác nhận nội dung" }));
		expect(verify).toHaveBeenCalledWith(
			doc.id,
			draft.id,
			expect.objectContaining({ expectedRevision: 1, reviewBasis: basis })
		);
		await waitFor(() => expect(commit).toBeEnabled());
		await userEvent.click(commit);
		expect(save).toHaveBeenCalledWith(
			doc.id,
			draft.id,
			expect.objectContaining({ expectedRevision: 2 })
		);
		expect(service.action).not.toHaveBeenCalled();
	});

	it("polls preparation after publication without exposing processing controls or counts", async () => {
		vi.mocked(service.detail).mockResolvedValue(published);
		const ready = {
			extractionId: "set",
			revision: 0,
			preparing: false,
			available: true,
			complete: true,
			positions: [],
		};
		vi.mocked(service.verification)
			.mockResolvedValueOnce({ ...ready, preparing: true, available: false, complete: false })
			.mockResolvedValue(ready);
		const panel = await detail();
		expect(await panel.findByText("Đang chuẩn bị nội dung, vui lòng chờ…")).toBeInTheDocument();
		expect(panel.queryByRole("button", { name: "Bắt đầu xử lý" })).toBeNull();
		await waitFor(
			() => expect(panel.queryByText("Đang chuẩn bị nội dung, vui lòng chờ…")).toBeNull(),
			{ timeout: 6500 }
		);
		expect(service.verification).toHaveBeenCalledTimes(2);
		expect(panel.queryByText(/đoạn trích|READY|embedding/)).toBeNull();
	});

	it.each([true, false])(
		"uses ordinary preparation feedback without revealing technical failure state (%s)",
		async (preparing) => {
			vi.mocked(service.detail).mockResolvedValue(published);
			vi.mocked(service.verification).mockResolvedValue({
				extractionId: "set",
				revision: 0,
				preparing,
				available: false,
				complete: false,
				positions: [],
			});
			const panel = await detail();
			expect(
				await panel.findByText(
					preparing
						? "Đang chuẩn bị nội dung, vui lòng chờ…"
						: "Chưa thể chuẩn bị nội dung. Vui lòng kiểm tra lại sau."
				)
			).toBeInTheDocument();
			expect(panel.queryByText(/FAILED|ingestion_transport|chunk|OCR/)).toBeNull();
			expect(panel.queryByRole("button", { name: "Thử lại xử lý" })).toBeNull();
		}
	);

	it("provides content verification for an omission without blaming the PDF", async () => {
		vi.mocked(service.detail).mockResolvedValue(published);
		vi.mocked(service.verification).mockResolvedValue({
			extractionId: "set",
			revision: 0,
			preparing: false,
			available: true,
			complete: false,
			positions: [
				{
					id: "a".repeat(64),
					page: 17,
					label: "Đoạn văn",
					kind: "text",
					originalText: "Cảnh báo cần đối chiếu",
					text: "Cảnh báo cần đối chiếu",
					bbox: { l: 10, t: 20, r: 100, b: 40, coord_origin: "TOPLEFT" },
					resolved: false,
					canExclude: false,
					needsVisualCheck: false,
					needsAnchor: false,
					anchors: [],
				},
			],
		});
		const panel = await detail();
		expect(
			await panel.findByText(
				"Có 1 vị trí cần đối chiếu trên 1 trang trước khi sử dụng trong trợ lý AI."
			)
		).toBeInTheDocument();
		expect(panel.getByRole("button", { name: "Kiểm tra nội dung" })).toBeInTheDocument();
		expect(panel.queryByText(/tải lên bản PDF|missing_critical_pdf_text/)).toBeNull();
		expect(panel.queryByRole("button", { name: "Thử lại xử lý" })).toBeNull();
	});

	it("shows why a published source is ineligible without an approval control", async () => {
		const reason = "Nguồn PDF chưa được xác nhận để xử lý cho Trợ lý AI.";
		vi.mocked(service.detail).mockResolvedValue({
			...published,
			processingSyncStatus: "NOT_PROCESSED",
			processingBlockedReason: reason,
		});
		vi.mocked(service.action).mockResolvedValue(published);
		vi.spyOn(service, "chunkSets").mockResolvedValue([]);
		const panel = await detail();
		expect(await panel.findByText(reason)).toBeInTheDocument();
		expect(panel.queryByRole("button", { name: "Cho phép xử lý" })).toBeNull();
		expect(service.action).not.toHaveBeenCalled();
	});
	it("shows loading until authoritative list arrives", async () => {
		vi.mocked(service.list).mockReturnValue(new Promise(() => {}));
		view();
		expect(screen.getByText("Đang tải tài liệu…")).toBeInTheDocument();
	});
	it("renders actual list and empty state", async () => {
		vi.mocked(service.list).mockResolvedValue({ ...queue, items: [], total: 0 });
		view();
		expect(await screen.findByText("Kho tài liệu đang trống.")).toBeInTheDocument();
		expect(screen.getByText("0 tài liệu trong kết quả")).toBeInTheDocument();
	});
	it.each([401, 403, 409, 503])(
		"displays server error %s without false success",
		async (status) => {
			vi.mocked(service.list).mockRejectedValue(new HttpError("Không thể tải nguồn", status, {}));
			view();
			expect(await screen.findByRole("alert")).toHaveTextContent("Không thể tải nguồn");
			expect(screen.queryByRole("button", { name: "Xuất bản" })).not.toBeInTheDocument();
		}
	);
	it("filters through the real service boundary", async () => {
		view();
		await screen.findByRole("table");
		fireEvent.change(screen.getByRole("combobox", { name: "Trạng thái" }), {
			target: { value: "PUBLISHED" },
		});
		await waitFor(() =>
			expect(service.list).toHaveBeenLastCalledWith(
				expect.objectContaining({ status: "PUBLISHED", page: 1 })
			)
		);
	});
	it("imports only the selected URL and keeps common metadata while switching modes", async () => {
		const fetch = vi.spyOn(globalThis, "fetch");
		const sourceUrl = "https://example.org/manual?download=1";
		const user = userEvent.setup();
		view();
		expect(screen.queryByText("Gợi ý nguồn chính thống")).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: /^Thêm tài liệu$/ }));
		await user.type(screen.getByLabelText(/^Tên tài liệu/), metadata.sourceTitle);
		const file = new File(["test bytes"], "fictional.pdf", { type: "application/pdf" });
		await user.upload(screen.getByLabelText("Tệp PDF"), file);
		await user.click(screen.getByRole("button", { name: "Nhập URL PDF" }));
		expect(screen.getByLabelText(/^Tên tài liệu/)).toHaveValue(metadata.sourceTitle);
		expect(screen.queryByLabelText("Tệp PDF")).not.toBeInTheDocument();
		await user.type(screen.getByLabelText(/URL (tệp )?PDF/), sourceUrl);
		await user.click(screen.getByRole("button", { name: "Lưu bản nháp" }));
		await waitFor(() =>
			expect(service.importUrl).toHaveBeenCalledWith(
				expect.objectContaining({ sourceTitle: metadata.sourceTitle }),
				sourceUrl,
				undefined
			)
		);
		expect(fetch).not.toHaveBeenCalled();
		expect(service.upload).not.toHaveBeenCalled();
		expect(service.action).not.toHaveBeenCalled();
	});
	it("requires metadata and an actual supplied file", async () => {
		view();
		await userEvent.click(screen.getByRole("button", { name: /^Thêm tài liệu$/ }));
		expect(await screen.findByText(/Dung lượng tối đa 50\.0 MB/)).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "Lưu bản nháp" }));
		expect(await screen.findByText("Nhập tên tài liệu")).toBeInTheDocument();
		expect(service.upload).not.toHaveBeenCalled();
	});
	it("displays the server upload size error in Vietnamese", async () => {
		vi.mocked(service.upload).mockRejectedValue(new HttpError("File too large", 413, {}));
		const user = userEvent.setup();
		view();
		await user.click(screen.getByRole("button", { name: /^Thêm tài liệu$/ }));
		await user.type(screen.getByLabelText(/^Tên tài liệu/), metadata.sourceTitle);
		const file = new File(["test bytes"], "fictional.pdf", { type: "application/pdf" });
		await user.upload(screen.getByLabelText("Tệp PDF"), file);
		await user.click(screen.getByRole("button", { name: "Lưu bản nháp" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Tệp PDF vượt quá dung lượng cho phép."
		);
	});
	it("publishes the selected PDF after preparation without another click", async () => {
		const notify = vi.spyOn(toast, "success");
		const user = userEvent.setup();
		view();
		await user.click(screen.getByRole("button", { name: /^Thêm tài liệu$/ }));
		const editor = within(await screen.findByRole("dialog", { name: "Thêm tài liệu sinh tồn" }));
		expect(editor.getByLabelText("URL nguồn tham khảo")).toBeInTheDocument();
		expect(editor.queryByText("Nguồn và quyền sử dụng")).not.toBeInTheDocument();
		await user.type(editor.getByLabelText(/Tên tài liệu/), metadata.sourceTitle);
		const file = new File(["test bytes"], "fictional.pdf", { type: "application/pdf" });
		fireEvent.drop(editor.getByText("Kéo thả tệp PDF vào đây hoặc"), {
			dataTransfer: { files: [file] },
		});
		expect(editor.getByRole("button", { name: "Chọn tệp khác" })).toBeInTheDocument();
		await user.click(editor.getByRole("button", { name: "Xuất bản" }));

		expect(service.upload).toHaveBeenCalledOnce();
		await waitFor(() =>
			expect(service.action).toHaveBeenCalledWith(doc.id, doc.versions[0].id, "prepare", {
				expectedRevision: doc.versions[0].revision,
				expectedDocumentRevision: doc.revision,
				confirmSource: true,
			})
		);
		await waitFor(() =>
			expect(service.action).toHaveBeenNthCalledWith(
				2,
				doc.id,
				doc.versions[0].id,
				"publish",
				expect.objectContaining({ expectedRevision: doc.versions[0].revision })
			)
		);
		await waitFor(() => expect(notify).toHaveBeenCalledWith("Đã xuất bản tài liệu."));
	});
	it.each([
		["upload", "SOURCE_DUPLICATE_PDF", "Nội dung PDF đã tồn tại."],
		["upload", "SOURCE_DUPLICATE_PDF_NAME_AND_CONTENT", "Tên và nội dung PDF đã tồn tại."],
		["url", "SOURCE_DUPLICATE_PDF_NAME", "Tên tệp PDF đã tồn tại."],
	] as const)(
		"shows the existing PDF and opens its exact version after %s returns %s",
		async (method, code, message) => {
			const documentId = "e0653467-0be3-444f-a406-1df4b48b3b1b";
			const versionId = "59a2fa7e-301c-4d91-952a-e177cd96fbd2";
			const match = {
				...doc.versions[0],
				id: versionId,
				documentId,
				metadata: { ...metadata, sourceTitle: "Cẩm nang gốc" },
			};
			vi.mocked(service.detail).mockResolvedValue({
				...doc,
				id: documentId,
				versionCount: 2,
				versions: [
					{
						...doc.versions[0],
						documentId,
						versionNumber: 2,
						metadata: { ...metadata, sourceTitle: "Cẩm nang mới hơn" },
					},
					match,
				],
			});
			const mutation = method === "upload" ? service.upload : service.importUrl;
			vi.mocked(mutation).mockRejectedValue(
				new HttpError(message, 409, {
					code,
					documentId,
					versionId,
					versionNumber: 1,
					sourceTitle: match.metadata.sourceTitle,
				})
			);

			const user = userEvent.setup();
			view();
			await user.click(screen.getByRole("button", { name: /^Thêm tài liệu$/ }));
			await user.type(screen.getByLabelText(/^Tên tài liệu/), "Cẩm nang định thêm");
			if (method === "url") {
				await user.click(screen.getByRole("button", { name: "Nhập URL PDF" }));
				await user.type(screen.getByLabelText(/URL (tệp )?PDF/), "https://example.org/manual");
			} else {
				const file = new File(["test bytes"], "renamed.pdf", { type: "application/pdf" });
				await user.upload(screen.getByLabelText("Tệp PDF"), file);
			}
			await user.click(screen.getByRole("button", { name: "Lưu bản nháp" }));
			expect(await screen.findByRole("alert")).toHaveTextContent(
				`${message} Cẩm nang gốc · Phiên bản 1`
			);
			expect(screen.getByLabelText(/^Tên tài liệu/)).toHaveValue("Cẩm nang định thêm");
			expect(screen.queryByText("Đã lưu bản nháp riêng tư.")).not.toBeInTheDocument();
			expect(screen.getByRole("button", { name: "Lưu bản nháp" })).toBeDisabled();
			await user.click(screen.getByRole("button", { name: "Mở phiên bản đã có" }));
			const existing = await screen.findByRole("dialog", { name: match.metadata.sourceTitle });
			await user.click(within(existing).getByRole("tab", { name: "Phiên bản" }));
			expect(within(existing).getByLabelText("Lịch sử phiên bản")).toHaveValue(versionId);
			expect(service.detail).toHaveBeenCalledWith(documentId);
		}
	);
	it("shows exact provenance, retained versions and draft-only actions", async () => {
		const panel = await detail();
		expect(panel.getByText("Bản nháp")).toBeInTheDocument();
		expect(panel.queryByText("Thông tin tài liệu và quyền sử dụng")).not.toBeInTheDocument();
		expect(panel.getByRole("button", { name: "Sửa thông tin" })).toBeInTheDocument();
		expect(panel.getByRole("button", { name: "Xuất bản" })).toBeInTheDocument();
		expect(panel.queryByRole("button", { name: "Gửi duyệt" })).not.toBeInTheDocument();
	});
	it("edits draft information while retaining the stored source and provenance", async () => {
		const storedMetadata = {
			...metadata,
			sourceUrl: "https://example.org/manual.pdf",
			sourcePublishedAt: "2025-12-10T21:00:00Z",
			retrievedAt: "2026-01-01T21:00:00Z",
			licenseUrl: "https://example.org/license",
		};
		vi.mocked(service.detail).mockResolvedValue({
			...doc,
			versions: [{ ...doc.versions[0], metadata: storedMetadata }],
		});
		const user = userEvent.setup();
		const panel = await detail();
		await user.click(panel.getByRole("button", { name: "Sửa thông tin" }));
		const editor = within(await screen.findByRole("dialog", { name: "Sửa thông tin bản nháp" }));
		expect(editor.queryByLabelText("URL nguồn tham khảo")).not.toBeInTheDocument();
		expect(editor.queryByText("Nguồn và quyền sử dụng")).not.toBeInTheDocument();
		expect(editor.queryByText("Thông tin xuất xứ")).not.toBeInTheDocument();
		expect(editor.getByLabelText("Tổ chức / Tác giả")).toHaveValue(storedMetadata.publisher);
		const title = editor.getByLabelText("Tên tài liệu");
		await user.clear(title);
		await user.type(title, "Cẩm nang đã cập nhật");
		await user.click(editor.getByRole("button", { name: "Lưu bản nháp" }));
		await waitFor(() =>
			expect(service.edit).toHaveBeenCalledWith(
				doc.id,
				doc.versions[0].id,
				doc.versions[0].revision,
				{ ...storedMetadata, sourceTitle: "Cẩm nang đã cập nhật" }
			)
		);
	});
	it("blocks duplicate submissions and waits for server confirmation", async () => {
		let finish!: (value: DocumentDetail) => void;
		vi.mocked(service.action).mockReturnValue(
			new Promise((resolve) => {
				finish = resolve;
			})
		);
		const panel = await detail();
		const button = panel.getByRole("button", { name: "Xuất bản" });
		await waitFor(() => expect(button).toBeEnabled());
		fireEvent.click(button);
		fireEvent.click(button);
		await waitFor(() => expect(service.action).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(button).toBeDisabled());
		expect(panel.queryByText("Đã xuất bản")).not.toBeInTheDocument();
		finish(doc);
		await waitFor(() => expect(button).not.toBeInTheDocument());
	});
	it("renders stale conflict and reloads authoritative state", async () => {
		vi.mocked(service.action).mockRejectedValue(
			new HttpError("Tài liệu đã thay đổi. Vui lòng tải lại.", 409, {})
		);
		const panel = await detail();
		await waitFor(() => expect(panel.getByRole("button", { name: "Xuất bản" })).toBeEnabled());
		await userEvent.click(panel.getByRole("button", { name: "Xuất bản" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Tài liệu đã thay đổi");
		await waitFor(() => expect(service.detail).toHaveBeenCalledTimes(2));
	});
	it("publishes an existing draft without sending permission grants", async () => {
		const panel = await detail();
		expect(panel.queryByRole("checkbox")).not.toBeInTheDocument();
		await waitFor(() => expect(panel.getByRole("button", { name: "Xuất bản" })).toBeEnabled());
		await userEvent.click(panel.getByRole("button", { name: "Xuất bản" }));
		await waitFor(() =>
			expect(service.action).toHaveBeenCalledWith(doc.id, doc.versions[0].id, "publish", {
				expectedRevision: doc.versions[0].revision,
				expectedDocumentRevision: doc.revision,
			})
		);
	});
	it("records explicit usage rights in the existing document detail without reconfirming the source", async () => {
		vi.mocked(service.detail).mockResolvedValue({
			...doc,
			versions: [{ ...doc.versions[0], metadata, sourceVerified: true }],
		});
		const panel = await detail();
		await userEvent.click(panel.getByRole("button", { name: "Cập nhật quyền sử dụng" }));
		expect(
			panel.queryByLabelText("Đã xác minh nguồn của đúng phiên bản PDF này")
		).not.toBeInTheDocument();
		await userEvent.selectOptions(panel.getByLabelText("Quyết định sử dụng"), "PERMITTED");
		await userEvent.click(panel.getByLabelText("Xử lý nội bộ và trả lời từ tài liệu bằng AI"));
		await userEvent.click(panel.getByLabelText("Phân phối văn bản trích xuất ngoại tuyến"));
		await userEvent.click(panel.getByRole("button", { name: "Lưu quyền sử dụng" }));
		await waitFor(() =>
			expect(service.action).toHaveBeenCalledWith(doc.id, doc.versions[0].id, "rights", {
				expectedRevision: doc.versions[0].revision,
				expectedDocumentRevision: doc.revision,
				confirmSource: false,
				licenseType: metadata.licenseType,
				licenseUrl: metadata.licenseUrl,
				attribution: metadata.attribution,
				rights: {
					rightsReviewStatus: "PERMITTED",
					sourceReviewConfirmed: true,
					internalRagUseAllowed: true,
					offlineRedistributionAllowed: false,
					offlineTextRedistributionAllowed: true,
					translationAllowed: false,
					medicalContentReviewStatus: "NOT_REVIEWED",
					evidence: metadata.permissionEvidence,
				},
			})
		);
	});
	it.each(["PENDING", "RUNNING", "FAILED", "NEEDS_REVIEW", "OBSOLETE"] as const)(
		"blocks publication while preparation is %s",
		async (status) => {
			vi.mocked(service.chunkSets).mockResolvedValue([
				{
					status,
					input_revision: 1,
					active: false,
					chunk_count: 0,
					error_code: null,
					automatic_recovery_pending: false,
					quality_report: null,
				},
			]);
			const panel = await detail();
			await waitFor(() => expect(service.chunkSets).toHaveBeenCalled());
			expect(panel.getByRole("button", { name: "Xuất bản" })).toBeDisabled();
			expect(service.action).not.toHaveBeenCalled();
		}
	);
	it("blocks a stale READY revision and explains why publication is unavailable", async () => {
		vi.mocked(service.chunkSets).mockResolvedValue([
			{
				status: "READY",
				input_revision: 2,
				active: false,
				chunk_count: 4,
				error_code: null,
				automatic_recovery_pending: false,
				quality_report: { issues: [] },
			},
		]);
		const panel = await detail();
		expect(panel.getByRole("button", { name: "Xuất bản" })).toBeDisabled();
		expect(
			panel.getByText("Chỉ có thể xuất bản khi nội dung của bản nháp đã sẵn sàng.")
		).toBeInTheDocument();
	});
	it("requires source confirmation before preparing an unverified private draft", async () => {
		vi.mocked(service.detail).mockResolvedValue({
			...doc,
			versions: [{ ...doc.versions[0], preparationEligible: false }],
		});
		const panel = await detail();
		expect(panel.getByRole("button", { name: "Xuất bản" })).toBeDisabled();
		await userEvent.click(
			panel.getByRole("button", { name: "Xác nhận nguồn và chuẩn bị nội dung" })
		);
		await waitFor(() =>
			expect(service.action).toHaveBeenCalledWith(
				doc.id,
				doc.versions[0].id,
				"prepare",
				expect.objectContaining({ confirmSource: true, expectedDocumentRevision: doc.revision })
			)
		);
	});
	it("previews a historical PDF and requires a restoration reason before creating its new draft", async () => {
		vi.mocked(service.detail).mockResolvedValue({
			...doc,
			versions: [{ ...doc.versions[0], status: "SUPERSEDED", publishedAt: "2026-01-01" }],
		});
		const panel = await detail();
		await userEvent.click(panel.getByRole("button", { name: "Khôi phục thành bản nháp mới" }));
		const modal = within(
			await screen.findByRole("dialog", { name: "Khôi phục tài liệu thành bản nháp mới" })
		);
		expect(modal.getByRole("button", { name: "Xác nhận tạo bản nháp" })).toBeDisabled();
		await userEvent.type(
			modal.getByLabelText("Lý do khôi phục"),
			"Khôi phục hướng dẫn phù hợp với hành trình hiện tại."
		);
		await userEvent.click(modal.getByRole("button", { name: "Xác nhận tạo bản nháp" }));
		await waitFor(() =>
			expect(service.action).toHaveBeenCalledWith(doc.id, doc.versions[0].id, "restore", {
				expectedRevision: 1,
				expectedDocumentRevision: doc.revision,
				reason: "Khôi phục hướng dẫn phù hợp với hành trình hiện tại.",
			})
		);
	});
	it("localizes technical action errors without exposing API messages", () => {
		expect(sourceActionErrorMessage(new HttpError("Internal server error", 500, {}))).toBe(
			"Chưa thực hiện được thao tác. Vui lòng thử lại sau."
		);
		expect(sourceActionErrorMessage(new HttpError("Forbidden", 403, {}))).toBe(
			"Bạn không có quyền thực hiện thao tác này."
		);
	});
	it("validates minimal draft metadata and rejects invalid locales", () => {
		expect(sourceSchema.safeParse(metadata).success).toBe(true);
		expect(
			sourceSchema.safeParse({
				sourceTitle: metadata.sourceTitle,
				classification: metadata.classification,
				locale: metadata.locale,
			}).success
		).toBe(true);
		expect(sourceSchema.safeParse({ ...metadata, locale: "../../vi" }).success).toBe(false);
	});
});
