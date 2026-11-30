import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { queryKeys } from "../../../core/api/queryKeys";
import { Modal } from "../../../shared/components/Modal";
import { toast } from "../../../shared/components/Toast";
import { createUuid } from "../../../shared/utils/uuid";
import type {
	ContentVerification,
	VerificationPosition,
	VerificationSubmission,
} from "../content-verification.types";
import { usePdfDocument } from "../hooks/usePdfDocument";
import { useSourceFile } from "../hooks/useSourceFile";
import { survivalDocumentsService as service } from "../services/survival-documents.service";
import { PdfCanvas } from "./PdfCanvas";

const button = "rounded-lg border border-[#dfe8df] px-3 py-2 text-sm disabled:opacity-50";

function SourceRegion({
	documentId,
	versionId,
	position,
	activeBlock,
}: {
	documentId: string;
	versionId: string;
	position: VerificationPosition;
	activeBlock?: NonNullable<VerificationPosition["blocks"]>[number];
}) {
	const { file } = useSourceFile(documentId, versionId);
	const pdf = usePdfDocument(file.data);
	const [zoom, setZoom] = useState(1);
	const scrollport = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const pdfDocument = pdf?.document;
	useEffect(() => {
		const element = scrollport.current;
		if (!pdfDocument || !element) return;
		const measure = () => {
			const width = Math.max(0, element.clientWidth - 8);
			const height = Math.max(0, element.clientHeight - 8);
			setSize((previous) =>
				previous.width === width && previous.height === height ? previous : { width, height }
			);
		};
		measure();
		if (typeof ResizeObserver === "undefined") {
			window.addEventListener("resize", measure);
			return () => window.removeEventListener("resize", measure);
		}
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [pdfDocument]);
	return (
		<div className="min-w-0 space-y-2 md:sticky md:top-0 md:self-start">
			<div className="flex items-center justify-between gap-2">
				<p className="text-sm font-medium">PDF gốc · Trang {position.page}</p>
				<div>
					<button
						type="button"
						className={button}
						disabled={zoom <= 1}
						onClick={() => setZoom(Math.max(1, zoom - 0.5))}
					>
						Thu nhỏ
					</button>{" "}
					<button
						type="button"
						className={button}
						disabled={zoom >= 3}
						onClick={() => setZoom(Math.min(3, zoom + 0.5))}
					>
						Phóng to
					</button>
				</div>
			</div>
			{file.isError || pdf?.failed ? (
				<p role="alert">
					Không tải được PDF.{" "}
					<button type="button" onClick={() => void file.refetch()}>
						Thử lại
					</button>
				</p>
			) : pdf?.document ? (
				<div
					ref={scrollport}
					className="h-[60dvh] overflow-auto bg-[#f0f4f0] p-1 [scrollbar-gutter:stable]"
				>
					<PdfCanvas
						document={pdf.document}
						page={position.page}
						width={size.width}
						fitHeight={size.height}
						zoom={zoom}
						highlight={activeBlock?.bbox ?? position.bbox}
						focusHighlight={zoom > 1 || !!activeBlock?.bbox}
					/>
				</div>
			) : (
				<output>Đang mở trang PDF…</output>
			)}
		</div>
	);
}

export function initialRows(position: VerificationPosition): string[][] {
	if (position.resolved && position.text.includes("|"))
		return position.text
			.split("\n")
			.filter((_, i) => i !== 1)
			.map((line) =>
				line
					.trim()
					.replace(/^\||\|$/g, "")
					.split("|")
					.map((cell) => cell.trim())
			);
	const table = position.table;
	if (!table)
		return [
			["", ""],
			["", ""],
		];
	return Array.from({ length: Math.max(2, table.num_rows) }, (_, row) =>
		Array.from(
			{ length: Math.max(1, table.num_cols) },
			(_, col) =>
				table.table_cells.find(
					(cell) => cell.start_row_offset_idx === row && cell.start_col_offset_idx === col
				)?.text ?? ""
		)
	);
}
export function tableText(rows: string[][]): string {
	return [rows[0], rows[0].map(() => "---"), ...rows.slice(1)]
		.map((row) => `| ${row.join(" | ")} |`)
		.join("\n");
}

function sourceCellAt(position: VerificationPosition, row: number, col: number) {
	if (position.resolved) return undefined;
	return position.table?.table_cells.find(
		(cell) =>
			row >= cell.start_row_offset_idx &&
			row < cell.end_row_offset_idx &&
			col >= cell.start_col_offset_idx &&
			col < cell.end_col_offset_idx
	);
}

function VerificationForm({
	position,
	state,
	documentId,
	versionId,
	onSaved,
	onBusy,
	onBlockFocus,
}: {
	position: VerificationPosition;
	state: ContentVerification;
	documentId: string;
	versionId: string;
	onSaved: (state: ContentVerification) => void;
	onBusy: (value: boolean) => void;
	onBlockFocus: (ref: string) => void;
}) {
	const [text, setText] = useState(position.text);
	const [rows, setRows] = useState(() => initialRows(position));
	const [blocks, setBlocks] = useState(position.blocks ?? []);
	const [source, setSource] = useState(false);
	const [context, setContext] = useState(false);
	const [visual, setVisual] = useState(false);
	const [exclude, setExclude] = useState(false);
	const [emptyForm, setEmptyForm] = useState(false);
	const [reason, setReason] = useState("");
	const [anchor, setAnchor] = useState(position.afterItemRef ?? "");
	const receipt = useRef<{ signature: string; id: string }>();
	const mutation = useMutation({
		mutationFn: (payload: VerificationSubmission) =>
			service.verifyContent(documentId, versionId, position.id, payload),
		onSuccess: (data) => {
			toast.success("Đã lưu nội dung đối chiếu.");
			onSaved(data);
		},
		onError: () =>
			toast.error(
				"Chưa lưu được nội dung. Bản chỉnh sửa vẫn được giữ; hãy tải lại danh sách nếu có người khác vừa cập nhật."
			),
		onSettled: () => onBusy(false),
	});
	function save() {
		if (
			!emptyForm &&
			position.kind === "table" &&
			rows.some((row) => row.some((cell) => /[|\n]/.test(cell)))
		) {
			toast.error("Mỗi ô bảng cần giữ trên một dòng và không chứa dấu gạch đứng.");
			return;
		}
		const useBlocks = !exclude && position.kind !== "table" && blocks.length > 1;
		const value = emptyForm
			? position.originalText
			: position.kind === "table"
				? tableText(
						rows.map((row, r) =>
							row.map((value, c) => {
								const cell = sourceCellAt(position, r, c);
								return cell ? rows[cell.start_row_offset_idx][cell.start_col_offset_idx] : value;
							})
						)
					)
				: useBlocks
					? blocks.map((block) => block.text).join("\n")
					: text;
		const body = {
			extractionId: state.extractionId as string,
			expectedRevision: state.revision,
			action: emptyForm
				? ("confirm" as const)
				: exclude
					? ("exclude" as const)
					: position.kind === "image"
						? ("describe" as const)
						: position.kind === "table" || value.trim() !== position.originalText.trim()
							? ("correct" as const)
							: ("confirm" as const),
			text:
				exclude && (position.kind === "image" || position.canExcludeIllustrationOcr) ? "" : value,
			source_checked: source,
			context_checked: context,
			visual_checked: visual,
			...(exclude || emptyForm ? { reason } : {}),
			...(position.needsAnchor ? { after_item_ref: anchor } : {}),
			...(useBlocks
				? { block_texts: Object.fromEntries(blocks.map((block) => [block.ref, block.text])) }
				: {}),
		};
		const signature = JSON.stringify(body);
		if (receipt.current?.signature !== signature) receipt.current = { signature, id: createUuid() };
		onBusy(true);
		mutation.mutate({ ...body, requestId: receipt.current.id });
	}
	return (
		<fieldset disabled={mutation.isPending || state.preparing} className="min-w-0 space-y-3">
			<legend className="text-sm font-semibold">
				{position.kind === "image" ? "Mô tả nội dung hình ảnh" : "Nội dung đã đối chiếu"}
			</legend>
			{position.instruction && (
				<p className="text-sm text-muted-foreground">{position.instruction}</p>
			)}
			{!!position.integrityFindings?.length && (
				<details open={!position.resolved}>
					<summary className="cursor-pointer text-sm">Lý do cần đối chiếu</summary>
					<ul className="list-disc space-y-1 pl-5 text-sm">
						{position.integrityFindings.map((finding) => (
							<li key={finding}>{finding}</li>
						))}
					</ul>
					{position.recoveryAttempts?.map(({ method, outcome }, index) => (
						<p key={`${index}-${method}`} className="mt-1 text-sm">
							{method} · {outcome}
						</p>
					))}
				</details>
			)}
			<details>
				<summary className="cursor-pointer text-sm">Văn bản trích xuất ban đầu</summary>
				<p className="max-h-40 overflow-auto whitespace-pre-wrap text-sm">
					{position.originalText || "Chưa có văn bản trích xuất ở vùng này."}
				</p>
			</details>
			{position.alternativeText && (
				<details>
					<summary className="cursor-pointer text-sm">
						Văn bản đọc bổ sung — cần đối chiếu với PDF
					</summary>
					<p className="max-h-40 overflow-auto whitespace-pre-wrap text-sm">
						{position.alternativeText}
					</p>
				</details>
			)}
			{position.emptyForm && (
				<label className="flex gap-2 text-sm">
					<input
						type="checkbox"
						checked={emptyForm}
						onChange={(e) => setEmptyForm(e.target.checked)}
					/>
					Tôi đã kiểm tra: đây là biểu mẫu trống, không có dữ liệu hoặc hướng dẫn cần sử dụng.
				</label>
			)}
			{emptyForm && (
				<textarea
					aria-label="Căn cứ xác nhận biểu mẫu trống"
					value={reason}
					onChange={(e) => setReason(e.target.value)}
					maxLength={1000}
					placeholder="Ghi rõ căn cứ sau khi kiểm tra PDF gốc và nội dung hình liên quan."
					className="w-full rounded border p-2 text-sm"
				/>
			)}
			{emptyForm ? (
				<p className="text-sm">
					Biểu mẫu được giữ nguyên; hệ thống không thêm dữ liệu vào các ô trống.
				</p>
			) : position.kind === "table" ? (
				<div className="space-y-2">
					<p className="text-xs">
						Đối chiếu đầy đủ hàng và cột; hàng đầu tiên là tiêu đề cột. Giữ nguyên các ô trống trong
						bản gốc.
					</p>
					{position.table?.table_cells.some(
						(cell) =>
							cell.end_row_offset_idx - cell.start_row_offset_idx > 1 ||
							cell.end_col_offset_idx - cell.start_col_offset_idx > 1
					) && (
						<p className="text-sm">
							Bảng gốc có ô gộp. Cần ghi đầy đủ tiêu đề nhiều tầng và nội dung tương ứng cho từng
							hàng, cột trước khi xác nhận.
						</p>
					)}
					<div className="overflow-auto">
						<table className="w-full">
							<tbody>
								{rows.map((row, r) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: Fixed source grid coordinates; rows are appended without reordering.
									<tr key={`row-${r}`}>
										{row.map((cell, c) => {
											const source = sourceCellAt(position, r, c);
											if (
												source &&
												(r !== source.start_row_offset_idx || c !== source.start_col_offset_idx)
											)
												return null;
											return (
												<td
													// biome-ignore lint/suspicious/noArrayIndexKey: Fixed source column coordinates; columns are appended without reordering.
													key={`col-${c}`}
													className="border p-1"
													rowSpan={source ? source.end_row_offset_idx - r : undefined}
													colSpan={source ? source.end_col_offset_idx - c : undefined}
												>
													<textarea
														aria-label={`Hàng ${r + 1}, cột ${c + 1}`}
														value={cell}
														rows={2}
														className="w-full min-w-20 resize-y p-1 text-sm"
														onChange={(e) =>
															setRows(
																rows.map((line, i) =>
																	line.map((value, j) =>
																		i === r && j === c ? e.target.value : value
																	)
																)
															)
														}
													/>
												</td>
											);
										})}
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<button
						className={button}
						type="button"
						onClick={() => setRows([...rows, rows[0].map(() => "")])}
					>
						Thêm hàng
					</button>{" "}
					<button
						className={button}
						type="button"
						onClick={() => setRows(rows.map((row) => [...row, ""]))}
					>
						Thêm cột
					</button>
				</div>
			) : blocks.length > 1 ? (
				<div className="space-y-2">
					<p className="text-xs">Chọn ô nhập để xem vùng tương ứng trên PDF.</p>
					{blocks.map((block, i) => (
						<label className="block text-sm" key={block.ref}>
							Đoạn {i + 1}
							<textarea
								aria-label={`Nội dung đoạn ${i + 1}`}
								onFocus={() => onBlockFocus(block.ref)}
								value={block.text}
								maxLength={30000}
								rows={3}
								className="w-full rounded border p-2"
								onChange={(e) =>
									setBlocks(
										blocks.map((item) =>
											item.ref === block.ref ? { ...item, text: e.target.value } : item
										)
									)
								}
							/>
						</label>
					))}
				</div>
			) : (
				<textarea
					aria-label={position.kind === "image" ? "Mô tả hình ảnh" : "Nội dung đối chiếu"}
					value={text}
					onChange={(e) => setText(e.target.value)}
					rows={9}
					maxLength={30000}
					className="w-full rounded-lg border p-3 text-sm"
					placeholder={
						position.kind === "image"
							? "Mô tả đầy đủ nội dung và hướng dẫn thể hiện trong hình sau khi đối chiếu PDF gốc."
							: "Nhập nội dung đúng theo PDF gốc."
					}
				/>
			)}
			{position.needsAnchor && (
				<label className="block text-sm">
					Đặt nội dung sau đoạn
					<select
						aria-label="Vị trí đặt nội dung"
						value={anchor}
						onChange={(e) => setAnchor(e.target.value)}
						className="mt-1 w-full rounded border p-2"
					>
						<option value="">Chọn đoạn trong trang</option>
						{position.anchors.map((item) => (
							<option key={item.ref} value={item.ref}>
								{item.text}
							</option>
						))}
					</select>
				</label>
			)}
			<details>
				<summary className="cursor-pointer text-sm">Nội dung xung quanh trong trang</summary>
				{position.anchors.map((item, i) => (
					<p key={item.ref} className="my-2 text-sm">
						{i + 1}. {item.text}
					</p>
				))}
			</details>
			<label className="flex gap-2 text-sm">
				<input type="checkbox" checked={source} onChange={(e) => setSource(e.target.checked)} />
				Tôi đã đối chiếu nội dung với vùng đánh dấu trong PDF gốc.
			</label>
			<label className="flex gap-2 text-sm">
				<input type="checkbox" checked={context} onChange={(e) => setContext(e.target.checked)} />
				Tôi đã kiểm tra nội dung xung quanh, thứ tự hướng dẫn, số liệu và đơn vị liên quan.
			</label>
			{position.needsVisualCheck && (
				<label className="flex gap-2 text-sm">
					<input type="checkbox" checked={visual} onChange={(e) => setVisual(e.target.checked)} />
					Tôi đã kiểm tra hình, chú thích và các hướng dẫn thể hiện trong hình.
				</label>
			)}
			{position.canExclude && (
				<>
					<label className="flex gap-2 text-sm">
						<input
							type="checkbox"
							checked={exclude}
							onChange={(e) => setExclude(e.target.checked)}
						/>
						{position.canExcludeIllustrationOcr
							? "Loại phần chữ OCR trong hình minh họa. Tôi đã kiểm tra rằng vùng này không có hướng dẫn, cảnh báo, số liệu hoặc thông tin riêng cần giữ."
							: position.kind === "image"
								? "Đây chỉ là logo hoặc hình trang trí. Hình không chứa hướng dẫn, cảnh báo, số liệu hay kiến thức riêng."
								: "Nhãn này không bổ sung kiến thức. Nội dung hình liên quan đã được đối chiếu và mô tả đầy đủ."}
					</label>
					{exclude && (
						<textarea
							aria-label={
								position.kind === "image" ? "Lý do bỏ qua hình" : "Lý do không sử dụng nhãn"
							}
							value={reason}
							onChange={(e) => setReason(e.target.value)}
							maxLength={1000}
							placeholder={
								position.kind === "image"
									? "Ghi rõ vì sao hình chỉ có tính trang trí."
									: "Ghi rõ lý do không sử dụng nhãn này."
							}
							className="w-full rounded border p-2 text-sm"
						/>
					)}
				</>
			)}
			<button
				type="button"
				className={`${button} bg-[#164027] text-white`}
				onClick={save}
				disabled={
					!source ||
					!context ||
					(position.needsVisualCheck && !visual) ||
					(position.needsAnchor && !anchor) ||
					(exclude || emptyForm
						? reason.trim().length < 10
						: position.kind === "image"
							? text.trim().length < 10
							: position.kind !== "table" && !text.trim())
				}
			>
				{mutation.isPending ? "Đang lưu…" : "Lưu xác minh"}
			</button>
		</fieldset>
	);
}

export function SourceChunkingStatus({
	documentId,
	versionId,
	current,
	eligible,
	blockedReason,
}: {
	documentId: string;
	versionId: string;
	current: boolean;
	eligible: boolean;
	blockedReason?: string | null;
}) {
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [selected, setSelected] = useState<string>();
	const [focusedBlock, setFocusedBlock] = useState<string>();
	const client = useQueryClient();
	const key = ["survival-documents", documentId, versionId, "content-verification"];
	const query = useQuery({
		queryKey: key,
		queryFn: () => service.verification(documentId, versionId),
		enabled: current && eligible,
		refetchOnWindowFocus: !open,
		refetchOnReconnect: !open,
		refetchInterval: ({ state }) =>
			!state.data || state.data.preparing
				? 5000
				: state.data.automaticRecoveryPending
					? 60_000
					: false,
	});
	const data = query.data;
	const unresolved = data?.positions.filter((item) => !item.resolved) ?? [];
	const unresolvedPages = new Set(unresolved.map((item) => item.page)).size;
	const position = unresolved.find((item) => item.id === selected) ?? unresolved[0];
	if (!current) return null;
	if (!eligible)
		return blockedReason ? <p className="text-sm text-muted-foreground">{blockedReason}</p> : null;
	return (
		<section className="space-y-2 pb-3" aria-label="Đối chiếu nội dung">
			{data?.complete && <p className="text-sm text-[#164027]">Nội dung đã sẵn sàng</p>}
			{data?.notice && <p className="text-sm text-muted-foreground">{data.notice}</p>}
			{query.isError ? (
				<p className="text-sm">
					Không tải được nội dung cần kiểm tra.{" "}
					<button type="button" onClick={() => void query.refetch()}>
						Thử lại
					</button>
				</p>
			) : query.isPending || data?.preparing ? (
				<output className="text-sm">
					{data?.inUse
						? "Đang cập nhật nội dung. Tài liệu vẫn sử dụng được."
						: "Đang chuẩn bị nội dung, vui lòng chờ…"}
				</output>
			) : unresolved.length > 0 ? (
				<div className="space-y-1 text-sm">
					<p>
						{data?.inUse ? "Bản xử lý mới có" : "Có"} {unresolved.length} vị trí cần đối chiếu trên{" "}
						{unresolvedPages} trang trước khi sử dụng trong trợ lý AI.
					</p>
					{data?.inUse === false && (
						<p className="text-muted-foreground">
							Nội dung của phiên bản này chưa được sử dụng trong trợ lý AI.
						</p>
					)}
					{data?.inUse === true && (
						<p className="text-muted-foreground">
							Bản nội dung đang hoạt động vẫn được sử dụng trong trợ lý AI.
						</p>
					)}
				</div>
			) : !data?.notice &&
				!data?.complete &&
				(!data?.available || data.positions.every((item) => item.resolved)) ? (
				<p className="text-sm">
					{data?.inUse
						? "Chưa thể cập nhật nội dung. Tài liệu vẫn sử dụng được."
						: "Chưa thể chuẩn bị nội dung. Vui lòng kiểm tra lại sau."}
				</p>
			) : null}
			{!data?.complete && unresolved.length > 0 && (
				<button type="button" className={button} onClick={() => setOpen(true)}>
					Kiểm tra nội dung
				</button>
			)}
			<Modal
				isOpen={open && !!position && !data?.complete}
				onClose={() => setOpen(false)}
				isCloseDisabled={busy}
				title="Đối chiếu nội dung tài liệu"
				size="2xl"
			>
				{data && position && (
					<>
						<div className="mb-4 flex items-end gap-2">
							<label className="min-w-0 flex-1 text-sm">
								Vị trí cần đối chiếu
								<select
									aria-label="Vị trí cần đối chiếu"
									className="mt-1 w-full rounded-lg border p-2"
									disabled={busy}
									value={position.id}
									onChange={(event) => {
										setSelected(event.target.value);
										setFocusedBlock(undefined);
									}}
								>
									{unresolved.map((item, i) => (
										<option key={item.id} value={item.id}>
											Trang {item.page} · {item.label} {i + 1}
										</option>
									))}
								</select>
							</label>
							<button
								type="button"
								className={button}
								disabled={busy}
								onClick={() => void query.refetch()}
							>
								Tải lại danh sách
							</button>
						</div>
						<div className="grid gap-5 md:grid-cols-2">
							<SourceRegion
								documentId={documentId}
								versionId={versionId}
								position={position}
								activeBlock={position.blocks?.find((block) => block.ref === focusedBlock)}
							/>
							<VerificationForm
								key={`${data.extractionId}/${position.id}/${data.revision}`}
								position={position}
								state={data}
								documentId={documentId}
								versionId={versionId}
								onBusy={setBusy}
								onBlockFocus={setFocusedBlock}
								onSaved={(result) => {
									client.setQueryData(key, result);
									setSelected(result.positions.find((item) => !item.resolved)?.id);
									if (result.positions.every((item) => item.resolved)) setOpen(false);
									setFocusedBlock(undefined);
									void client.invalidateQueries({
										queryKey: queryKeys.survivalDocuments.chunkSets(documentId, versionId),
									});
									void client.invalidateQueries({
										queryKey: queryKeys.survivalDocuments.detail(documentId),
									});
								}}
							/>
						</div>
					</>
				)}
			</Modal>
		</section>
	);
}
