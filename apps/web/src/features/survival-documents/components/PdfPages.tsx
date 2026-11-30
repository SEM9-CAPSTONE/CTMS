import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { PdfCanvas } from "./PdfCanvas";

export function PdfPages({
	document,
	page,
	destination,
	zoom,
	fitWidth,
	showThumbnails,
	onPageChange,
	onVisiblePageChange,
}: {
	document: PDFDocumentProxy;
	page: number;
	destination: { page: number };
	zoom: number;
	fitWidth: boolean;
	showThumbnails: boolean;
	onPageChange: (page: number) => void;
	onVisiblePageChange: (page: number) => void;
}) {
	const readingArea = useRef<HTMLElement>(null);
	const thumbnails = useRef<HTMLDivElement>(null);
	const selectedThumbnail = useRef<HTMLButtonElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const pages = Array.from({ length: document.numPages }, (_, index) => index + 1);

	useEffect(() => {
		const element = readingArea.current;
		if (!element) return;
		const measure = () =>
			setSize({
				width: Math.max(0, element.clientWidth - 24),
				height: Math.max(0, element.clientHeight - 24),
			});
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		const element = readingArea.current;
		const target = element?.children[destination.page - 1];
		if (element && target instanceof HTMLElement) {
			element.scrollTop = target.offsetTop;
			element.scrollLeft = 0;
		}
	}, [destination]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reveal the newly selected thumbnail after it renders.
	useEffect(() => {
		const sidebar = thumbnails.current;
		const selected = selectedThumbnail.current;
		if (!showThumbnails || !sidebar || !selected) return;
		const bounds = sidebar.getBoundingClientRect();
		const item = selected.getBoundingClientRect();
		if (item.top < bounds.top) sidebar.scrollTop += item.top - bounds.top;
		else if (item.bottom > bounds.bottom) sidebar.scrollTop += item.bottom - bounds.bottom;
	}, [page, showThumbnails]);

	return (
		<div className="flex h-full min-w-0">
			{showThumbnails && (
				<nav
					aria-label="Trang thu nhỏ"
					className="w-[5.25rem] shrink-0 border-r border-[#dfe8df] bg-[#f4f7f2]"
				>
					<div ref={thumbnails} className="h-full space-y-2 overflow-y-auto p-2">
						{pages.map((number) => {
							return (
								<div key={number} className="relative pt-1 text-center text-xs">
									<div
										aria-hidden="true"
										className="flex h-[4.5rem] items-center justify-center overflow-hidden"
									>
										<PdfCanvas
											document={document}
											page={number}
											zoom={1}
											width={48}
											fitHeight={70}
											scrollRoot={thumbnails}
										/>
									</div>
									<span aria-hidden="true" className="block py-1">
										{number}
									</span>
									<button
										ref={number === page ? selectedThumbnail : undefined}
										type="button"
										aria-label={`Đến trang ${number}`}
										aria-current={number === page ? "page" : undefined}
										onClick={() => onPageChange(number)}
										className="absolute inset-0 rounded border border-transparent hover:bg-emerald-700/10 focus-visible:outline focus-visible:outline-emerald-600 aria-[current=page]:border-emerald-600"
									/>
								</div>
							);
						})}
					</div>
				</nav>
			)}
			<section
				ref={readingArea}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: allow keyboard scrolling of the PDF page.
				tabIndex={0}
				aria-label="Trang PDF đang xem"
				className="relative min-w-0 flex-1 overflow-auto overscroll-contain p-3 text-[#191b1a] [scrollbar-gutter:stable]"
				onScroll={(event) => {
					const element = event.currentTarget;
					const readingLine = element.scrollTop + Math.min(24, element.clientHeight / 2);
					let index = element.children.length - 1;
					while (index > 0 && (element.children[index] as HTMLElement).offsetTop > readingLine)
						index--;
					if (index >= 0) onVisiblePageChange(index + 1);
				}}
			>
				{!!size.width &&
					!!size.height &&
					pages.map((number) => (
						<div key={number} className="mb-3 last:mb-0">
							<PdfCanvas
								document={document}
								page={number}
								zoom={zoom}
								width={size.width}
								fitHeight={fitWidth ? undefined : size.height}
								scrollRoot={readingArea}
							/>
						</div>
					))}
			</section>
		</div>
	);
}
