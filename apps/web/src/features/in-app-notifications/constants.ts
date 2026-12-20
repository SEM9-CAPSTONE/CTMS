export const NOTIFICATION_PAGE_SIZE = 20;
export const NOTIFICATION_POLL_MS = 30_000;
export const NOTIFICATION_EVENTS = {
	CREATED: "notification.created",
	REQUESTED: "trip.review.requested",
	REMINDER: "trip.review.reminder",
	AUTO_REJECTED: "trip.review.auto_rejected",
	REVIEW_MODERATION_FLAGGED: "trip.review.moderation_flagged",
	REVIEW_AUTO_HIDDEN: "trip.review.auto_hidden",
	REVIEW_MODERATION_UNVERIFIED: "trip.review.moderation_unverified",
	REVIEW_MODERATION_REMINDER: "trip.review.moderation_reminder",
	REVIEW_MODERATION_ESCALATED: "trip.review.moderation_escalated",
	MEMBER_DEVICE_LOST: "trip.member_device_lost",
	MEMBER_JOURNEY_STOPPED: "trip.member_journey_stopped",
	MEMBER_JOURNEY_RESUMED: "trip.member_journey_resumed",
	MEMBER_LEFT_EARLY: "trip.member_left_early",
	ROUTE_ACCESS_CHANGED: "trekking_route.access_changed",
	TREKKING_ROUTE_APPROVED: "trekking_route.approved",
} as const;
