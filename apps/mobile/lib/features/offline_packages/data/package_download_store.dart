import 'dart:async';
import 'dart:convert';
import 'dart:io';

import '../domain/offline_package.dart';
import 'offline_fs.dart';

/// App-private, account-scoped files. Byte length is recovered from disk (or IndexedDB on Web), never the journal.
class PackageDownloadStore {
  PackageDownloadStore(this.root);
  final Directory root;
  File partial(OfflinePackage package) =>
      File('${root.path}/${package.key}.part');
  File archive(OfflinePackage package) =>
      File('${root.path}/${package.key}.zip');
  File _journal(OfflinePackage package) =>
      File('${root.path}/${package.key}.json');
  File _verification(OfflinePackage package) =>
      File('${root.path}/${package.key}-${package.sizeBytes}.integrity');
  File _active(String tripId) => File('${root.path}/$tripId.active');
  File _denial(String tripId) => File('${root.path}/$tripId.access-denied');
  static final _integrityOperations = <String, Future<void>>{};
  static final _deniedTrips = <String>{};

  String _tripKey(String tripId) => '${normalizeOfflinePath(root.path)}/$tripId';

  Future<T> withIntegrityLock<T>(
    String tripId,
    Future<T> Function() operation,
  ) async {
    final key = _tripKey(tripId);
    final previous = _integrityOperations[key];
    final finished = Completer<void>();
    _integrityOperations[key] = finished.future;
    try {
      await previous;
      return await operation();
    } finally {
      if (_integrityOperations[key] == finished.future) {
        _integrityOperations.remove(key);
      }
      finished.complete();
    }
  }

  Future<Map<String, Object?>?> _readRecord(File file) async {
    try {
      final raw = await offlineReadString(file.path);
      if (raw == null) return null;
      final json = jsonDecode(raw);
      return json is Map<String, Object?> ? json : null;
    } on FormatException {
      return null;
    }
  }

  OfflinePackage? _recordPackage(Map<String, Object?>? record) {
    final json = record?['package'];
    if (json is! Map<String, Object?>) return null;
    try {
      return OfflinePackage.fromJson(json);
    } on FormatException {
      return null;
    }
  }

  Future<PackageVerificationStatus> verification(OfflinePackage package) async {
    final record = await _readRecord(_verification(package));
    if (_recordPackage(record)?.sameArtifact(package) != true) {
      return PackageVerificationStatus.pending;
    }
    return switch (record?['status']) {
      'verified' => PackageVerificationStatus.verified,
      'failed' => PackageVerificationStatus.failed,
      _ => PackageVerificationStatus.pending,
    };
  }

  Future<OfflinePackage?> active(String tripId) async =>
      (await _activeEntry(tripId))?.package;

  Future<SavedOfflinePackage?> _activeEntry(String tripId) async {
    // Trip IDs also name local files. Ignore invalid navigation input.
    if (!OfflinePackage.isTripId(tripId)) return null;
    final record = await _readRecord(_active(tripId));
    final package = _recordPackage(record);
    if (package == null || package.tripId != tripId) return null;
    final title = record?['tripTitle'];
    return (package: package, tripTitle: title is String ? title : null);
  }

  Future<List<SavedOfflinePackage>> activePackages() async {
    final names = await offlineListFileNames(root.path);
    final packages = <SavedOfflinePackage>[];
    for (final name in names) {
      if (!name.endsWith('.active')) continue;
      final tripId = name.substring(0, name.length - '.active'.length);
      final active = await _activeEntry(tripId);
      if (active != null &&
          await verification(active.package) ==
              PackageVerificationStatus.verified &&
          !await accessDenied(tripId)) {
        packages.add(active);
      }
    }
    packages.sort(
      (a, b) => b.package.generatedAt.compareTo(a.package.generatedAt),
    );
    return packages;
  }

  Future<bool> accessDenied(String tripId) async =>
      OfflinePackage.isTripId(tripId) &&
      (_deniedTrips.contains(_tripKey(tripId)) ||
          await offlineFileExists(_denial(tripId).path));

  Future<void> setAccessDenied(String tripId, bool denied) async {
    if (!OfflinePackage.isTripId(tripId)) return;
    final marker = _denial(tripId);
    final key = _tripKey(tripId);
    if (denied) {
      // The download controller and offline viewer both fail closed even if
      // the denial marker cannot be written to disk.
      _deniedTrips.add(key);
      await offlineEnsureDir(root.path);
      await offlineTouchFile(marker.path);
    } else {
      await offlineDeleteFile(marker.path);
      _deniedTrips.remove(key);
    }
  }

