import { BookingMemberStatus } from "./booking-member-status.enum";

/** BR-500: an injured or ill member who was handed over, for a query aliasing booking_members as m. */
export const HANDED_OVER_SQL = `EXISTS (SELECT 1 FROM trip_member_journey_stops stop
	WHERE stop.member_id = m.id AND stop.outcome = 'handed_over')`;

/**
 * A member whose participation entitles them to review: they stayed to the end, or were handed over
 * because of an injury or illness. Keep in step with {@link tookPart}.
 */
export const TOOK_PART_SQL = `((m.member_status = 'joined' AND m.left_at IS NULL)
	OR (m.member_status = 'left' AND ${HANDED_OVER_SQL}))`;

export function tookPart(member: {
	memberStatus: string;
	leftAt: Date | null;
	handedOver?: boolean;
}): boolean {
	return (
		(member.memberStatus === BookingMemberStatus.JOINED && member.leftAt === null) ||
		(member.memberStatus === BookingMemberStatus.LEFT && member.handedOver === true)
	);
}
