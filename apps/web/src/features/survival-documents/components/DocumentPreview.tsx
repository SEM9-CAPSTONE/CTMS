import {
	ChevronLeft,
	ChevronRight,
	Download,
	FileText,
	Maximize,
	Minimize,
	Minus,
	PanelLeft,
	Plus,
	RotateCcw,
	Scan,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "../../../shared/components/Toast";
import { usePdfDocument } from "../hooks/usePdfDocument";
import { PdfPages } from "./PdfPages";

interface DocumentPreviewProps {
	blob?: Blob;
	filename: string;
	downloadUrl?: string | null;
	pending?: boolean;
	error?: string;
	onRetry?: () => void;
}

const iconButton =
	"inline-flex shrink-0 items-center justify-center rounded-md p-2 hover:bg-[#eef2ee] focus-visible:outline focus-visible:outline-emerald-600 disabled:opacity-40";
const zoomLevels = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

export function DocumentPreview({
	blob,
	filename,
	downloadUrl,
	pending,
	error,
	onRetry,
}: DocumentPreviewProps) {
	const viewer = useRef<HTMLElement>(null);
	const [fullscreen, setFullscreen] = useState(false);
	const [showThumbnails, setShowThumbnails] = useState(true);
	const [fitWidth, setFitWidth] = useState(false);
	const [zoomIndex, setZoomIndex] = useState(2);
	const result = usePdfDocument(blob);
	const pdf = result?.document;
	const [selection, setSelection] = useState({ pdf, page: 1 });
	const [destination, setDestination] = useState({ page: 1 });
	const page = selection.pdf === pdf ? selection.page : 1;
	const pageCount = pdf?.numPages ?? 0;
	const zoom = zoomLevels[zoomIndex];
	const failed = error || (result?.failed ? "Không thể đọc tệp PDF này." : undefined);

	useEffect(() => {
		const syncFullscreen = () => setFullscreen(document.fullscreenElement === viewer.current);
		document.addEventListener("fullscreenchange", syncFullscreen);
		return () => document.removeEventListener("fullscreenchange", syncFullscreen);
	}, []);

	async function toggleFullscreen() {
		try {
			if (document.fullscreenElement === viewer.current) await document.exitFullscreen();
			else await viewer.current?.requestFullscreen();
		} catch {
			toast.info("Trình duyệt không thể mở chế độ toàn màn hình.");
		}
	}

	function goToPage(next: number) {
		if (next >= 1 && next <= pageCount) {
			setSelection({ pdf, page: next });
			setDestination({ page: next });
		}
	}

	return (
		<section
			ref={viewer}
			aria-label="Xem trước tài liệu"
			className="flex h-[clamp(24rem,62vh,46rem)] w-full min-w-0 max-w-full flex-col overflow-hidden rounded-xl border border-[#dfe8df] bg-white text-[#183629] [contain:inline-size] [&:fullscreen]:h-full [&:fullscreen]:w-full [&:fullscreen]:rounded-none [&:fullscreen]:border-0"
			onKeyDown={(event) => {
				if (!(event.target instanceof HTMLButtonElement)) return;
				if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
					event.preventDefault();
					goToPage(page + (event.key === "ArrowLeft" ? -1 : 1));
				}
			}}
			onKeyDownCapture={(event) => {
				if (event.key === "Escape" && document.fullscreenElement === viewer.current) {
					event.preventDefault();
					event.stopPropagation();
					void toggleFullscreen();
				}
			}}
		>
			<header className="flex shrink-0 items-center justify-between gap-2 border-b border-[#dfe8df] px-3 py-3">
				<div className="flex min-w-0 items-center gap-2">
					<FileText size={18} className="shrink-0" aria-hidden="true" />
					<div className="min-w-0">
						<h3 className="text-sm font-semibold">Xem trước tài liệu</h3>
						<p className="truncate text-xs text-[#526c5e]" title={filename}>
							{filename}
							{pdf && ` · ${pageCount} trang`}
						</p>
					</div>
				</div>
				<div className="flex items-center">
					{downloadUrl && (
						<a
							href={downloadUrl}
							download={filename}
							className={iconButton}
							aria-label="Tải PDF về máy"
						>
							<Download size={16} />
						</a>
					)}
					<button
						type="button"
						className={iconButton}
						disabled={!pdf}
						aria-label={fullscreen ? "Thu nhỏ trình xem" : "Toàn màn hình PDF"}
						onClick={() => void toggleFullscreen()}
					>
						{fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
					</button>
					{fullscreen && (
						<button
							type="button"
							className={iconButton}
							aria-label="Đóng toàn màn hình"
							onClick={() => void toggleFullscreen()}
						>
							<X size={16} />
						</button>
					)}
				</div>
			</header>
			{pdf && (
				<nav
					aria-label="Điều khiển PDF"
					className="flex shrink-0 flex-wrap items-center justify-center gap-1 border-b border-[#dfe8df] px-2 py-2 text-xs"
				>
					<button
						type="button"
						className={iconButton}
						aria-label="Trang thu nhỏ"
						aria-pressed={showThumbnails}
						onClick={() => setShowThumbnails(!showThumbnails)}
					>
						<PanelLeft size={16} />
					</button>
					<button
						type="button"
						className={iconButton}
						aria-label="Trang trước"
						disabled={page <= 1}
						onClick={() => goToPage(page - 1)}
					>
						<ChevronLeft size={16} />
					</button>
					<span className="rounded border border-[#dfe8df] bg-[#f4f7f2] px-2 py-1 tabular-nums">
						{page} / {pageCount}
					</span>
					<button
						type="button"
						className={iconButton}
						aria-label="Trang sau"
						disabled={page >= pageCount}
						onClick={() => goToPage(page + 1)}
					>
						<ChevronRight size={16} />
					</button>
					<button
						type="button"
						className={iconButton}
						aria-label="Thu nhỏ PDF"
						disabled={zoomIndex === 0}
						onClick={() => setZoomIndex(zoomIndex - 1)}
					>
						<Minus size={16} />
					</button>
					<span className="min-w-9 text-center tabular-nums">{zoom * 100}%</span>
					<button
						type="button"
						className={iconButton}
						aria-label="Phóng to PDF"
						disabled={zoomIndex === zoomLevels.length - 1}
						onClick={() => setZoomIndex(zoomIndex + 1)}
					>
						<Plus size={16} />
					</button>
					<button
						type="button"
						className={iconButton}
						aria-label="Vừa chiều rộng"
						aria-pressed={fitWidth}
						onClick={() => {
							setFitWidth(!fitWidth);
							setZoomIndex(2);
						}}
					>
						<Scan size={16} />
					</button>
					<button
						type="button"
						className={iconButton}
						aria-label="Đặt lại tỷ lệ xem"
						onClick={() => {
							setFitWidth(false);
							setZoomIndex(2);
						}}
					>
						<RotateCcw size={16} />
					</button>
				</nav>
			)}
			<div className="min-h-0 min-w-0 flex-1 overflow-hidden bg-[#eef2ee]">
				{pdf ? (
					<PdfPages
						document={pdf}
						page={page}
						destination={destination}
						zoom={zoom}
						fitWidth={fitWidth}
						showThumbnails={showThumbnails}
						onPageChange={goToPage}
						onVisiblePageChange={(next) =>
							setSelection((current) =>
								current.pdf === pdf && current.page === next ? current : { pdf, page: next }
							)
						}
					/>
				) : (
					<div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-[#425a4e]">
						<FileText aria-hidden="true" size={28} />
						{(pending || (!!blob && !result)) && <output>Đang tải PDF.</output>}
						{failed && <p role="alert">{failed}</p>}
						{failed && error && onRetry && (
							<button type="button" className="font-semibold underline" onClick={onRetry}>
								Thử tải lại
							</button>
						)}
					</div>
				)}
			</div>
			{pdf && (
				<footer className="flex shrink-0 justify-between gap-2 border-t border-[#dfe8df] px-3 py-2 text-xs text-[#526c5e]">
					<output>
						Trang {page} trên {pageCount}
					</output>
					<span>{fitWidth ? "Vừa chiều rộng" : "Vừa trang"}</span>
				</footer>
			)}
		</section>
	);
}
