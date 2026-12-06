import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

const _dbName = 'ctms_offline_fs_v1';
const _storeName = 'files';
const _fallbackAvailableBytes = 512 * 1024 * 1024;

Future<web.IDBDatabase>? _dbFuture;

String normalizeOfflinePath(String path) {
  var normalized = path.replaceAll('\\', '/');
  while (normalized.contains('//')) {
    normalized = normalized.replaceAll('//', '/');
  }
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.substring(0, normalized.length - 1);
  }
  return normalized;
}

Future<web.IDBDatabase> _openDb() {
  return _dbFuture ??= () {
    final completer = Completer<web.IDBDatabase>();
    final request = web.window.indexedDB.open(_dbName, 1);

    request.onupgradeneeded = ((web.IDBVersionChangeEvent event) {
      final db = request.result as web.IDBDatabase;
      if (!db.objectStoreNames.contains(_storeName)) {
        db.createObjectStore(_storeName);
      }
    }).toJS;

    request.onsuccess = ((web.Event event) {
      final db = request.result as web.IDBDatabase;
      if (!completer.isCompleted) completer.complete(db);
    }).toJS;

    request.onerror = ((web.Event event) {
      _dbFuture = null;
      if (!completer.isCompleted) {
        completer.completeError(
          StateError('Không thể mở bộ nhớ IndexedDB trên trình duyệt.'),
        );
      }
    }).toJS;

    return completer.future;
  }();
}

Future<T> _awaitRequest<T>(web.IDBRequest request, T Function(JSAny?) map) {
  final completer = Completer<T>();
  request.onsuccess = ((web.Event _) {
    if (!completer.isCompleted) {
      try {
        completer.complete(map(request.result));
      } catch (e, st) {
        completer.completeError(e, st);
      }
    }
  }).toJS;
  request.onerror = ((web.Event _) {
    if (!completer.isCompleted) {
      completer.completeError(
        StateError('Lỗi đọc/ghi bộ nhớ IndexedDB.'),
      );
    }
  }).toJS;
  return completer.future;
}

Future<void> _awaitTransaction(web.IDBTransaction tx) {
  final completer = Completer<void>();
  tx.oncomplete = ((web.Event _) {
    if (!completer.isCompleted) completer.complete();
  }).toJS;
  tx.onerror = ((web.Event _) {
    if (!completer.isCompleted) {
      completer.completeError(StateError('Giao dịch IndexedDB thất bại.'));
    }
  }).toJS;
  tx.onabort = ((web.Event _) {
    if (!completer.isCompleted) {
      completer.completeError(StateError('Giao dịch IndexedDB bị hủy.'));
    }
  }).toJS;
  return completer.future;
}

Uint8List? _decodeStoredBytes(JSAny? value) {
  if (value == null || value.isUndefinedOrNull) return null;
  if (value.typeofEquals('string')) {
    return Uint8List.fromList(utf8.encode((value as JSString).toDart));
  }
  final obj = value as JSObject;
  if (obj.instanceOfString('Uint8Array')) {
    return Uint8List.fromList((obj as JSUint8Array).toDart);
  }
  if (obj.instanceOfString('ArrayBuffer')) {
    return Uint8List.fromList((obj as JSArrayBuffer).toDart.asUint8List());
  }
  return null;
}

Future<void> offlineEnsureDir(String dirPath) async {
  // IndexedDB is key-value; directories are virtual path prefixes.
}

Future<bool> offlineFileExists(String path) async {
  final db = await _openDb();
  final tx = db.transaction(_storeName.toJS, 'readonly');
  final store = tx.objectStore(_storeName);
  final key = normalizeOfflinePath(path).toJS;
  final count = await _awaitRequest<int>(
    store.count(key),
    (res) => (res as JSNumber?)?.toDartInt ?? 0,
  );
  return count > 0;
}

Future<int> offlineFileLength(String path) async {
  final bytes = await offlineReadBytes(path);
  return bytes?.length ?? 0;
}

Future<String?> offlineReadString(String path) async {
  final db = await _openDb();
  final tx = db.transaction(_storeName.toJS, 'readonly');
  final store = tx.objectStore(_storeName);
  final key = normalizeOfflinePath(path).toJS;
  return _awaitRequest<String?>(store.get(key), (res) {
    if (res == null || res.isUndefinedOrNull) return null;
    if (res.typeofEquals('string')) return (res as JSString).toDart;
    final bytes = _decodeStoredBytes(res);
    return bytes == null ? null : utf8.decode(bytes);
  });
}

Future<void> offlineWriteString(String path, String contents) async {
  final db = await _openDb();
  final tx = db.transaction(_storeName.toJS, 'readwrite');
  final store = tx.objectStore(_storeName);
  store.put(contents.toJS, normalizeOfflinePath(path).toJS);
  await _awaitTransaction(tx);
}

