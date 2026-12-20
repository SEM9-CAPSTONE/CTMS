import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_client.dart';
import '../../../core/api/api_endpoints.dart';
import '../domain/early_leave.dart';

abstract interface class EarlyLeaveApi {
  Future<EarlyLeaveContext> fetch(String accountId, String tripId);
  Future<void> request(
    String accountId,
    String tripId,
    Map<String, Object?> form,
  );
  Future<void> withdraw(String accountId, String tripId, String requestId);
}

class HttpEarlyLeaveApi implements EarlyLeaveApi {
  HttpEarlyLeaveApi(this.client);
  final ApiClient client;

  @override
  Future<EarlyLeaveContext> fetch(String accountId, String tripId) async {
    final response = await client.get<Map<String, Object?>>(
      ApiEndpoints.trips.earlyLeave(tripId),
      expectedUserId: accountId,
    );
    return EarlyLeaveContext.fromJson(response.data!);
  }

  @override
  Future<void> request(
    String accountId,
    String tripId,
    Map<String, Object?> form,
  ) => client.post<Object?>(
    ApiEndpoints.trips.earlyLeave(tripId),
    data: form,
    expectedUserId: accountId,
  );

  @override
  Future<void> withdraw(String accountId, String tripId, String requestId) =>
      client.post<Object?>(
        '${ApiEndpoints.trips.earlyLeave(tripId)}/$requestId/withdraw',
        expectedUserId: accountId,
      );
}

final earlyLeaveApiProvider = Provider<EarlyLeaveApi>(
  (ref) => HttpEarlyLeaveApi(ref.watch(apiClientProvider)),
);

typedef EarlyLeaveKey = ({String accountId, String tripId});

final earlyLeaveProvider = FutureProvider.autoDispose
    .family<EarlyLeaveContext, EarlyLeaveKey>(
      (ref, key) =>
          ref.watch(earlyLeaveApiProvider).fetch(key.accountId, key.tripId),
    );
