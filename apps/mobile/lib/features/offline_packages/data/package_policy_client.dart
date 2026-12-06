import 'dart:convert';
import 'dart:io';
import 'dart:math';

import '../../../core/api/api_client.dart';
import '../domain/offline_package.dart';
import '../domain/package_policy.dart';
import 'offline_fs.dart';

/// Account-scoped installation identity, durable report queue and exact-package cache.
/// The enclosing provider is disposed on account changes; never share this root.
class PackagePolicyClient {
  PackagePolicyClient(this.api, this.root, {bool Function()? isCurrent})
    : _isCurrent = isCurrent ?? (() => true);
  final ApiClient api;
  final Directory root;
  final bool Function() _isCurrent;
  void _checkAccount() {
    if (!_isCurrent()) throw StateError('Account changed');
  }

  Future<String>? _device;
  Future<String> get deviceId => _device ??= _readDevice();
  Future<String> _readDevice() async {
    await offlineEnsureDir(root.path);
    final path = '${root.path}/policy-device';
    final existing = await offlineReadString(path);
    if (existing != null && existing.isNotEmpty) return existing;
    final bytes = List<int>.generate(16, (_) => Random.secure().nextInt(256));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    final id =
        '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
    await offlineWriteString(path, id);
    return id;
  }

  String base(String trip) => '/trips/$trip/offline-package-policy';
  Future<String> _recordPath(OfflinePackage package, String suffix) async =>
      '${root.path}/${await deviceId}-${package.key}.$suffix';

  Future<PackagePolicy> context(OfflinePackage package) async {
    final device = await deviceId;
    _checkAccount();
    final response = await api.get<Map<String, Object?>>(
      '${base(package.tripId)}/context',
      queryParameters: {'deviceId': device, 'packageId': package.id},
    );
    final policy = PackagePolicy(response.data!);
    _checkAccount();
    if (policy.section('selected')['packageId'] != package.id ||
        policy.section('selected')['version'] != package.packageVersion ||
        policy.json['tripId'] != package.tripId) {
      throw const FormatException('Dữ liệu gói không khớp.');
    }
    await offlineWriteString(
      await _recordPath(package, 'policy'),
      jsonEncode(policy.json),
    );
    return policy;
  }

  Future<PackagePolicy?> cached(OfflinePackage package) async {
    final raw = await offlineReadString(await _recordPath(package, 'policy'));
    if (raw == null) return null;
    try {
      return PackagePolicy(
        Map<String, Object?>.from(jsonDecode(raw) as Map),
      );
    } on FormatException {
      return null;
    }
  }

  /// Called only after local hash/manifest validation. A failed request leaves a
  /// durable queue marker; resume revalidates bytes before replaying these reports.
  Future<void> acceptActivation(OfflinePackage package) async {
    final device = await deviceId;
    _checkAccount();
    final queuePath = await _recordPath(package, 'activation-pending');
    await offlineWriteString(queuePath, jsonEncode(package.toJson()));
    final policy = await context(package);
    if (!policy.replaceAllowed ||
        (policy.hasRequirement && policy.requiredId != package.id)) {
      throw const FormatException('Không được thay gói đang sử dụng.');
    }
    for (final status in ['downloaded', 'verified', 'active']) {
      _checkAccount();
      await api.post<Object?>(
        '${base(package.tripId)}/device-report',
        data: {
          'deviceId': device,
          'packageId': package.id,
          'status': status,
          if (status != 'downloaded') 'sha256': package.sha256,
        },
      );
    }
    final afterReport = await context(package);
    if (!afterReport.replaceAllowed ||
        (afterReport.hasRequirement && afterReport.requiredId != package.id)) {
      throw const FormatException(
        'Chính sách gói đã thay đổi. Vui lòng kiểm tra lại.',
      );
    }
    // Keep the marker until the local activation has also committed.
  }

  Future<void> activationCommitted(OfflinePackage package) async {
    await offlineDeleteFile(await _recordPath(package, 'activation-pending'));
  }

  Future<void> confirm(OfflinePackage package) async {
    final device = await deviceId;
    _checkAccount();
    await api.post<Object?>(
      '${base(package.tripId)}/departure-ready',
      data: {'deviceId': device, 'packageId': package.id},
    );
  }
}
