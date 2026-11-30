import { CloudLightning, CreditCard, Lock, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import type { RealtimeConnection } from "../../../core/realtime/realtimeConnection";
import { Pagination } from "../../../shared/components/Pagination";
import { StatusBadge } from "../../../shared/components/StatusBadge";
import { toast } from "../../../shared/components/Toast";
import { formatBookingMoney } from "../../booking-details/utils/booking-details-formatters";
import {
	useCreateWeatherPenaltyCheckout,
	useMyWeatherPenalties,
} from "../hooks/useWeatherPenalties";
import type { weatherPenaltiesService } from "../services/weather-penalties.service";
import type { WeatherPenalty } from "../types";
import {
	WEATHER_PENALTY_STATUS_LABELS,
	WEATHER_PENALTY_STATUS_TONES,
	canRequestWaiver,
	formatPenaltyDate,
	formatPenaltyDateTime,
	hasAmountOwed,
	isPaymentOverdue,
	penaltyDisplayStatus,
	weatherPenaltyErrorMessage,
} from "../utils/weather-penalty-labels";
import { WeatherPenaltyWaiverModal } from "./WeatherPenaltyWaiverModal";

export interface HostWeatherPenaltiesCardProps {
	service?: typeof weatherPenaltiesService;
	connection?: RealtimeConnection;
	now?: () => Date;
	/** Opens the PayOS payment page; replaced in tests. */
	redirect?: (url: string) => void;
}

/** Rows per page of the penalty table. */
export const PENALTIES_PER_PAGE = 5;

/** Query parameter PayOS sends the Host back with after paying or cancelling. */
const PAYOS_RETURN_PARAM = "penaltyPayment";

/** Deducted from settlements plus paid through PayOS, as a money string. */
function paidSoFar(penalty: WeatherPenalty): string {
	return (Number(penalty.deductedAmount) + Number(penalty.payment.collectedAmount)).toFixed(2);
}

/** Tells the Host what happened at PayOS, then drops the parameter so a reload stays quiet. */
function useAnnouncePayOSReturn() {
	useEffect(() => {
		const url = new URL(window.location.href);
		const outcome = url.searchParams.get(PAYOS_RETURN_PARAM);
		if (!outcome) return;
		if (outcome === "cancel") {
			toast.info("Bạn đã huỷ thanh toán tiền phạt. Khoản phạt vẫn chờ bạn nộp.");
		} else {
			toast.info("Khoản phạt được cập nhật ngay khi PayOS xác nhận bạn đã thanh toán.");
		}
		url.searchParams.delete(PAYOS_RETURN_PARAM);
		window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
	}, []);
}

/**
 * Policy §6 on the Host wallet: the weather penalties as a paged table, what is still owed (deducted from the next
 * settlements or paid through PayOS within 7 days), any hosting block, and the waiver request.
 * Hidden when the Host has none.
 */
export function HostWeatherPenaltiesCard({
	service,
	connection,
	now = () => new Date(),
	redirect = (url) => window.location.assign(url),
}: HostWeatherPenaltiesCardProps) {
	const query = useMyWeatherPenalties({ service, connection });
	const checkout = useCreateWeatherPenaltyCheckout(service);
	const [waiverFor, setWaiverFor] = useState<WeatherPenalty | null>(null);
	const [payingId, setPayingId] = useState<string | null>(null);
	const [page, setPage] = useState(1);
	useAnnouncePayOSReturn();

	async function payPenalty(penalty: WeatherPenalty) {
		setPayingId(penalty.id);
		try {
			const opened = await checkout.mutateAsync(penalty.id);
			redirect(opened.checkoutUrl);
		} catch (paymentError) {
			toast.error(weatherPenaltyErrorMessage(paymentError));
			setPayingId(null);
		}
	}
	if (query.isError) {
		return (
			<section className="rounded-3xl border border-[#dfe8df] bg-white p-6 text-xs shadow-sm">
				<p>
					Không tải được tiền phạt do trễ hạn xử lý thời tiết xấu:{" "}
					{weatherPenaltyErrorMessage(query.error)}
				</p>
				<button type="button" onClick={() => void query.refetch()} className="mt-2 underline">
					Thử lại
				</button>
			</section>
		);
	}
	const data = query.data;
	if (!data || data.items.length === 0) return null;
	const current = now();
	const totalPages = Math.max(1, Math.ceil(data.items.length / PENALTIES_PER_PAGE));
	const safePage = Math.min(page, totalPages);
	const pageItems = data.items.slice(
		(safePage - 1) * PENALTIES_PER_PAGE,
		safePage * PENALTIES_PER_PAGE
	);

	return (
		<section
			data-testid="host-weather-penalties-card"
			className="rounded-3xl border border-rose-200 bg-white p-6 shadow-sm"
		>
			<div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e7eee7] pb-4">
				<div className="flex min-w-0 flex-1 items-center gap-3">
					<div className="rounded-2xl bg-rose-50 p-3 text-rose-700">
						<CloudLightning className="size-5" />
					</div>
					<h2 className="text-base font-extrabold text-[#10221b]">
						Tiền phạt do trễ hạn xử lý thời tiết xấu
					</h2>
				</div>
				<div className="shrink-0 text-right">
					<p className="text-[11px] font-bold uppercase tracking-wider text-[#7d8d83]">
						Còn phải nộp
					</p>
					<p
						className="text-2xl font-black text-rose-700"
						data-testid="weather-penalty-outstanding"
					>
						{formatBookingMoney(data.outstandingTotal)}
					</p>
				</div>
			</div>

			{data.hostingBlockedUntil && (
				<output
					data-testid="weather-penalty-hosting-block"
					className="mt-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800"
				>
					<Lock className="size-4 shrink-0" />
					{data.suspended
						? `Bạn đang bị đình chỉ tạo Trip do vi phạm nhiều lần trong 90 ngày, đến ${formatPenaltyDate(data.hostingBlockedUntil)}.`
						: `Bạn đang bị khoá tạo Trip mới đến ${formatPenaltyDate(data.hostingBlockedUntil)}.`}{" "}
					Các Trip đã đăng vẫn diễn ra bình thường.
				</output>
			)}

			{Number(data.overdueTotal) > 0 && (
				<output
					data-testid="weather-penalty-overdue"
					className="mt-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800"
				>
					<Wallet className="size-4 shrink-0" />
					Bạn còn {formatBookingMoney(data.overdueTotal)} tiền phạt quá hạn nộp nên chưa tạo hoặc
					gửi duyệt Trip mới được. Sau khi bạn nộp phạt qua PayOS, hệ thống tự ghi nhận và bạn tạo
					Trip lại bình thường.
				</output>
			)}

			<div className="mt-4 overflow-x-auto">
				<table className="w-full min-w-[960px] text-left text-xs">
					<thead>
						<tr className="whitespace-nowrap border-b border-[#e7eee7] text-[11px] font-bold uppercase tracking-wider text-[#7d8d83]">
							<th scope="col" className="w-[24%] py-2 pr-3">
								Chuyến đi
							</th>
							<th scope="col" className="px-3 py-2 text-right">
								Doanh thu chuyến
							</th>
							<th scope="col" className="px-3 py-2">
								Mức phạt
							</th>
							<th scope="col" className="px-3 py-2 text-right">
								Tiền phạt
							</th>
							<th scope="col" className="px-3 py-2 text-right">
								Đã trừ / đã nộp
							</th>
							<th scope="col" className="px-3 py-2 text-right">
								Còn phải nộp
							</th>
							<th scope="col" className="px-3 py-2 text-center">
								Trạng thái
							</th>
							<th scope="col" className="py-2 pl-3 text-right">
								Thao tác
							</th>
						</tr>
					</thead>
					<tbody>
						{pageItems.map((penalty) => {
							const status = penaltyDisplayStatus(penalty);
							return (
								<tr
									key={penalty.id}
									data-testid="weather-penalty-item"
									className="border-b border-[#edf3ed] align-top last:border-b-0"
								>
									<td className="py-3 pr-3">
										<p className="font-extrabold text-[#10221b]">{penalty.tripTitle}</p>
										<p className="mt-0.5 text-[#667a6d]">Vi phạm lần {penalty.violationNumber}</p>
									</td>
									<td className="px-3 py-3 whitespace-nowrap text-right font-bold">
										{formatBookingMoney(penalty.bookingValue)}
									</td>
									<td className="whitespace-nowrap px-3 py-3 font-bold">
										{penalty.ratePercent}% (tối đa {formatBookingMoney(penalty.capAmount)})
									</td>
									<td className="px-3 py-3 whitespace-nowrap text-right font-bold">
										{formatBookingMoney(penalty.amount)}
									</td>
									<td className="px-3 py-3 whitespace-nowrap text-right font-bold">
										{formatBookingMoney(paidSoFar(penalty))}
									</td>
									<td className="px-3 py-3 whitespace-nowrap text-right font-bold text-rose-700">
										{formatBookingMoney(penalty.outstandingAmount)}
									</td>
									<td className="max-w-[220px] px-3 py-3 text-center">
										<StatusBadge tone={WEATHER_PENALTY_STATUS_TONES[status]}>
											{WEATHER_PENALTY_STATUS_LABELS[status]}
										</StatusBadge>
										{status === "waiver_pending" && penalty.waiver.reviewDueAt && (
											<p className="mt-1 text-amber-800">
												Admin xem xét trước {formatPenaltyDate(penalty.waiver.reviewDueAt)}.
											</p>
										)}
										{penalty.waiver.decision && penalty.waiver.reviewNote && (
											<p className="mt-1 text-[#52665b]">
												Ghi chú của Admin: {penalty.waiver.reviewNote}
											</p>
										)}
										{penalty.payment.collectedAt && (
											<p className="mt-1 text-[#52665b]">
												Đã nộp {formatBookingMoney(penalty.payment.collectedAmount)} qua PayOS lúc{" "}
												{formatPenaltyDateTime(penalty.payment.collectedAt)}.
											</p>
										)}
									</td>
									<td className="whitespace-nowrap py-3 pl-3 text-right">
										<div className="flex flex-col items-end gap-2">
											{hasAmountOwed(penalty) && (
												<>
													<button
														type="button"
														onClick={() => void payPenalty(penalty)}
														disabled={payingId !== null}
														className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-rose-700 px-3 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-60"
													>
														<CreditCard className="size-3.5" />
														{payingId === penalty.id
															? "Đang mở PayOS…"
															: `Nộp phạt ${formatBookingMoney(penalty.outstandingAmount)}`}
													</button>
													<p
														data-testid="weather-penalty-payment-due"
														className={
															isPaymentOverdue(penalty)
																? "font-semibold text-rose-700"
																: "text-[#52665b]"
														}
													>
														{isPaymentOverdue(penalty)
															? `Đã quá hạn nộp (${formatPenaltyDateTime(penalty.payment.dueAt)})`
															: `Hạn nộp: ${formatPenaltyDateTime(penalty.payment.dueAt)}`}
													</p>
												</>
											)}
											{canRequestWaiver(penalty, current) && (
												<>
													<button
														type="button"
														onClick={() => setWaiverFor(penalty)}
														className="whitespace-nowrap rounded-xl bg-[#164027] px-3 py-2 text-xs font-bold text-white hover:bg-[#0d2617]"
													>
														Xin miễn phạt
													</button>
													<p className="text-[#667a6d]">
														Hạn xin miễn: {formatPenaltyDateTime(penalty.waiverDeadline)}
													</p>
												</>
											)}
										</div>
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>

			<Pagination
				currentPage={safePage}
				totalPages={totalPages}
				totalItems={data.items.length}
				itemsPerPage={PENALTIES_PER_PAGE}
				onPageChange={setPage}
			/>

			{waiverFor && (
				<WeatherPenaltyWaiverModal
					key={waiverFor.id}
					penalty={waiverFor}
					onClose={() => setWaiverFor(null)}
					onSubmitted={() => toast.success("Đã gửi yêu cầu miễn phạt. Admin sẽ xem xét.")}
					service={service}
				/>
			)}
		</section>
	);
}
