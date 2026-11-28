import { StatusBadge, type StatusBadgeTone } from "../../../shared/components/StatusBadge";
import type { TripRecommendationExplanationSection } from "../types";

const TONE_DOT: Record<TripRecommendationExplanationSection["tone"], string> = {
	match: "bg-[#164027]",
	caution: "bg-amber-500",
	info: "bg-[#90a397]",
};

const TONE_BADGE: Record<
	TripRecommendationExplanationSection["tone"],
	{ label: string; tone: StatusBadgeTone }
> = {
	match: { label: "Phù hợp", tone: "success" },
	caution: { label: "Cần lưu ý", tone: "warning" },
	info: { label: "Thông tin", tone: "neutral" },
};

export function TripExplanationSection({
	section,
	className = "",
}: { section: TripRecommendationExplanationSection; className?: string }) {
	const badge = TONE_BADGE[section.tone];
	const isCaution = section.tone === "caution";
	const fullDetailTitle = section.quote
		? `“${section.quote.text}” · ${section.detail}`
		: section.detail;

	return (
		<li
			className={`min-w-0 border-b border-[#eaf0eb] py-2 ${
				isCaution ? "rounded-lg border-amber-200/70 bg-amber-50/60 px-2.5" : ""
			} ${className}`}
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-2">
					<span
						aria-hidden="true"
						className={`size-1.5 shrink-0 rounded-full ${TONE_DOT[section.tone]}`}
					/>
					<h3 className="truncate text-xs font-bold text-[#10221b]">{section.title}</h3>
				</div>
				<StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
			</div>

			<p
				title={fullDetailTitle}
				className="mt-0.5 line-clamp-2 pl-3.5 text-xs leading-5 text-[#495f53]"
			>
				{section.quote && (
					<>
						<span className="font-semibold text-[#1d3126]">“{section.quote.text}”</span>
						<span aria-hidden="true" className="mx-1.5 text-[#b4c4b8]">
							·
						</span>
					</>
				)}
				<span>{section.detail}</span>
			</p>
		</li>
	);
}
