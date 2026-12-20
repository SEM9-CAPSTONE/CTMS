import { Injectable, NotFoundException } from "@nestjs/common";
// biome-ignore lint/style/useImportType: NestJS dependency injection needs runtime metadata
import { DataSource } from "typeorm";
import type { TripRouteMapResponseDto } from "../dto/trip-route-map-response.dto";
import { TRIP_ROUTE_PROJECTION_SQL } from "../repositories/trip-route-projection";
import { readTripIncidentSnapshot } from "./trip-incident-snapshot";
@Injectable()
export class TripRouteMapService {
	constructor(private readonly dataSource: DataSource) {}
	async getBookedTripMap(userId: string, tripId: string): Promise<TripRouteMapResponseDto> {
		const rows: TripRouteMapResponseDto[] = await this.dataSource.query(
			`
   SELECT trip.id AS "tripId", trip.title, ST_AsGeoJSON(trip.meeting_point)::jsonb AS "meetingPoint",
    ${TRIP_ROUTE_PROJECTION_SQL} AS route
   FROM trips trip LEFT JOIN trekking_routes route ON route.id = trip.route_id
   WHERE trip.id = $2 AND trip.status IN ('published','ongoing','completed')
    AND EXISTS (SELECT 1 FROM bookings booking WHERE booking.trip_id = trip.id
     AND booking.status IN ('confirmed','pending_reconfirmation','completed')
     AND (booking.user_id = $1 OR EXISTS (
      SELECT 1 FROM booking_members member WHERE member.booking_id = booking.id
       AND member.user_id = $1 AND (
        (member.member_status IN ('registered','joined') AND member.left_at IS NULL)
        OR (trip.status = 'completed' AND member.member_status = 'left' AND member.checked_in_at IS NOT NULL)
       )
     )))
  `,
			[userId, tripId]
		);
		if (!rows[0]) throw new NotFoundException("Booked Trip map not found");
		const row = rows[0];
		const incidentSnapshot = await readTripIncidentSnapshot(this.dataSource, row.route);
		return incidentSnapshot ? { ...row, incidentSnapshot } : row;
	}
}
