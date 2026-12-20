import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_client.dart';
import '../../../core/api/api_endpoints.dart';
import '../domain/group_status.dart';

abstract interface class GroupStatusApi {
  Future<GroupStatus> fetch(String accountId, String tripId);
  Future<void> send(String accountId, String tripId, GroupAction action);
  Future<void> recoverDevice(String accountId, String tripId, String lossId);
  Future<void> resumeJourney(String accountId, String tripId, String stopId);

  /// Approves the request, or declines it when [declineReason] is given.
  Future<void> decideEarlyLeave(
    String accountId,
    String tripId,
    String requestId, {
    String? declineReason,
  });
}

class HttpGroupStatusApi implements GroupStatusApi {
  HttpGroupStatusApi(this.client);
  final ApiClient client;

  @override
  Future<GroupStatus> fetch(String accountId, String tripId) async {
    final response = await client.get<GroupJson>(
      ApiEndpoints.trips.groupStatus(tripId),
      expectedUserId: accountId,
    );
    return GroupStatus.fromJson(response.data!);
  }

  @override
  Future<void> send(
    String accountId,
    String tripId,
    GroupAction action,
  ) => client.post<Object?>(
    switch (action.kind) {
      GroupActionKind.deviceLoss => ApiEndpoints.trips.deviceLosses(tripId),
      GroupActionKind.arrival => ApiEndpoints.trips.checkpointArrival(
        tripId,
        action.checkpointId!,
      ),
      GroupActionKind.incident => ApiEndpoints.trips.incidents(tripId),
      GroupActionKind.journeyStop => ApiEndpoints.trips.journeyStops(tripId),
      GroupActionKind.handover =>
        '${ApiEndpoints.trips.journeyStops(tripId)}/${action.stopId}/handover',
    },
    data: action.payload,
    expectedUserId: accountId,
  );

  @override
  Future<void> recoverDevice(String accountId, String tripId, String lossId) =>
      client.post<Object?>(
        '${ApiEndpoints.trips.deviceLosses(tripId)}/$lossId/recover',
        expectedUserId: accountId,
      );

  @override
  Future<void> resumeJourney(String accountId, String tripId, String stopId) =>
      client.post<Object?>(
        '${ApiEndpoints.trips.journeyStops(tripId)}/$stopId/resume',
        expectedUserId: accountId,
      );

  @override
  Future<void> decideEarlyLeave(
    String accountId,
    String tripId,
    String requestId, {
    String? declineReason,
  }) => client.post<Object?>(
    '${ApiEndpoints.trips.earlyLeave(tripId)}/$requestId/${declineReason == null ? 'approve' : 'decline'}',
    data: declineReason == null
        ? {'metInPerson': true}
        : {'reason': declineReason},
    expectedUserId: accountId,
  );
}

final groupStatusApiProvider = Provider<GroupStatusApi>(
  (ref) => HttpGroupStatusApi(ref.watch(apiClientProvider)),
);
