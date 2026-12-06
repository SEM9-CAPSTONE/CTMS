import 'dart:io';
import 'dart:typed_data';

import 'package:sqflite/sqflite.dart';

import 'offline_mbtiles_db.dart';

class SqfliteMbTilesDatabase implements OfflineMbTilesDatabase {
  SqfliteMbTilesDatabase(this.database);

  final Database database;

  @override
  Future<bool> quickCheck() async {
    final check = await database.rawQuery('PRAGMA quick_check');
    return check.isNotEmpty && check.first.values.first == 'ok';
  }

  @override
  Future<Map<String, String>> readMetadata() async {
    final rows = await database.rawQuery('SELECT name, value FROM metadata');
    return {
      for (final row in rows)
        row['name'].toString(): row['value'].toString(),
    };
  }

  @override
  Future<int> tileCount() async {
    final rows = await database.rawQuery('SELECT COUNT(*) AS count FROM tiles');
    if (rows.isEmpty) return 0;
    final count = rows.first['count'];
    return count is int ? count : int.tryParse(count.toString()) ?? 0;
  }

  @override
  Future<Uint8List?> readTile(int zoom, int x, int tmsY) async {
    final rows = await database.rawQuery(
      'SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ? LIMIT 1',
      [zoom, x, tmsY],
    );
    if (rows.isNotEmpty && rows.first['tile_data'] != null) {
      return rows.first['tile_data'] as Uint8List;
    }
    return null;
  }

  @override
  Future<void> close() => database.close();
}

Future<OfflineMbTilesDatabase?> openOfflineMbTilesDatabase(String path) async {
  final file = File(path);
  if (!await file.exists()) return null;
  final db = await openDatabase(
    path,
    readOnly: true,
    singleInstance: false,
  );
  return SqfliteMbTilesDatabase(db);
}

Future<OfflineMbTilesDatabase> openOfflineMbTilesDatabaseFromBytes(
  Uint8List bytes,
) {
  throw UnsupportedError('Use file path on native platforms.');
}
