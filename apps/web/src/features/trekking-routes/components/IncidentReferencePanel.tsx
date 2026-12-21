import { ExternalLink, Globe2 } from "lucide-react";
import { useRef, useState } from "react";

export interface IncidentReference {
	sourceUrl: string;
	sourceDomain: string;
	sourcePriority?: string;
	geographicStatus?: string;
	sourcePublishedDate?: string | null;
	mentionedChainageMeters?: number[];
	physicalSearchSignal?: boolean;
	accessSearchSignal?: boolean;
	commercialCandidate?: boolean;
	reopeningSearchSignal?: boolean;
	metadataAuthorized?: boolean;
	sourcePublisher?: string;
	sourceTitle?: string;
	sourceDescription?: string;
	sourceFaviconUrl?: string;
	sourceThumbnailUrl?: string;
	sourceFaviconAuthorized?: true;
	sourceThumbnailAuthorized?: true;
}

export function safeReferenceUrl(value?: string): string | undefined {
	if (!value) return;
	try {
		const url = new URL(value);
		if (url.protocol !== "https:" || url.username || url.password) return;
		return url.href;
	} catch {
		return undefined;
	}
}

/** Normalize only for deduplication. Do not alter the original article link. */
export function referenceKey(value: string): string | undefined {
	const safe = safeReferenceUrl(value);
	if (!safe) return;
	const url = new URL(safe);
	url.hash = "";
	return url.href;
}

function publishedRank(source: IncidentReference): number {
	const value = source.sourcePublishedDate ?? "";
	if (!/^\d{4}-\d{2}-\d{2}(?:T[0-9:.+Z-]+)?$/.test(value)) return Number.NEGATIVE_INFINITY;
	const day = value.slice(0, 10);
	const calendarDate = Date.parse(day);
	const timestamp = Date.parse(value);
	return Number.isFinite(timestamp) &&
		Number.isFinite(calendarDate) &&
		new Date(calendarDate).toISOString().slice(0, 10) === day
		? timestamp
		: Number.NEGATIVE_INFINITY;
}

function PublisherIcon({ src }: { src?: string }) {
	const [failed, setFailed] = useState(false);
	return src && !failed ? (
		<img
			className="size-4 shrink-0 rounded-sm object-contain"
			src={src}
			alt=""
			referrerPolicy="no-referrer"
			onError={() => setFailed(true)}
		/>
	) : (
		<Globe2 className="size-4 shrink-0 text-slate-500" aria-hidden="true" />
	);
}

// The URL is already public discovery metadata. This is a readable link label,
// not a publisher-supplied article headline or an extracted fact.
function linkLabel(value: string): string | undefined {
	try {
		const slug = decodeURIComponent(new URL(value).pathname.split("/").filter(Boolean).at(-1) ?? "")
			.replace(/\.(html?|aspx?|php|htm)$/i, "")
			.replace(/(?:[-_](?:post)?\d{4,})+$/i, "")
			.replace(/[-_]+/g, " ")
			.trim();
		return slug.length >= 12 && /\p{L}/u.test(slug) && slug.split(/\s+/).length >= 3
			? slug.charAt(0).toUpperCase() + slug.slice(1, 149)
			: undefined;
	} catch {
		return undefined;
	}
}

function SourceRow({ source }: { source: IncidentReference }) {
	const [thumbnailFailed, setThumbnailFailed] = useState(false);
	const granted = source.metadataAuthorized === true;
	const title = granted ? source.sourceTitle?.trim() : undefined;
	const description = granted ? source.sourceDescription?.trim() : undefined;
	const slug = !title ? linkLabel(source.sourceUrl) : undefined;
	const signal = [
		source.physicalSearchSignal && "Gián đoạn đường đi",
		source.accessSearchSignal && "Hạn chế tiếp cận",
		source.commercialCandidate && "Hạn chế tổ chức tour",
		source.reopeningSearchSignal && "Thông tin mở lại",
	]
		.filter(Boolean)
		.join(" · ");
	const milestones = source.mentionedChainageMeters
		?.filter((m) => Number.isSafeInteger(m) && m >= 0)
		.slice(0, 3)
		.map(
			(m) => `Km${Math.floor(m / 1000)}${m % 1000 ? `+${String(m % 1000).padStart(3, "0")}` : ""}`
		)
		.join(", ");
	const context = [signal, milestones].filter(Boolean).join(" · ");
	const publisher = (granted ? source.sourcePublisher?.trim() : undefined) || source.sourceDomain;
	const favicon =
		granted && source.sourceFaviconAuthorized
			? safeReferenceUrl(source.sourceFaviconUrl)
			: undefined;
	const thumbnail =
		granted && source.sourceThumbnailAuthorized
			? safeReferenceUrl(source.sourceThumbnailUrl)
			: undefined;
	return (
		<li className="flex h-24 min-w-0 items-center gap-3 border-b border-slate-100 px-3 py-2 last:border-b-0">
			<div className="min-w-0 flex-1">
				<div className="flex min-w-0 items-center gap-1.5 text-xs text-slate-600">
					<PublisherIcon key={favicon ?? "local"} src={favicon} />
					<span className="truncate">{publisher}</span>
					{Number.isFinite(publishedRank(source)) && (
						<time
							className="shrink-0 tabular-nums"
							dateTime={source.sourcePublishedDate ?? undefined}
						>
							{source.sourcePublishedDate?.slice(0, 10).split("-").reverse().join("/")}
						</time>
					)}
				</div>
				<a
					href={source.sourceUrl}
					target="_blank"
					rel="noopener noreferrer"
					className="mt-1 flex min-w-0 items-start gap-1 text-sm font-semibold text-emerald-900 hover:underline"
				>
					<span className="line-clamp-2">{title || slug || `Xem bài viết tại ${publisher}`}</span>
					<ExternalLink aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
				</a>
				<p className="mt-0.5 line-clamp-1 text-xs text-slate-600">
					{description ||
						(context
							? `Tìm kiếm: ${context}`
							: slug
								? "Tên liên kết · xem nội dung tại nguồn"
								: "Xem nội dung tại nguồn")}
				</p>
			</div>
			{thumbnail && !thumbnailFailed && (
				<img
					src={thumbnail}
					alt=""
					className="size-14 shrink-0 rounded-lg object-cover"
					loading="lazy"
					referrerPolicy="no-referrer"
					onError={() => setThumbnailFailed(true)}
				/>
			)}
		</li>
	);
}

