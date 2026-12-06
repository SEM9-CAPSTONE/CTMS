import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import '../domain/offline_package.dart';
import 'offline_fs.dart';
import 'package_download_api.dart';
import 'package_download_store.dart';
import 'package_storage_capacity.dart';

class PackageDownloader {
  PackageDownloader(this.api, this.store, this.capacity);
  final PackageDownloadApi api;
  final PackageDownloadStore store;
  final PackageStorageCapacity capacity;
  static final _running = <String>{};
  static const storageReserve = 4 * 1024 * 1024;

  void _checkCancelled(CancelToken cancel) {
    final error = cancel.cancelError;
    if (error != null) throw error;
  }

  Future<void> _checkStorage(int remaining) async {
    if (await capacity.availableBytes() < remaining + storageReserve) {
      throw const PackageStorageException(
        'Không đủ dung lượng trống. Hãy giải phóng bộ nhớ rồi tiếp tục tải.',
      );
    }
  }

  Future<LocalPackageDownload> download(
    OfflinePackage package,
    CancelToken cancel,
    void Function(LocalPackageDownload) onProgress,
  ) async {
    final lockKey = '${normalizeOfflinePath(store.root.path)}/${package.key}';
    if (!_running.add(lockKey)) {
      throw StateError('Gói dữ liệu đang được tải.');
    }
    try {
      return await _transfer(package, cancel, onProgress);
    } finally {
      _running.remove(lockKey);
    }
  }

  Future<LocalPackageDownload> _transfer(
    OfflinePackage requested,
    CancelToken cancel,
    void Function(LocalPackageDownload) onProgress,
  ) async {
    // Re-authorize the exact immutable version, including after an app restart.
    final package = await api.metadata(
      requested.tripId,
      version: requested.packageVersion,
    );
    if (!requested.sameArtifact(package)) {
      throw const FormatException(
        'Phiên bản gói dữ liệu đã thay đổi. Hãy tải lại thông tin.',
      );
    }
    _checkCancelled(cancel);
    await store.withIntegrityLock(package.tripId, () async {
      _checkCancelled(cancel);
      final active = await store.active(package.tripId);
      if (active != null &&
          active.key == package.key &&
          !active.sameArtifact(package)) {
        throw const FormatException('Thông tin gói dữ liệu đã thay đổi.');
      }
      await store.resetFailed(package);
    });
    var recovered = (await store.recover(package))!;
    if (recovered.status == PackageDownloadStatus.downloaded) return recovered;
    var offset = kIsWeb ? 0 : recovered.downloadedBytes;
    RandomAccessFile? output;
    ResponseBody? pendingBody;
    try {
      await _checkStorage(package.sizeBytes - offset);
      _checkCancelled(cancel);
      await store.save(
        LocalPackageDownload(
          package,
          PackageDownloadStatus.downloading,
          offset,
        ),
      );
      // Even a full .part must contact the byte endpoint again before becoming DOWNLOADED.
      final response = await api.bytes(package, offset, cancel);
      final body = response.data!;
      pendingBody = body;
      final headers = response.headers;
      final validIdentity = headers.value('etag') == package.etag;
      if (response.statusCode == 416) {
        pendingBody = null;
        await body.stream.drain<void>();
        if (offset != package.sizeBytes ||
            !validIdentity ||
            headers.value('content-range') != 'bytes */${package.sizeBytes}') {
          throw const FormatException(
            'Không tiếp tục được bản tải này. Hãy thử lại.',
          );
        }
      } else {
        final isPartial = response.statusCode == 206;
        final start = isPartial ? offset : 0;
        final expectedLength = package.sizeBytes - start;
        final contentLength = headers.value('content-length');
        final validLength =
            contentLength == '$expectedLength' ||
            (kIsWeb && contentLength == null);
        if (!validIdentity ||
            headers.value('content-type')?.split(';').first !=
                'application/zip' ||
            !validLength ||
            (isPartial &&
                headers.value('content-range') !=
                    'bytes $offset-${package.sizeBytes - 1}/${package.sizeBytes}')) {
          throw const FormatException('Phản hồi tải không khớp gói dữ liệu.');
        }
        // A server/proxy ignoring Range sends 200: truncate and restart, then re-check full space.
        if (!isPartial) {
          if (offset > 0) await _checkStorage(package.sizeBytes);
          offset = 0;
        }
        if (kIsWeb) {
          final builder = BytesBuilder(copy: false);
          pendingBody = null;
          await for (final chunk in body.stream) {
            _checkCancelled(cancel);
            if (offset + chunk.length > package.sizeBytes) {
              throw const FormatException(
                'Gói dữ liệu vượt quá dung lượng dự kiến.',
              );
            }
            builder.add(chunk);
            offset += chunk.length;
            onProgress(
              LocalPackageDownload(
                package,
                PackageDownloadStatus.downloading,
                offset,
              ),
            );
          }
          await offlineEnsureDir(store.root.path);
          await offlineWriteBytes(
            store.partial(package).path,
            builder.takeBytes(),
          );
        } else {
          await store.root.create(recursive: true);
          output = await store
              .partial(package)
              .open(mode: isPartial ? FileMode.append : FileMode.write);
          var checkpoint = offset;
          pendingBody = null;
          await for (final chunk in body.stream) {
            _checkCancelled(cancel);
            if (offset + chunk.length > package.sizeBytes) {
              throw const FormatException(
                'Gói dữ liệu vượt quá dung lượng dự kiến.',
              );
            }
            await output.writeFrom(chunk);
            offset += chunk.length;
            onProgress(
              LocalPackageDownload(
                package,
                PackageDownloadStatus.downloading,
                offset,
              ),
            );
            if (offset - checkpoint >= 256 * 1024) {
              await output.flush();
              await store.save(
                LocalPackageDownload(
                  package,
                  PackageDownloadStatus.downloading,
                  offset,
                ),
              );
              checkpoint = offset;
            }
          }
          await output.flush();
          await output.close();
          output = null;
        }
      }
      _checkCancelled(cancel);
      if (offset != package.sizeBytes) {
        throw const FormatException(
          'Kết nối gián đoạn. Bạn có thể tiếp tục tải.',
        );
      }
      await _checkStorage(0);
      _checkCancelled(cancel);
      await store.complete(package);
      recovered = LocalPackageDownload(
        package,
        PackageDownloadStatus.downloaded,
        offset,
      );
      onProgress(recovered);
      return recovered;
    } catch (_) {
      // Header/storage failures can happen before the response stream is consumed.
      // Cancel that subscription rather than downloading an unrelated body or leaking a socket.
      if (pendingBody != null) {
        await pendingBody.stream.listen((_) {}).cancel();
      }
      if (output != null) {
        await output.close();
        output = null;
      }
      final partialPath = store.partial(package).path;
      final saved = await offlineFileExists(partialPath)
          ? await offlineFileLength(partialPath)
          : 0;
      // Journaling failure (e.g. disk full) must not hide the original error; recovery uses file length.
      try {
        await store.save(
          LocalPackageDownload(
            package,
            PackageDownloadStatus.interrupted,
            saved,
          ),
        );
      } on FileSystemException {
        /* Recovery uses actual bytes after restart. */
      }
      rethrow;
    }
  }
}
