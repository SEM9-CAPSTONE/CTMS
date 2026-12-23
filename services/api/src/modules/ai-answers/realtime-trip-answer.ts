import { activeTripAnswer, asksAboutActiveTrip } from "./active-trip-context";
import type { RealtimeTripContext } from "./realtime-trip-context.types";

function normalize(question: string): string {
	return question.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/giu, "d").toLowerCase();
}

const weatherPattern =
	/\b(?:thoi tiet|du bao|mua|suc gio|toc do gio|gio manh|gio lon|gio giat|co gio|mua gio|nhiet do|tam nhin|dong set|rui ro thoi tiet|weather|forecast|rain(?:fall)?|wind|temperature|visibility|thunderstorm|risk level)\b/u;

const accentedWindPattern = /\bgió\b/iu;

function isWeatherQuery(question: string, normalizedText: string): boolean {
	return weatherPattern.test(normalizedText) || accentedWindPattern.test(question);
}

const locationPattern =
	/\b(?:vi tri(?: hien tai| cua toi| cua minh)?|toa do|dang o dau|toi o dau|minh o dau|gps|lech tuyen|di dung duong|on route|off route|my location|current location|where am i|coordinates?)\b/u;

const checkpointProgressPattern =
	/\b(?:diem tiep theo|checkpoint tiep theo|tram tiep theo|tien do(?: chuyen| checkpoint)?|da (?:qua|den|check[- ]?in)(?: (?:nhung|cac|may|bao nhieu))?\s*(?:diem|checkpoint|tram)|con bao nhieu (?:diem|checkpoint)|(?:danh sach|cac|nhung|liet ke)\s+checkpoint|huong dan(?: tai)? (?:diem|checkpoint) tiep theo|cach (?:diem|checkpoint) tiep theo|next (?:stop|checkpoint)|checkpoint progress|completed checkpoints?|list(?: of)? checkpoints?|how far|reached)\b/u;

const checkInPattern =
	/\b(?:check[- ]?in|diem danh|tap trung(?: luc| may gio| o dau)?|gio tap trung|gio xuat phat|chuan bi (?:check[- ]?in|khoi hanh)|meeting (?:time|point)|departure check[- ]?in)\b/u;

const alertsPattern =
	/\b(?:canh bao|thong bao khan|su co|vung nguy hiem|nguy hiem tren tuyen|tinh trang sos|alerts?|warnings?|broadcasts?|incidents?|danger zones?|active sos)\b/u;

const routeHazardStatusPattern =
	/\b(?:sat lo|truot lo|lu quet|ngap lut|do cay|dut duong|landslides?|flash floods?|trail hazards?)\b/u;

const routeScopeReference =
	/\b(?:chuyen(?: di)?(?: nay| hien tai| cua toi| cua minh)?|tuyen(?: duong)?(?: nay| hien tai)?|cung duong(?: nay)?|duong di(?: nay)?|hien tai|hom nay|luc nay|this (?:trip|route|trail)|current (?:trip|route|trail)|on the trail|today)\b/u;

/** Questions asking for survival/first-aid/medical instructions or general hazard education must go through RAG, not trip facts. */
const survivalGuidancePattern =
	/\b(?:so cuu|cap cuu|ran can|chay mau|bong gan|ha than nhiet|say nang|loc nuoc|uong thuoc|lieu thuoc|dau hieu|phong tranh|cach (?:xu ly|ung pho|tranh|lam)|lam sao (?:tranh|xu ly|ung pho|phong tranh|so cuu)|first aid|cpr|snakebite|bleeding|hypothermia|heatstroke|purify water|medicine|dosage|treat(?:ment)?|signs of|how to (?:prepare|survive|handle|avoid))\b/u;

/** True when the question asks for live trip status (weather, GPS, checkpoints, check-in, alerts, or itinerary). */
export function asksAboutRealtimeTrip(question: string): boolean {
	const text = normalize(question);
	if (survivalGuidancePattern.test(text)) return false;
	return (
		asksAboutActiveTrip(question) ||
		isWeatherQuery(question, text) ||
		locationPattern.test(text) ||
		checkpointProgressPattern.test(text) ||
		checkInPattern.test(text) ||
		alertsPattern.test(text) ||
		(routeHazardStatusPattern.test(text) && routeScopeReference.test(text))
	);
}

