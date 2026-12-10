import { useQuery } from "@tanstack/react-query";
import { API_ENDPOINTS, httpClient } from "../../../core/api";
import { queryKeys } from "../../../core/api/queryKeys";
import type { MemberAwaitingRescue } from "../types";

/** Same cadence as the SOS list it sits next to. */
export function useMembersAwaitingRescue(enabled = true) {
	return useQuery({
		queryKey: queryKeys.sos.awaitingRescue,
		queryFn: () => httpClient.get<MemberAwaitingRescue[]>(API_ENDPOINTS.SOS.HOST_AWAITING_RESCUE),
		staleTime: 10_000,
		refetchInterval: 15_000,
		enabled,
	});
}
