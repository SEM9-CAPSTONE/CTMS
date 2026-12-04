interface CancellationRule {
	minHoursBeforeTrip: number;
	refundPercent: number;
}

function isCancellationRule(value: unknown): value is CancellationRule {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const rule = value as Record<string, unknown>;
	return (
		typeof rule.minHoursBeforeTrip === "number" &&
		Number.isFinite(rule.minHoursBeforeTrip) &&
		rule.minHoursBeforeTrip >= 0 &&
		typeof rule.refundPercent === "number" &&
		Number.isFinite(rule.refundPercent) &&
		rule.refundPercent >= 0 &&
		rule.refundPercent <= 100
	);
}

const hours = (value: number) => `${value.toLocaleString("vi-VN")} giờ`;

/**
 * Describes the refund tiers a Camper gets when cancelling their own Booking.
 * Display only: the Booking's policy snapshot stays authoritative on the server.
 */
export function formatCamperCancellationTiers(policy: unknown): string[] | null {
	if (typeof policy !== "object" || policy === null || Array.isArray(policy)) return null;
	const record = policy as Record<string, unknown>;

	if (
		record.version === 1 &&
		Array.isArray(record.rules) &&
		record.rules.length > 0 &&
		record.rules.every(isCancellationRule)
	) {
		const rules = [...record.rules].sort((a, b) => b.minHoursBeforeTrip - a.minHoursBeforeTrip);
		return rules.map((rule, index) => {
			const upper = index > 0 ? rules[index - 1].minHoursBeforeTrip : null;
			const timing =
				upper === null
					? rule.minHoursBeforeTrip === 0
						? "Trước giờ khởi hành"
						: `Trước giờ khởi hành ít nhất ${hours(rule.minHoursBeforeTrip)}`
					: rule.minHoursBeforeTrip === 0
						? `Dưới ${hours(upper)}`
						: `Từ ${rule.minHoursBeforeTrip.toLocaleString("vi-VN")} đến dưới ${hours(upper)}`;
			const refund =
				rule.refundPercent === 0
					? "không hoàn tiền"
					: `hoàn ${rule.refundPercent.toLocaleString("vi-VN")}%`;
			return `${timing}: ${refund}`;
		});
	}

	if (typeof record.policy === "string" && record.policy.trim()) return [record.policy.trim()];
	return null;
}