function straightLineDistanceMeters(
	lat1: number,
	lon1: number,
	lat2: number,
	lon2: number
): number {
	const toRad = (deg: number) => (deg * Math.PI) / 180;
	const earthRadiusM = 6_371_000;
	const dLat = toRad(lat2 - lat1);
	const dLon = toRad(lon2 - lon1);
	const a =
		Math.sin(dLat / 2) ** 2 +
		Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
	return 2 * earthRadiusM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatApproxDistance(meters: number, en: boolean): string {
	if (meters < 1000) {
		return en
			? `~${Math.round(meters)} m (straight-line estimate)`
			: `~${Math.round(meters)} m (ước tính đường chim bay)`;
	}
	return en
		? `~${(meters / 1000).toFixed(1)} km (straight-line estimate)`
		: `~${(meters / 1000).toFixed(1)} km (ước tính đường chim bay)`;
}

function formatVietnamTime(value: string | null, en: boolean): string {
	if (!value) return en ? "unknown time" : "chưa rõ thời điểm";
	return new Intl.DateTimeFormat(en ? "en-GB" : "vi-VN", {
		timeZone: "Asia/Ho_Chi_Minh",
		dateStyle: "short",
		timeStyle: "short",
	}).format(new Date(value));
}

function formatAge(ageMinutes: number | null, en: boolean): string {
	if (ageMinutes === null) return "";
	if (ageMinutes < 60) {
		return en ? `${ageMinutes} min ago` : `${ageMinutes} phút trước`;
	}
	const hours = Math.floor(ageMinutes / 60);
	const rem = ageMinutes % 60;
	if (en) return rem ? `${hours}h ${rem}m ago` : `${hours}h ago`;
	return rem ? `${hours} giờ ${rem} phút trước` : `${hours} giờ trước`;
}

function riskLabel(level: string | null, en: boolean): string {
	switch (level?.toLowerCase()) {
		case "green":
			return en ? "Green (low risk)" : "Xanh (rủi ro thấp)";
		case "yellow":
			return en ? "Yellow (moderate risk)" : "Vàng (rủi ro trung bình)";
		case "red":
			return en ? "Red (high risk)" : "Đỏ (rủi ro cao)";
		default:
			return level || (en ? "not assessed" : "chưa đánh giá");
	}
}

/**
 * Deterministic, fact-bound answers for realtime operational trip questions.
 * Always states timestamps (UTC+7) and explicitly discloses missing/stale/unavailable data.
 */
export function realtimeTripAnswer(
	context: RealtimeTripContext,
	locale: string,
	question = ""
): string | undefined {
	const en = locale.startsWith("en");
	if (context.status === "NONE") {
		return en
			? "I couldn't find an ongoing trip you currently participate in. I cannot report live trip weather, location, checkpoints, or alerts without an active trip."
			: "Mình chưa tìm thấy chuyến đang diễn ra mà bạn đang tham gia nên không thể cung cấp dữ liệu thời tiết, vị trí, tiến độ hay cảnh báo realtime.";
	}
	if (context.status === "AMBIGUOUS") {
		if (context.candidateTrips?.length) {
			const list = context.candidateTrips
				.map((item) =>
					en ? `• ${item.title} (${item.routeName})` : `• ${item.title} (tuyến ${item.routeName})`
				)
				.join("\n");
			return en
				? `You are currently participating in ${context.candidateTrips.length} ongoing trips:\n${list}\n\nWhich trip would you like to ask about? Mention the trip name to check its live details.`
				: `Bạn đang tham gia ${context.candidateTrips.length} chuyến cùng diễn ra:\n${list}\n\nBạn muốn hỏi thông tin của chuyến nào? Hãy nhắn tên chuyến để mình kiểm tra chi tiết.`;
		}
		return en
			? "You participate in several ongoing trips. Which trip are you asking about?"
			: "Bạn đang tham gia nhiều chuyến cùng diễn ra. Bạn muốn hỏi thông tin của chuyến nào?";
	}

	const text = normalize(question);
	if (survivalGuidancePattern.test(text)) return undefined;

	const { trip, weather, location, checkpoints, alerts } = context;
	const isUpcomingCheckIn = trip.tripPhase === "upcoming_checkin";
	const intro = isUpcomingCheckIn
		? en
			? `Upcoming trip (within 24h check-in window) “${trip.title}”:`
			: `Chuyến sắp khởi hành (trong khung check-in 24 giờ) “${trip.title}”:`
		: en
			? `Ongoing trip “${trip.title}”:`
			: `Chuyến đang diễn ra “${trip.title}”:`;

	// 1. Alerts / Broadcasts / Incidents / Danger zones / SOS / Route hazard status
	if (
		alertsPattern.test(text) ||
		(routeHazardStatusPattern.test(text) && routeScopeReference.test(text))
	) {
		if (alerts.freshness === "UNAVAILABLE") {
			return en
				? `${intro} Live safety alerts are temporarily unavailable due to a data-source error. I will not guess current alerts; check the Alerts screen or retry shortly.`
				: `${intro} Tạm thời không truy cập được nguồn dữ liệu cảnh báo. Mình không suy đoán tình trạng cảnh báo hiện tại; vui lòng kiểm tra mục Cảnh báo hoặc thử lại sau.`;
		}
		const checked = formatVietnamTime(alerts.checkedAt, en);
		if (alerts.activeCount === 0) {
			return en
				? `${intro} As of ${checked} (Vietnam time), there are no active emergency broadcasts, open incidents, active SOS alerts in your scope, or verified danger zones recorded for this trip.`
				: `${intro} Tính đến ${checked} (giờ Việt Nam), không có thông báo khẩn cấp, sự cố đang mở, cảnh báo SOS trong phạm vi của bạn hay vùng nguy hiểm nào được ghi nhận cho chuyến này.`;
		}
		const lines: string[] = [
			en
				? `${intro} Active alerts as of ${checked} (Vietnam time):`
				: `${intro} Cảnh báo đang hiệu lực tính đến ${checked} (giờ Việt Nam):`,
		];
		for (const item of alerts.broadcasts.slice(0, 3)) {
			lines.push(
				en
					? `• Broadcast (${item.alertType}, ${formatVietnamTime(item.createdAt, true)}): ${item.content}`
					: `• Thông báo khẩn (${item.alertType}, ${formatVietnamTime(item.createdAt, false)}): ${item.content}`
			);
		}
		for (const item of alerts.openIncidents.slice(0, 3)) {
			lines.push(
				en
					? `• Open incident (${item.category}/${item.severity}, ${formatVietnamTime(item.occurredAt, true)}): ${item.description}`
					: `• Sự cố đang mở (${item.category}/${item.severity}, ${formatVietnamTime(item.occurredAt, false)}): ${item.description}`
			);
		}
		for (const item of alerts.activeSos.slice(0, 3)) {
			const scopeText =
				item.scope === "self"
					? en
						? "your SOS"
						: "SOS của bạn"
					: en
						? "trip SOS"
						: "SOS trong chuyến";
			lines.push(
				en
					? `• Active ${scopeText} (${item.emergencyType}, status: ${item.status}, ${formatVietnamTime(item.eventTime, true)})`
					: `• ${scopeText} (${item.emergencyType}, trạng thái: ${item.status}, ${formatVietnamTime(item.eventTime, false)})`
			);
		}
		for (const item of alerts.dangerZones.slice(0, 3)) {
			lines.push(
				en
					? `• Verified danger zone (${item.hazardType}/${item.severity}): ${item.description}`
					: `• Vùng nguy hiểm đã xác minh (${item.hazardType}/${item.severity}): ${item.description}`
			);
		}
		return lines.join("\n");
	}

	// 2. Current GPS position & off-route status
	if (locationPattern.test(text)) {
		if (location.freshness === "UNAVAILABLE") {
			return en
				? `${intro} Your GPS location data is temporarily unavailable due to a data-source error. I will not guess your position.`
				: `${intro} Tạm thời không truy cập được dữ liệu vị trí GPS của bạn. Mình không suy đoán vị trí hiện tại; vui lòng kiểm tra bản đồ hoặc thử lại sau.`;
		}
		if (
			location.freshness === "MISSING" ||
			location.latitude === null ||
			location.longitude === null
		) {
			return en
				? `${intro} No GPS location has been recorded for your account on this trip yet. I cannot determine your current position; enable GPS tracking on the app.`
				: `${intro} Chưa có bản ghi vị trí GPS nào của bạn trên chuyến này. Mình không thể xác định vị trí hiện tại; hãy bật theo dõi GPS trên ứng dụng.`;
		}
		const observed = formatVietnamTime(location.observedAt, en);
		const coords = `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`;
		const accuracy =
			location.accuracyMeters !== null
				? en
					? ` (±${Math.round(location.accuracyMeters)} m)`
					: ` (sai số ±${Math.round(location.accuracyMeters)} m)`
				: "";
		const routeStatusText =
			location.routeStatus === "OFF_ROUTE"
				? en
					? `Route status: OFF ROUTE${location.distanceToRouteMeters !== null ? ` (~${Math.round(location.distanceToRouteMeters)} m from route)` : ""}.`
					: `Trạng thái tuyến: CẢNH BÁO LỆCH TUYẾN${location.distanceToRouteMeters !== null ? ` (cách tuyến ~${Math.round(location.distanceToRouteMeters)} m)` : ""}.`
				: location.routeStatus === "GPS_DEGRADED"
					? en
						? "Route status: GPS signal degraded."
						: "Trạng thái tuyến: Tín hiệu GPS đang yếu/gián đoạn."
					: en
						? "Route status: On route."
						: "Trạng thái tuyến: Đang đi đúng tuyến.";
		const staleNotice =
			location.freshness === "STALE"
				? en
					? ` Note: this GPS reading is stale (${formatAge(location.ageMinutes, true)}) and may not reflect your exact current position.`
					: ` Lưu ý: dữ liệu GPS này đã cũ (${formatAge(location.ageMinutes, false)}), có thể chưa phản ánh đúng vị trí hiện tại ngay lúc này.`
				: "";
		const lines = [
			intro,
			en ? `• Latest GPS: ${coords}${accuracy}` : `• Vị trí GPS gần nhất: ${coords}${accuracy}`,
			en ? `• Observed: ${observed} (Vietnam time)` : `• Ghi nhận lúc: ${observed} (giờ Việt Nam)`,
			`• ${routeStatusText}`,
		];
		if (staleNotice) {
			lines.push(`• ${staleNotice.trim()}`);
		}
		return lines.join("\n");
	}

	// 3. Weather & route risk
	if (isWeatherQuery(question, text)) {
		if (weather.freshness === "UNAVAILABLE") {
			return en
				? `${intro} Weather data for this trip is temporarily unavailable. I will not guess current weather conditions; please retry shortly.`
				: `${intro} Tạm thời không truy cập được dữ liệu thời tiết của chuyến. Mình không suy đoán tình hình thời tiết lúc này; vui lòng thử lại sau.`;
		}
		if (weather.freshness === "MISSING") {
			return en
				? `${intro} No weather forecast or risk assessment is currently available for this trip. I cannot guess current weather conditions.`
				: `${intro} Hiện chưa có dữ liệu dự báo thời tiết hoặc đánh giá rủi ro cho chuyến này. Mình không suy đoán tình hình thời tiết lúc này.`;
		}
		const observed = formatVietnamTime(weather.observedAt, en);
		const metrics: string[] = [];
		if (weather.temperatureC !== null)
			metrics.push(
				en ? `temperature ${weather.temperatureC}°C` : `nhiệt độ ${weather.temperatureC}°C`
			);
		if (weather.rainfallMm !== null)
			metrics.push(en ? `rainfall ${weather.rainfallMm} mm` : `lượng mưa ${weather.rainfallMm} mm`);
		if (weather.windKph !== null)
			metrics.push(en ? `wind ${weather.windKph} km/h` : `gió ${weather.windKph} km/h`);
		if (weather.visibilityM !== null)
			metrics.push(
				en
					? `visibility ${Math.round(weather.visibilityM)} m`
					: `tầm nhìn ${Math.round(weather.visibilityM)} m`
			);
		if (weather.thunderstorm === true)
			metrics.push(en ? "thunderstorm warning" : "có cảnh báo dông sét");
		const advice = weather.adviceText
			? en
				? ` Advisory: ${weather.adviceText}`
				: ` Khuyến nghị: ${weather.adviceText}`
			: "";
		const staleNotice =
			weather.freshness === "STALE"
				? en
					? ` Note: this weather data is stale (updated ${formatAge(weather.ageMinutes, true)}) and may not reflect current conditions.`
					: ` Lưu ý: dữ liệu thời tiết này đã cũ (cập nhật ${formatAge(weather.ageMinutes, false)}), có thể chưa phản ánh đúng tình hình thời tiết lúc này.`
				: "";
		const lines = [
			intro,
			en
				? `• Weather risk level: ${riskLabel(weather.riskLevel, true)}`
				: `• Mức rủi ro thời tiết: ${riskLabel(weather.riskLevel, false)}`,
		];
		if (metrics.length) {
			lines.push(en ? `• Conditions: ${metrics.join(", ")}` : `• Thông số: ${metrics.join(", ")}`);
		}
		lines.push(
			en ? `• Updated: ${observed} (Vietnam time)` : `• Cập nhật lúc: ${observed} (giờ Việt Nam)`
		);
		if (advice) {
			lines.push(`• ${advice.trim()}`);
		}
		if (staleNotice) {
			lines.push(`• ${staleNotice.trim()}`);
		}
		return lines.join("\n");
	}

	// 4. Live checkpoint progress & next stop
	if (checkpointProgressPattern.test(text)) {
		if (checkpoints.freshness === "UNAVAILABLE") {
			return en
				? `${intro} Live checkpoint progress is temporarily unavailable. I will not guess your next checkpoint; check the trip map.`
				: `${intro} Tạm thời không truy cập được dữ liệu tiến độ checkpoint. Mình không suy đoán điểm tiếp theo; vui lòng xem bản đồ chuyến.`;
		}
		if (checkpoints.freshness === "MISSING" || checkpoints.totalCheckpoints === 0) {
			return en
				? `${intro} No authoritative route checkpoints are available to determine live progress.`
				: `${intro} Chưa có danh sách checkpoint của tuyến để xác định tiến độ hiện tại.`;
		}
		const progressSummary = en
			? `Completed ${checkpoints.completedCount}/${checkpoints.totalCheckpoints} checkpoints.`
			: `Đã hoàn thành ${checkpoints.completedCount}/${checkpoints.totalCheckpoints} checkpoint.`;
		const lastLine = checkpoints.lastCompletedCheckpoint
			? en
				? ` Latest check-in: ${checkpoints.lastCompletedCheckpoint.name} at ${formatVietnamTime(checkpoints.lastCompletedCheckpoint.arrivedAt, true)} (Vietnam time).`
				: ` Điểm check-in gần nhất: ${checkpoints.lastCompletedCheckpoint.name} lúc ${formatVietnamTime(checkpoints.lastCompletedCheckpoint.arrivedAt, false)} (giờ Việt Nam).`
			: en
				? " No checkpoint check-in has been recorded yet."
				: " Chưa có ghi nhận check-in tại checkpoint nào.";
		const nextLine = checkpoints.nextCheckpoint
			? en
				? `Next checkpoint: ${checkpoints.nextCheckpoint.name}${checkpoints.nextCheckpoint.nearbyWaterOrShelter ? " (nearby water/shelter)" : ""}.`
				: `Điểm tiếp theo: ${checkpoints.nextCheckpoint.name}${checkpoints.nextCheckpoint.nearbyWaterOrShelter ? " (có nguồn nước/trú ẩn gần đó)" : ""}.`
			: en
				? "All route checkpoints have been completed."
				: "Bạn đã hoàn thành tất cả các checkpoint trên tuyến.";
		const lines = [intro, `• ${progressSummary}`, `• ${lastLine.trim()}`, `• ${nextLine}`];
		if (
			checkpoints.nextCheckpoint?.latitude != null &&
			checkpoints.nextCheckpoint?.longitude != null &&
			location.latitude != null &&
			location.longitude != null &&
			(location.freshness === "FRESH" || location.freshness === "STALE")
		) {
			const dist = straightLineDistanceMeters(
				location.latitude,
				location.longitude,
				checkpoints.nextCheckpoint.latitude,
				checkpoints.nextCheckpoint.longitude
			);
			const staleTag =
				location.freshness === "STALE"
					? en
						? ` — based on stale GPS from ${formatAge(location.ageMinutes, true)}`
						: ` — tính theo GPS cũ từ ${formatAge(location.ageMinutes, false)}`
					: "";
			lines.push(
				en
					? `• Distance to next checkpoint: ${formatApproxDistance(dist, true)}${staleTag}.`
					: `• Khoảng cách tới điểm tiếp theo: ${formatApproxDistance(dist, false)}${staleTag}.`
			);
		}
		if (checkpoints.nextCheckpoint?.instructions) {
			lines.push(
				en
					? `• Next checkpoint instructions: ${checkpoints.nextCheckpoint.instructions}`
					: `• Hướng dẫn tại điểm tiếp theo: ${checkpoints.nextCheckpoint.instructions}`
			);
		}
		return lines.join("\n");
	}

	// 4b. Pre-departure & trip check-in details (meeting time, start time, organizer, join status)
	if (checkInPattern.test(text)) {
		const memberStatus =
			trip.participantRole === "host"
				? en
					? "Trip organizer (Host)"
					: "Chủ chuyến (Host)"
				: trip.participantRole === "porter"
					? en
						? "Assigned Porter"
						: "Porter được phân công"
					: trip.joined
						? en
							? "Checked in / joined"
							: "Đã điểm danh tham gia (joined)"
						: en
							? "Registered (not yet checked in by Host/Porter)"
							: "Đã đăng ký (chưa điểm danh tham gia với Host/Porter)";
		const meetingLine = trip.meetingAt
			? en
				? `Meeting time: ${formatVietnamTime(trip.meetingAt, true)} (Vietnam time)`
				: `Giờ tập trung: ${formatVietnamTime(trip.meetingAt, false)} (giờ Việt Nam)`
			: en
				? "Meeting time: not specified in the trip schedule"
				: "Giờ tập trung: chưa có thông tin trong lịch chuyến";
		const startLine = en
			? `Scheduled start: ${formatVietnamTime(trip.startsAt, true)} (Vietnam time)`
			: `Giờ khởi hành dự kiến: ${formatVietnamTime(trip.startsAt, false)} (giờ Việt Nam)`;
		const lines = [
			intro,
			en ? `• Your participation status: ${memberStatus}` : `• Trạng thái của bạn: ${memberStatus}`,
			`• ${meetingLine}`,
			`• ${startLine}`,
		];
		if (trip.hostName) {
			lines.push(en ? `• Organizer: ${trip.hostName}` : `• Người tổ chức: ${trip.hostName}`);
		}
		lines.push(
			en
				? "• Note: I can only read trip facts and cannot check you in automatically. Use the Trip screen to view the meeting pin on the map or confirm check-in."
				: "• Lưu ý: Mình chỉ tra cứu thông tin và không thể tự bấm check-in thay bạn. Vui lòng mở màn hình Chuyến đi để xem vị trí tập trung trên bản đồ hoặc xác nhận điểm danh."
		);
		return lines.join("\n");
	}

	// 5. Fallback to static trip itinerary / schedule facts
	return activeTripAnswer({ status: "ACTIVE", trip }, locale, question);
}
