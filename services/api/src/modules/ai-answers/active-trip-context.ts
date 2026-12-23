import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { DataSource } from "typeorm";

export type ActiveTrip = {
	id: string;
	title: string;
	startsAt: string;
	endsAt: string;
	meetingAt: string | null;
	hostName: string | null;
	routeName: string;
	lengthMeters: number;
	joined: boolean;
	waypointCount: number;
	waypoints: Array<{ name: string; day: number; plannedAt: string | null }>;
};

export type ActiveTripContext =
	| { status: "NONE" }
	| {
			status: "AMBIGUOUS";
			candidateTrips?: Array<{ id: string; title: string; routeName: string }>;
	  }
	| { status: "ACTIVE"; trip: ActiveTrip };

/** Server-owned, read-only facts. Never infer live position from participation. */
@Injectable()
export class ActiveTripContextSource {
	constructor(private readonly db: DataSource) {}

	async resolve(userId: string): Promise<ActiveTripContext> {
		const trips: ActiveTrip[] = await this.db.query(
			`WITH candidates AS (
			 SELECT t.*,
			   EXISTS (SELECT 1 FROM booking_members m JOIN bookings b ON b.id=m.booking_id
			     WHERE b.trip_id=t.id AND m.user_id=$1
			       AND b.status IN ('confirmed','completed') AND m.member_status='joined'
			       AND m.left_at IS NULL) AS joined
			 FROM trips t
			 WHERE t.status='ongoing' AND (
			   t.host_id=$1 OR EXISTS (SELECT 1 FROM trip_porters p
			     WHERE p.trip_id=t.id AND p.porter_id=$1 AND p.status='assigned')
			   OR EXISTS (SELECT 1 FROM booking_members m JOIN bookings b ON b.id=m.booking_id
			     WHERE b.trip_id=t.id AND m.user_id=$1
			       AND b.status IN ('confirmed','completed')
			       AND m.member_status IN ('registered','joined') AND m.left_at IS NULL)
			 )
			 ORDER BY joined DESC, t.starts_at DESC, t.id LIMIT 2
			)
			SELECT t.id, t.title, t.starts_at AS "startsAt", t.ends_at AS "endsAt",
			 t.meeting_at AS "meetingAt", u.full_name AS "hostName", r.name AS "routeName",
			 r.length_meters AS "lengthMeters", t.joined,
			 (SELECT count(*)::int FROM trip_waypoints WHERE trip_id=t.id) AS "waypointCount",
			 COALESCE((SELECT jsonb_agg(jsonb_build_object(
			   'name', w.name, 'day', w.day_number, 'plannedAt', w.planned_at)
			   ORDER BY w.day_number,w.sequence_order,w.id)
			   FROM (SELECT * FROM trip_waypoints WHERE trip_id=t.id
			     ORDER BY day_number,sequence_order,id LIMIT 30) w), '[]'::jsonb) AS waypoints
			FROM candidates t JOIN trekking_routes r ON r.id=t.route_id
			JOIN users u ON u.id=t.host_id ORDER BY t.joined DESC,t.starts_at DESC,t.id`,
			[userId]
		);
		const confirmed = trips.filter((trip) => trip.joined);
		const trip = confirmed.length === 1 ? confirmed[0] : trips.length === 1 ? trips[0] : undefined;
		if (!trip) return { status: trips.length ? "AMBIGUOUS" : "NONE" };
		// Normalize pg timestamptz values before hashing or crossing the internal API.
		return { status: "ACTIVE", trip: JSON.parse(JSON.stringify(trip)) as ActiveTrip };
	}
}

/** Only operational questions may bypass semantic routing; safety still runs first. */
export function asksAboutActiveTrip(question: string): boolean {
	const text = question.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/giu, "d").toLowerCase();
	return /\b(?:chuyen (?:nay|do|di|nao|gi|tham gia|dang dien ra|dang on[- ]?going|hien tai)|(?:nhung|cac|nhieu|danh sach) chuyen|on[- ]?going|dang (?:di|tham gia|trong) chuyen|lich trinh|diem (?:dung|tap trung|tiep theo)|(?:bao nhieu|may) (?:diem|checkpoint)|ket thuc|xuat phat|khoi hanh|lo trinh|tuyen duong|chu chuyen|ai to chuc|current trip|this trip|my trips?|(?:which|what) trips?|ongoing trips?|itinerary|meeting (?:point|time)|next (?:stop|checkpoint)|how many (?:stops|checkpoints)|trip (?:ends?|starts?)|route (?:name|length))\b/u.test(
		text
	);
}