export function IncidentReferencePanel({ sources }: { sources: IncidentReference[] }) {
	const [expanded, setExpanded] = useState(false);
	const content = useRef<HTMLUListElement>(null);
	const unique = new Map<string, IncidentReference>();
	for (const source of sources) {
		const key = referenceKey(source.sourceUrl);
		if (!key) continue;
		const prior = unique.get(key);
		if (!prior || (!prior.metadataAuthorized && source.metadataAuthorized)) {
			unique.set(key, {
				...source,
				sourceDomain: new URL(key).hostname,
				sourcePublishedDate: Number.isFinite(publishedRank(source))
					? source.sourcePublishedDate
					: prior?.sourcePublishedDate,
			});
		} else if (!Number.isFinite(publishedRank(prior)) && Number.isFinite(publishedRank(source))) {
			unique.set(key, { ...prior, sourcePublishedDate: source.sourcePublishedDate });
		}
	}
	const geographicRank = (source: IncidentReference) =>
		source.geographicStatus === "LOCATION_CANDIDATE_REVIEW"
			? 0
			: source.geographicStatus === "ADMIN_CONTEXT_SEPARATE"
				? 1
				: 2;
	const all = [...unique.entries()].sort(
		([, a], [, b]) =>
			(publishedRank(a) === publishedRank(b) ? 0 : publishedRank(a) < publishedRank(b) ? 1 : -1) ||
			Number(
				!!(
					b.physicalSearchSignal ||
					b.accessSearchSignal ||
					b.commercialCandidate ||
					b.reopeningSearchSignal
				)
			) -
				Number(
					!!(
						a.physicalSearchSignal ||
						a.accessSearchSignal ||
						a.commercialCandidate ||
						a.reopeningSearchSignal
					)
				) ||
			Number(b.sourcePriority === "GOVERNMENT_DOMAIN_REVIEW") -
				Number(a.sourcePriority === "GOVERNMENT_DOMAIN_REVIEW") ||
			geographicRank(a) - geographicRank(b) ||
			Number(!!b.mentionedChainageMeters?.length) - Number(!!a.mentionedChainageMeters?.length)
	);
	const visible = expanded ? all : all.slice(0, 3);
	return (
		<section
			className="my-3 overflow-hidden rounded-xl border border-slate-200 bg-white"
			aria-label="Nguồn tham khảo"
		>
			<header className="flex h-11 items-center justify-between border-b border-slate-200 px-3">
				<strong>Nguồn tham khảo</strong>
				<span className="text-xs tabular-nums text-slate-600">{all.length}</span>
			</header>
			<ul ref={content} className="h-72 overflow-y-auto overscroll-contain">
				{visible.map(([key, source]) => (
					<SourceRow key={key} source={source} />
				))}
				{!visible.length && (
					<li className="px-3 py-3 text-sm text-slate-600">Chưa có nguồn tham khảo.</li>
				)}
			</ul>
			<footer className="flex h-11 items-center justify-center border-t border-slate-200 px-3">
				{all.length > 3 && (
					<button
						type="button"
						aria-expanded={expanded}
						className="rounded-md px-3 py-1.5 text-sm font-semibold text-emerald-900 hover:bg-emerald-50"
						onClick={() => {
							if (expanded && content.current) content.current.scrollTop = 0;
							setExpanded(!expanded);
						}}
					>
						{expanded ? "Ẩn bớt" : "Hiện tất cả"}
					</button>
				)}
			</footer>
		</section>
	);
}