  Future<void> saveVerification(
    OfflinePackage package,
    PackageVerificationStatus status,
    void Function() checkCancelled,
  ) => _writeIntegrityRecord(_verification(package), {
    'package': package.toJson(),
    'status': status.name,
  }, checkCancelled);

  Future<void> saveActive(
    OfflinePackage package,
    void Function() checkCancelled, {
    String? tripTitle,
  }) async {
    final title = tripTitle ?? (await _activeEntry(package.tripId))?.tripTitle;
    await _writeIntegrityRecord(_active(package.tripId), {
      'package': package.toJson(),
      'tripTitle': ?title,
    }, checkCancelled);
  }

  Future<void> _writeIntegrityRecord(
    File target,
    Map<String, Object?> record,
    void Function() checkCancelled,
  ) async {
    await offlineEnsureDir(root.path);
    await offlineWriteStringAtomic(
      target.path,
      jsonEncode(record),
      beforePublish: checkCancelled,
    );
  }

  Future<bool> hasCompletedTransfer(OfflinePackage package) async =>
      await offlineFileExists(archive(package).path) ||
      (await _readRecord(_journal(package)))?['status'] == 'downloaded';

  Future<void> resetFailed(OfflinePackage package) async {
    if (await verification(package) != PackageVerificationStatus.failed) return;
    for (final file in [archive(package), partial(package)]) {
      await offlineDeleteFile(file.path);
    }
    // Leave the failure receipt until the old bytes and completion marker
    // are gone. A crash anywhere before then safely retries the reset.
    await save(
      LocalPackageDownload(package, PackageDownloadStatus.interrupted, 0),
    );
    await offlineDeleteFile(_verification(package).path);
  }

  Future<void> save(LocalPackageDownload download) async {
    await offlineEnsureDir(root.path);
    final target = _journal(download.package);
    await offlineWriteStringAtomic(
      target.path,
      jsonEncode({
        'package': download.package.toJson(),
        'status': download.status.name,
        'downloadedBytes': download.downloadedBytes,
      }),
    );
  }

  Future<LocalPackageDownload?> recover(OfflinePackage package) async {
    final completed = archive(package);
    if (await offlineFileExists(completed.path) &&
        await offlineFileLength(completed.path) == package.sizeBytes) {
      // Includes a crash between atomic .part -> .zip rename and journal commit.
      return LocalPackageDownload(
        package,
        PackageDownloadStatus.downloaded,
        package.sizeBytes,
      );
    }
    final part = partial(package);
    var size = await offlineFileExists(part.path)
        ? await offlineFileLength(part.path)
        : 0;
    if (size > package.sizeBytes) {
      await offlineDeleteFile(part.path);
      size = 0;
    }
    return LocalPackageDownload(
      package,
      PackageDownloadStatus.interrupted,
      size,
    );
  }

  Future<List<LocalPackageDownload>> forTrip(String tripId) async {
    final names = await offlineListFileNames(root.path);
    final result = <LocalPackageDownload>[];
    for (final name in names) {
      if (!name.endsWith('.json')) continue;
      final filePath = '${root.path}/$name';
      try {
        final raw = await offlineReadString(filePath);
        if (raw == null) continue;
        final json = jsonDecode(raw) as Map<String, Object?>;
        final package = OfflinePackage.fromJson(
          json['package'] as Map<String, Object?>,
        );
        if (package.tripId != tripId || name != '${package.key}.json') {
          continue;
        }
        final recovered = await recover(package);
        if (recovered != null) result.add(recovered);
      } on FormatException {
        continue;
      } on TypeError {
        continue;
      } on FileSystemException {
        continue;
      }
    }
    result.sort(
      (a, b) => b.package.packageVersion.compareTo(a.package.packageVersion),
    );
    return result;
  }

  Future<void> complete(OfflinePackage package) async {
    if (await offlineFileLength(partial(package).path) != package.sizeBytes) {
      throw const FormatException('Gói dữ liệu chưa được tải đầy đủ.');
    }
    await offlineRenameFile(partial(package).path, archive(package).path);
    await save(
      LocalPackageDownload(
        package,
        PackageDownloadStatus.downloaded,
        package.sizeBytes,
      ),
    );
  }
}
