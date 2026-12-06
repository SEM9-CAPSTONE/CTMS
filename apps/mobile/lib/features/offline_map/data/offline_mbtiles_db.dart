import 'dart:typed_data';

import 'offline_mbtiles_db_io.dart'
    if (dart.library.js_interop) 'offline_mbtiles_db_web.dart' as impl;

abstract interface class OfflineMbTilesDatabase {
  Future<bool> quickCheck();
  Future<Map<String, String>> readMetadata();
  Future<int> tileCount();
  Future<Uint8List?> readTile(int zoom, int x, int tmsY);
  Future<void> close();
}

Future<OfflineMbTilesDatabase?> openOfflineMbTilesDatabase(String path) =>
    impl.openOfflineMbTilesDatabase(path);

Future<OfflineMbTilesDatabase> openOfflineMbTilesDatabaseFromBytes(
  Uint8List bytes,
) => impl.openOfflineMbTilesDatabaseFromBytes(bytes);
