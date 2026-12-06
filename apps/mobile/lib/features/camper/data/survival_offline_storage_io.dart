import 'dart:io';

import 'package:path_provider/path_provider.dart';

const _packRelativePath = 'survival-offline-knowledge/pack-v1.json';

Future<String?> readOfflineKnowledgePackRaw() async {
  if (Platform.environment.containsKey('FLUTTER_TEST')) return null;
  try {
    final dir = await getApplicationSupportDirectory();
    final file = File('${dir.path}/$_packRelativePath');
    if (!file.existsSync()) return null;
    return file.readAsStringSync();
  } catch (_) {
    return null;
  }
}

Future<void> writeOfflineKnowledgePackRaw(String contents) async {
  final dir = await getApplicationSupportDirectory();
  final target = File('${dir.path}/$_packRelativePath');
  target.parent.createSync(recursive: true);
  final temp = File('${target.path}.tmp');
  temp.writeAsStringSync(contents, flush: true);
  temp.renameSync(target.path);
}
