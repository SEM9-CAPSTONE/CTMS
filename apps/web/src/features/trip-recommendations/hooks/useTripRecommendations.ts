import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HttpError, queryKeys } from "../../../core/api";
import { toast } from "../../../shared/components/Toast";
import { getStoredAuthUser } from "../../auth/utils/tokenStorage";
import { tripRecommendationsService } from "../services/trip-recommendations.service";
import type { TripPreferences, TripPreferencesInput } from "../types";

const RECOMMENDATIONS_STALE_MS = 60_000;

/** Keys carry the signed-in user, so another account never reads this account's cache. */
function currentUserId(): string {
	return getStoredAuthUser()?.id ?? "";
}

export function useTripRecommendations(enabled = true) {
	const userId = currentUserId();
	return useQuery({
		queryKey: queryKeys.tripRecommendations.list(userId),
		queryFn: ({ signal }) => tripRecommendationsService.list(signal),
		enabled: enabled && Boolean(userId),
		staleTime: RECOMMENDATIONS_STALE_MS,
		// Every opening of the suggestions modal asks the server again for current availability.
		refetchOnMount: "always",
		refetchOnWindowFocus: "always",
		retry: false,
	});
}

export function useRegenerateTripRecommendations() {
	const client = useQueryClient();
	const userId = currentUserId();
	return useMutation({
		mutationFn: tripRecommendationsService.regenerate,
		onMutate: async () => {
			await client.cancelQueries({ queryKey: queryKeys.tripRecommendations.list(userId) });
			client.removeQueries({ queryKey: queryKeys.tripRecommendations.explanations(userId) });
		},
		onSuccess: (result) => {
			if (currentUserId() !== userId) return;
			client.setQueryData(queryKeys.tripRecommendations.list(userId), result);
			if (result.status === "ready") toast.success("Đã tạo lại gợi ý từ hồ sơ mới nhất của bạn.");
		},
		onError: () => toast.error("Không thể tạo lại gợi ý chuyến đi. Vui lòng thử lại."),
	});
}

/** Load the current reasons immediately and enrich that response independently when AI is enabled. */
export function useTripRecommendationExplanation(tripId: string, enabled = true) {
	const userId = currentUserId();
	const canLoad = enabled && Boolean(userId);
	const explanation = useQuery({
		queryKey: queryKeys.tripRecommendations.explanation(userId, tripId),
		queryFn: ({ signal }) => tripRecommendationsService.getExplanation(tripId, signal, false),
		enabled: canLoad,
		refetchOnMount: "always",
		retry: false,
	});
	const enhanced = useQuery({
		queryKey: queryKeys.tripRecommendations.explanationInsight(
			userId,
			tripId,
			explanation.dataUpdatedAt
		),
		queryFn: ({ signal }) => tripRecommendationsService.getExplanation(tripId, signal),
		enabled:
			canLoad &&
			explanation.isSuccess &&
			!explanation.isFetching &&
			explanation.data.aiInsightAvailable === true,
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
	const accessError =
		enhanced.error instanceof HttpError && [401, 403, 404].includes(enhanced.error.status)
			? enhanced.error
			: null;
	return {
		data: enhanced.data ?? explanation.data,
		error: explanation.error ?? accessError,
		isError: explanation.isError || accessError !== null,
		isFetching: explanation.isFetching,
		refetch: explanation.refetch,
	};
}

export function useTripPreferences(enabled: boolean) {
	const userId = currentUserId();
	return useQuery({
		queryKey: queryKeys.tripRecommendations.preferences(userId),
		queryFn: ({ signal }) => tripRecommendationsService.getPreferences(signal),
		enabled: enabled && Boolean(userId),
		retry: false,
	});
}

export function preferencesErrorMessage(error: unknown): string {
	if (error instanceof HttpError && error.status === 422) {
		return "Sở thích chưa hợp lệ. Vui lòng kiểm tra lại khoảng giá.";
	}
	if (error instanceof HttpError) return "Không thể lưu sở thích. Vui lòng thử lại.";
	return "Lỗi kết nối mạng. Vui lòng kiểm tra lại đường truyền.";
}

export function useSaveTripPreferences(onSaved?: () => void) {
	const client = useQueryClient();
	const userId = currentUserId();
	return useMutation({
		mutationFn: (input: TripPreferencesInput) =>
			tripRecommendationsService.replacePreferences(input),
		onSuccess: async (saved: TripPreferences) => {
			client.setQueryData(queryKeys.tripRecommendations.preferences(userId), saved);
			toast.success("Đã lưu sở thích chuyến đi. Gợi ý đang được cập nhật.");
			onSaved?.();
			await client.invalidateQueries({ queryKey: queryKeys.tripRecommendations.list(userId) });
		},
		onError: (error) => toast.error(preferencesErrorMessage(error)),
	});
}