/** Bound the answer to current database facts rather than model guesses. */
export function activeTripAnswer(
	context: ActiveTripContext,
	locale: string,
	question = ""
): string | undefined {
	const en = locale.startsWith("en");
	if (context.status === "NONE")
		return en
			? "I couldn't find an ongoing trip you currently participate in. Which trip are you asking about?"
			: "Mình chưa tìm thấy chuyến đang diễn ra mà bạn đang tham gia. Bạn đang hỏi về chuyến nào?";
	if (context.status === "AMBIGUOUS") {
		if (context.candidateTrips?.length) {
			const list = context.candidateTrips
				.map((item) =>
					en ? `• ${item.title} (${item.routeName})` : `• ${item.title} (tuyến ${item.routeName})`
				)
				.join("\n");
			return en
				? `You are currently participating in ${context.candidateTrips.length} ongoing trips:\n${list}\n\nWhich trip would you like to ask about? Mention the trip name to view its details.`
				: `Bạn đang tham gia ${context.candidateTrips.length} chuyến cùng diễn ra:\n${list}\n\nBạn muốn hỏi thông tin của chuyến nào? Hãy nhắn tên chuyến để mình kiểm tra chi tiết.`;
		}
		return en
			? "You participate in several ongoing trips. Which trip do you mean?"
			: "Bạn có nhiều chuyến đang diễn ra. Bạn đang hỏi về chuyến nào?";
	}
	const { trip } = context;
	const time = (value: string | null) =>
		value
			? new Intl.DateTimeFormat(en ? "en-GB" : "vi-VN", {
					timeZone: "Asia/Ho_Chi_Minh",
					dateStyle: "short",
					timeStyle: "short",
				}).format(new Date(value))
			: en
				? "not available"
				: "chưa có thông tin";
	const text = question.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/giu, "d").toLowerCase();
	const intro = en
		? `Your ongoing trip is “${trip.title}”.`
		: `Bạn đang tham gia chuyến “${trip.title}”.`;
	if (/(?:bao nhieu|may) (?:diem|checkpoint)|how many (?:stops|checkpoints)/u.test(text))
		return `${intro} ${en ? `The current itinerary has ${trip.waypointCount} stops.` : `Lịch trình hiện tại có ${trip.waypointCount} điểm.`}`;
	if (/lich trinh|diem dung|itinerary|checkpoints?|stops/u.test(text)) {
		const stops = trip.waypoints
			.slice(0, 12)
			.map((w) =>
				en
					? `Day ${w.day}: ${w.name}${w.plannedAt ? ` (${time(w.plannedAt)})` : ""}`
					: `Ngày ${w.day}: ${w.name}${w.plannedAt ? ` (${time(w.plannedAt)})` : ""}`
			);
		return `${intro}\n${stops.length ? stops.join("\n") : en ? "No itinerary has been provided." : "Chưa có lịch trình chi tiết."}${trip.waypointCount > 12 ? (en ? "\nSee the trip itinerary for more stops." : "\nXem lịch trình chuyến để biết các điểm còn lại.") : ""}`;
	}
	if (/tiep theo|next (?:stop|checkpoint)/u.test(text))
		return `${intro} ${
			en
				? "I don't have live progress to identify your next stop. Check the trip map and itinerary."
				: "Mình chưa có dữ liệu tiến độ hiện tại để xác định điểm tiếp theo của bạn. Bạn có thể xem bản đồ và lịch trình chuyến."
		}`;
	if (/tap trung|meeting/u.test(text))
		return `${intro} ${
			en
				? `Meeting time: ${time(trip.meetingAt)} (Vietnam time). See the trip map for the meeting location.`
				: `Giờ tập trung: ${time(trip.meetingAt)} (giờ Việt Nam). Vị trí tập trung được hiển thị trên bản đồ chuyến.`
		}`;
	if (/chu chuyen|host|ai to chuc/u.test(text))
		return `${intro} ${en ? "Trip organizer" : "Người tổ chức"}: ${trip.hostName || (en ? "not available" : "chưa có thông tin")}.`;
	if (/lo trinh|tuyen duong|route|bao nhieu km|dai bao nhieu/u.test(text))
		return `${intro} ${
			en
				? `Route: ${trip.routeName}; planned route length: ${(trip.lengthMeters / 1000).toFixed(1)} km.`
				: `Tuyến đường: ${trip.routeName}; chiều dài tuyến dự kiến: ${(trip.lengthMeters / 1000).toFixed(1)} km.`
		}`;
	if (
		!/chuyen (?:nao|gi)|ten chuyen|dang (?:di|tham gia|trong chuyen).*(?:khong|nao|gi)|ket thuc|khoi hanh|xuat phat|which trip|what trip|(?:trip|it) (?:ends?|starts?)/u.test(
			text
		)
	)
		return undefined;
	return en
		? `Your ongoing trip is “${trip.title}”. Scheduled start: ${time(trip.startsAt)}; end: ${time(trip.endsAt)} (Vietnam time).`
		: `Bạn đang tham gia chuyến “${trip.title}”. Giờ khởi hành dự kiến: ${time(trip.startsAt)}; kết thúc dự kiến: ${time(trip.endsAt)} (giờ Việt Nam).`;
}

export function tripGenerationContext(context: ActiveTripContext) {
	if (context.status !== "ACTIVE") return { status: context.status };
	const {
		title,
		startsAt,
		endsAt,
		meetingAt,
		hostName,
		routeName,
		lengthMeters,
		waypointCount,
		waypoints,
	} = context.trip;
	return {
		status: "ACTIVE" as const,
		trip: {
			title,
			startsAt,
			endsAt,
			meetingAt,
			hostName,
			routeName,
			lengthMeters,
			waypointCount,
			waypoints: waypoints.slice(0, 12),
		},
	};
}
