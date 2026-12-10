import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "../../../core/api/queryKeys";
import { groupStatusService } from "../services/group-status.service";

const GROUP_STATUS_REFRESH_MS = 60_000;

export function useGroupStatus(tripId: string) {
	return useQuery({
		queryKey: queryKeys.trips.groupStatus(tripId),
		queryFn: () => groupStatusService.get(tripId),
		refetchInterval: GROUP_STATUS_REFRESH_MS,
		retry: false,
	});
}
