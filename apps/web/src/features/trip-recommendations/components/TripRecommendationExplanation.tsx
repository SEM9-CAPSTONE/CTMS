import { ChevronDown, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useId, useState } from "react";
import { HttpError } from "../../../core/api";
import { StatusBadge, type StatusBadgeTone } from "../../../shared/components/StatusBadge";
import { useTripRecommendationExplanation } from "../hooks/useTripRecommendations";
import type { TripHealthAssessment } from "../types";
import { HealthConsentRequired } from "./HealthConsentRequired";
import { TripExplanationSection } from "./TripExplanationSection";
import { healthComparisonSections } from "./TripHealthAssessmentPanel";

const HEALTH_STATUS_BADGE: Record<
	TripHealthAssessment["status"],
	{ tone: StatusBadgeTone; label: string }
> = {
	suitable: { tone: "success", label: "Phù hợp thể lực" },
	needs_review: { tone: "warning", label: "Cần xác nhận thêm" },
	insufficient_data: { tone: "neutral", label: "Chưa đủ dữ liệu đối chiếu" },
};

export interface TripRecommendationExplanationProps {
	tripId: string;
}

/**
 * "Vì sao gợi ý chuyến này cho bạn", shown on a Trip opened from the suggestions. Starts collapsed
 * so the Trip details stay scannable; expanding reveals each quoted profile/preference point and
 * the server-written conclusion. A Trip that is not in the latest suggestions (404) shows nothing.
 */
export function TripRecommendationExplanation({ tripId }: TripRecommendationExplanationProps) {
	const [isExpanded, setExpanded] = useState(false);
	const contentId = useId();
	const explanation = useTripRecommendationExplanation(tripId);
	const data = explanation.data;
	const sections = [
		...healthComparisonSections(data?.healthAssessment),
		...(data?.sections.filter((section) => !data.healthAssessment || section.kind !== "fitness") ??
			[]),
	];
	const summary = data?.summary?.trim();
	const healthBadge = data?.healthAssessment
		? HEALTH_STATUS_BADGE[data.healthAssessment.status]
		: null;

	if (explanation.isError && explanation.error instanceof HttpError) {
		if (explanation.error.status === 404) return null;
		if (explanation.error.status === 403) {
			const errorData = explanation.error.errorData;
			if (
				errorData &&
				typeof errorData === "object" &&
				"code" in errorData &&
				errorData.code === "HEALTH_CONSENT_REQUIRED"
			) {
				return <HealthConsentRequired onRetry={() => void explanation.refetch()} />;
			}
			return null;
		}
	}

	return (
		<section
			aria-labelledby="trip-recommendation-explanation-title"
			className="rounded-3xl border border-[#dfe8df] bg-white p-5 shadow-sm"
		>
			<button
				type="button"
				aria-expanded={isExpanded}
				aria-controls={contentId}
				onClick={() => setExpanded((prev) => !prev)}
				className="flex w-full cursor-pointer items-center justify-between gap-3 text-left transition-colors"
			>
				<div className="flex items-center gap-3 min-w-0">
					<div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#164027] text-white">
						<Sparkles className="size-5" />
					</div>
					<div className="flex flex-wrap items-center gap-2 min-w-0">
						<h2
							id="trip-recommendation-explanation-title"
							className="text-base font-extrabold text-[#10221b]"
						>
							Vì sao gợi ý chuyến này cho bạn
						</h2>
						{healthBadge && <StatusBadge tone={healthBadge.tone}>{healthBadge.label}</StatusBadge>}
					</div>
				</div>
				<span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-[#164027]">
					<span>{isExpanded ? "Thu gọn" : "Xem chi tiết"}</span>
					<ChevronDown
						aria-hidden="true"
						className={`size-4 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`}
					/>
				</span>
			</button>

			{explanation.isError && (
				<div
					role="alert"
					className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800"
				>
					<span className="font-bold">Không tải được lý do gợi ý.</span>
					<button
						type="button"
						onClick={() => void explanation.refetch()}
						className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-700 px-3 py-1.5 font-bold text-white hover:bg-rose-800"
					>
						<RefreshCw className="size-3.5" />
						Thử lại
					</button>
				</div>
			)}

			{isExpanded && (
				<div id={contentId}>
					{explanation.isFetching && (
						<div className="mt-4 flex items-center gap-2 text-xs font-bold text-[#164027]">
							<Loader2 className="size-4 animate-spin" />
							<span>Đang tải lý do gợi ý...</span>
						</div>
					)}

					{explanation.data && !explanation.isFetching && !explanation.isError && (
						<>
							{explanation.data.aiInsight && (
								<section
									aria-label="Phân tích từ trợ lý AI"
									className="mt-4 rounded-2xl border border-[#d6e5d9] bg-[#f6faf7] p-4 text-[#10221b]"
								>
									<p className="text-[11px] font-bold uppercase tracking-wider text-[#164027]">
										Phân tích cá nhân hóa từ AI
									</p>
									<p className="mt-2 text-sm leading-relaxed text-[#1d3126]">
										{explanation.data.aiInsight.insight}
									</p>
									{explanation.data.aiInsight.preparationTips.length > 0 && (
										<div className="mt-3 border-t border-[#e1ece4] pt-3">
											<p className="text-xs font-bold text-[#164027]">Gợi ý chuẩn bị</p>
											<ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-[#354c40]">
												{explanation.data.aiInsight.preparationTips.map((tip) => (
													<li key={tip} className="flex items-start gap-2">
														<span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#164027]" />
														<span>{tip}</span>
													</li>
												))}
											</ul>
										</div>
									)}
									{explanation.data.aiInsight.cautionNote && (
										<p className="mt-3 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs font-medium text-amber-900">
											{explanation.data.aiInsight.cautionNote}
										</p>
									)}
								</section>
							)}

							{sections.length > 0 && (
								<ul aria-label="Lý do gợi ý chi tiết" className="mt-4 grid gap-4 md:grid-cols-2">
									{sections.map((section, index) => (
										<TripExplanationSection
											key={`${section.kind}-${section.title}`}
											section={section}
											className={
												index === sections.length - 1 && sections.length % 2 === 1
													? "md:col-span-2"
													: ""
											}
										/>
									))}
								</ul>
							)}

							{summary && (
								<section
									aria-label="Kết luận"
									className="mt-4 rounded-2xl bg-[#164027] p-4 text-white"
								>
									<p className="text-[11px] font-bold uppercase tracking-wider text-[#cfe3d2]">
										Kết luận
									</p>
									<p className="mt-2 text-sm font-semibold leading-6">{summary}</p>
								</section>
							)}

							{!explanation.data.healthConsidered && (
								<p className="mt-3 text-[11px] text-[#7b8c82]">
									Bật chia sẻ hồ sơ sức khỏe để gợi ý xét thêm thể lực và bệnh nền của bạn. Thông
									tin sức khỏe chỉ được dùng trong hệ thống, không gửi cho dịch vụ AI.
								</p>
							)}
						</>
					)}
				</div>
			)}
		</section>
	);
}
