import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/api/api_client.dart';
import '../../../core/api/api_endpoints.dart';
import '../application/trip_operations_providers.dart';

class PorterTripRequest {
  PorterTripRequest.fromJson(Map<String, Object?> json)
    : id = json['id'] as String,
      tripId = json['tripId'] as String,
      status = json['status'] as String,
      role = json['requestedRole'] as String,
      note = json['note'] as String?,
      expiresAt = json['expiresAt'] as String,
      trip = json['trip'] is Map
          ? Map<String, Object?>.from(json['trip'] as Map)
          : const {};

  final String id, tripId, status, role, expiresAt;
  final String? note;
  final Map<String, Object?> trip;
  String get title => (trip['title'] as String?)?.trim().isNotEmpty == true
      ? trip['title'] as String
      : 'Chuyến đi chưa có tên';
  bool get canRespond =>
      status == 'pending' &&
      trip['status'] == 'published' &&
      (DateTime.tryParse(expiresAt)?.isAfter(DateTime.now()) ?? false);
  String get statusLabel => switch (status) {
    'pending' => canRespond ? 'Chờ phản hồi' : 'Không còn hiệu lực',
    'accepted' => 'Đã chấp nhận',
    'declined' => 'Đã từ chối',
    'cancelled' => 'Chủ chuyến đã hủy',
    'expired' => 'Đã hết hạn',
    _ => 'Không còn hiệu lực',
  };
}

abstract interface class PorterRequestsApi {
  Future<List<PorterTripRequest>> mine(String accountId);
  Future<void> respond(
    String accountId,
    String requestId, {
    required bool accept,
  });
}

class HttpPorterRequestsApi implements PorterRequestsApi {
  HttpPorterRequestsApi(this.client);
  final ApiClient client;
  @override
  Future<List<PorterTripRequest>> mine(String accountId) async {
    final response = await client.get<List<Object?>>(
      ApiEndpoints.trips.porterRequests,
      expectedUserId: accountId,
    );
    return response.data!
        .map(
          (item) => PorterTripRequest.fromJson(
            Map<String, Object?>.from(item as Map),
          ),
        )
        .toList();
  }

  @override
  Future<void> respond(
    String accountId,
    String requestId, {
    required bool accept,
  }) async {
    await client.patch<Object?>(
      ApiEndpoints.trips.respondPorterRequest(requestId, accept: accept),
      expectedUserId: accountId,
    );
  }
}

final porterRequestsApiProvider = Provider<PorterRequestsApi>(
  (ref) => HttpPorterRequestsApi(ref.watch(apiClientProvider)),
);
final porterTripRequestsProvider = FutureProvider.autoDispose
    .family<List<PorterTripRequest>, String>((ref, accountId) {
      if (ref.watch(porterOperationsAccountProvider) != accountId) return [];
      return ref.watch(porterRequestsApiProvider).mine(accountId);
    });
