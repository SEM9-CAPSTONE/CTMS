import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../domain/group_status.dart';

class SavedGroupStatus {
  const SavedGroupStatus({this.group, this.pending = const []});
  final GroupStatus? group;
  final List<GroupAction> pending;
}

/// The last known group and the Porter actions the server has not accepted yet.
abstract interface class GroupStatusStore {
  Future<SavedGroupStatus> read(String accountId, String tripId);
  Future<void> write(String accountId, String tripId, SavedGroupStatus value);
}

class SecureGroupStatusStore implements GroupStatusStore {
  const SecureGroupStatusStore([this._storage = const FlutterSecureStorage()]);
  final FlutterSecureStorage _storage;

  String _key(String accountId, String tripId) =>
      'ctms_group_status_${accountId}_$tripId';

  @override
  Future<SavedGroupStatus> read(String accountId, String tripId) async {
    final raw = await _storage.read(key: _key(accountId, tripId));
    if (raw == null) return const SavedGroupStatus();
    final json = Map<String, Object?>.from(jsonDecode(raw) as Map);
    final group = json['group'];
    return SavedGroupStatus(
      group: group == null
          ? null
          : GroupStatus.fromJson(Map<String, Object?>.from(group as Map)),
      pending: [
        for (final item in json['pending']! as List)
          GroupAction.fromJson(Map<String, Object?>.from(item as Map)),
      ],
    );
  }

  @override
  Future<void> write(String accountId, String tripId, SavedGroupStatus value) =>
      _storage.write(
        key: _key(accountId, tripId),
        value: jsonEncode({
          'group': value.group?.source,
          'pending': [for (final action in value.pending) action.toJson()],
        }),
      );
}

final groupStatusStoreProvider = Provider<GroupStatusStore>(
  (ref) => const SecureGroupStatusStore(),
);