Future<void> offlineWriteStringAtomic(
  String targetPath,
  String contents, {
  void Function()? beforePublish,
}) async {
  beforePublish?.call();
  await offlineWriteString(targetPath, contents);
}

Future<Uint8List?> offlineReadBytes(String path, {int? maxBytes}) async {
  final db = await _openDb();
  final tx = db.transaction(_storeName.toJS, 'readonly');
  final store = tx.objectStore(_storeName);
  final key = normalizeOfflinePath(path).toJS;
  final bytes = await _awaitRequest<Uint8List?>(
    store.get(key),
    _decodeStoredBytes,
  );
  if (bytes == null) return null;
  if (maxBytes != null && bytes.length > maxBytes) {
    return bytes.sublist(0, maxBytes);
  }
  return bytes;
}

Future<void> offlineWriteBytes(String path, Uint8List bytes) async {
  final db = await _openDb();
  final tx = db.transaction(_storeName.toJS, 'readwrite');
  final store = tx.objectStore(_storeName);
  store.put(Uint8List.fromList(bytes).toJS, normalizeOfflinePath(path).toJS);
  await _awaitTransaction(tx);
}

Future<void> offlineTouchFile(String path) => offlineWriteString(path, '');

Future<void> offlineRenameFile(String fromPath, String toPath) async {
  final fromKey = normalizeOfflinePath(fromPath);
  final toKey = normalizeOfflinePath(toPath);
  if (fromKey == toKey) return;
  final db = await _openDb();
  final tx = db.transaction(_storeName.toJS, 'readwrite');
  final store = tx.objectStore(_storeName);
  final existing = await _awaitRequest<JSAny?>(store.get(fromKey.toJS), (r) => r);
  if (existing == null || existing.isUndefinedOrNull) {
    throw StateError('Không tìm thấy tệp nguồn: $fromKey');
  }
  store.put(existing, toKey.toJS);
  store.delete(fromKey.toJS);
  await _awaitTransaction(tx);
}

Future<void> offlineDeleteFile(String path) async {
  final db = await _openDb();
  final tx = db.transaction(_storeName.toJS, 'readwrite');
  final store = tx.objectStore(_storeName);
  store.delete(normalizeOfflinePath(path).toJS);
  await _awaitTransaction(tx);
}

Future<void> offlineDeleteDir(String dirPath) async {
  final prefix = '${normalizeOfflinePath(dirPath)}/';
  final db = await _openDb();
  final tx = db.transaction(_storeName.toJS, 'readwrite');
  final store = tx.objectStore(_storeName);
  final keys = await _awaitRequest<List<String>>(
    store.getAllKeys(),
    (res) {
      if (res == null || res.isUndefinedOrNull) return const [];
      final arr = (res as JSArray<JSAny?>).toDart;
      return [
        for (final item in arr)
          if (item != null && item.typeofEquals('string'))
            (item as JSString).toDart,
      ];
    },
  );
  for (final key in keys) {
    if (key.startsWith(prefix)) {
      store.delete(key.toJS);
    }
  }
  await _awaitTransaction(tx);
}

Future<List<String>> offlineListFileNames(String dirPath) async {
  final prefix = '${normalizeOfflinePath(dirPath)}/';
  final db = await _openDb();
  final tx = db.transaction(_storeName.toJS, 'readonly');
  final store = tx.objectStore(_storeName);
  final keys = await _awaitRequest<List<String>>(
    store.getAllKeys(),
    (res) {
      if (res == null || res.isUndefinedOrNull) return const [];
      final arr = (res as JSArray<JSAny?>).toDart;
      return [
        for (final item in arr)
          if (item != null && item.typeofEquals('string'))
            (item as JSString).toDart,
      ];
    },
  );
  final names = <String>[];
  for (final key in keys) {
    if (!key.startsWith(prefix)) continue;
    final rest = key.substring(prefix.length);
    if (rest.isEmpty || rest.contains('/')) continue;
    names.add(rest);
  }
  return names;
}

Future<int> offlineWebAvailableStorageBytes() async {
  try {
    final nav = web.window.navigator as JSObject;
    if (!nav.has('storage')) return _fallbackAvailableBytes;
    final storage = nav.getProperty<JSObject?>('storage'.toJS);
    if (storage == null || !storage.has('estimate')) {
      return _fallbackAvailableBytes;
    }
    final promise = storage.callMethod<JSPromise<JSObject>>('estimate'.toJS);
    final estimate = await promise.toDart.timeout(const Duration(seconds: 2));
    final quota = estimate.getProperty<JSNumber?>('quota'.toJS)?.toDartDouble;
    final usage = estimate.getProperty<JSNumber?>('usage'.toJS)?.toDartDouble ?? 0;
    if (quota != null && quota.isFinite && quota > 0) {
      final remaining = (quota - usage).floor();
      return remaining > 0 ? remaining : 0;
    }
  } catch (_) {}
  return _fallbackAvailableBytes;
}
