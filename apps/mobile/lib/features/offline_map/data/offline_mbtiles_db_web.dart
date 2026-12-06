import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

import '../../offline_packages/data/offline_fs.dart';
import 'offline_mbtiles_db.dart';

Future<JSObject>? _sqlJsModuleFuture;

Future<JSObject> _loadSqlJs() {
  return _sqlJsModuleFuture ??= () async {
    final global = globalContext;
    if (!global.has('initSqlJs')) {
      _sqlJsModuleFuture = null;
      throw StateError(
        'Thư viện SQLite WebAssembly (sql.js) chưa được tải.',
      );
    }
    final config = JSObject();
    config.setProperty(
      'locateFile'.toJS,
      ((JSString file) {
        final name = file.toDart;
        final base = web.document.baseURI;
        final resolved = web.URL('vendor/sqljs/$name', base).href;
        return resolved.toJS;
      }).toJS,
    );
    final promise = global.callMethod<JSPromise<JSObject>>(
      'initSqlJs'.toJS,
      config,
    );
    try {
      return await promise.toDart;
    } catch (e) {
      _sqlJsModuleFuture = null;
      rethrow;
    }
  }();
}

class SqlJsMbTilesDatabase implements OfflineMbTilesDatabase {
  SqlJsMbTilesDatabase(this._db);

  final JSObject _db;
  JSObject? _tileStmt;
  bool _closed = false;

  JSArray<JSObject> _exec(String sql) {
    if (_closed) return <JSObject>[].toJS;
    return _db.callMethod<JSArray<JSObject>>('exec'.toJS, sql.toJS);
  }

  @override
  Future<bool> quickCheck() async {
    final results = _exec('PRAGMA quick_check').toDart;
    if (results.isEmpty) return false;
    final values = results.first.getProperty<JSArray<JSArray<JSAny?>>?>('values'.toJS)?.toDart;
    if (values == null || values.isEmpty) return false;
    final firstRow = values.first.toDart;
    if (firstRow.isEmpty) return false;
    final cell = firstRow.first;
    return cell != null && cell.typeofEquals('string') && (cell as JSString).toDart == 'ok';
  }

  @override
  Future<Map<String, String>> readMetadata() async {
    final results = _exec('SELECT name, value FROM metadata').toDart;
    final map = <String, String>{};
    if (results.isEmpty) return map;
    final values = results.first.getProperty<JSArray<JSArray<JSAny?>>?>('values'.toJS)?.toDart;
    if (values == null) return map;
    for (final rowJs in values) {
      final row = rowJs.toDart;
      if (row.length < 2) continue;
      final k = _jsToString(row[0]);
      final v = _jsToString(row[1]);
      if (k != null && v != null) map[k] = v;
    }
    return map;
  }

  @override
  Future<int> tileCount() async {
    final results = _exec('SELECT COUNT(*) AS count FROM tiles').toDart;
    if (results.isEmpty) return 0;
    final values = results.first.getProperty<JSArray<JSArray<JSAny?>>?>('values'.toJS)?.toDart;
    if (values == null || values.isEmpty) return 0;
    final row = values.first.toDart;
    if (row.isEmpty || row.first == null) return 0;
    final cell = row.first!;
    if (cell.typeofEquals('number')) return (cell as JSNumber).toDartInt;
    return int.tryParse(_jsToString(cell) ?? '') ?? 0;
  }

  @override
  Future<Uint8List?> readTile(int zoom, int x, int tmsY) async {
    if (_closed) return null;
    try {
      final stmt = _tileStmt ??= _db.callMethod<JSObject>(
        'prepare'.toJS,
        'SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ? LIMIT 1'
            .toJS,
      );
      stmt.callMethod<JSAny?>(
        'bind'.toJS,
        <JSAny?>[zoom.toJS, x.toJS, tmsY.toJS].toJS,
      );
      try {
        final hasRow = stmt.callMethod<JSBoolean>('step'.toJS).toDart;
        if (!hasRow) return null;
        final row = stmt.callMethod<JSArray<JSAny?>>('get'.toJS).toDart;
        if (row.isEmpty) return null;
        final cell = row.first;
        if (cell == null || cell.isUndefinedOrNull) return null;
        final obj = cell as JSObject;
        if (obj.instanceOfString('Uint8Array')) {
          return Uint8List.fromList((obj as JSUint8Array).toDart);
        }
        return null;
      } finally {
        stmt.callMethod<JSAny?>('reset'.toJS);
      }
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    try {
      _tileStmt?.callMethod<JSAny?>('free'.toJS);
    } catch (_) {}
    _tileStmt = null;
    try {
      _db.callMethod<JSAny?>('close'.toJS);
    } catch (_) {}
  }

  String? _jsToString(JSAny? value) {
    if (value == null || value.isUndefinedOrNull) return null;
    if (value.typeofEquals('string')) return (value as JSString).toDart;
    if (value.typeofEquals('number')) return (value as JSNumber).toDartDouble.toString();
    if (value.typeofEquals('boolean')) return (value as JSBoolean).toDart.toString();
    return null;
  }
}

Future<OfflineMbTilesDatabase?> openOfflineMbTilesDatabase(String path) async {
  final bytes = await offlineReadBytes(path);
  if (bytes == null || bytes.isEmpty) return null;
  return openOfflineMbTilesDatabaseFromBytes(bytes);
}

Future<OfflineMbTilesDatabase> openOfflineMbTilesDatabaseFromBytes(
  Uint8List bytes,
) async {
  final sqlJs = await _loadSqlJs();
  final databaseCtor = sqlJs.getProperty<JSFunction>('Database'.toJS);
  final db = databaseCtor.callAsConstructor<JSObject>(
    Uint8List.fromList(bytes).toJS,
  );
  return SqlJsMbTilesDatabase(db);
}
