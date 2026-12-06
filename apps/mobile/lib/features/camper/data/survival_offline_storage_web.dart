import '../../offline_packages/data/offline_fs.dart';

const _packRelativePath = 'survival-offline-knowledge/pack-v1.json';

Future<String?> readOfflineKnowledgePackRaw() async {
  try {
    return await offlineReadString(_packRelativePath);
  } catch (_) {
    return null;
  }
}

Future<void> writeOfflineKnowledgePackRaw(String contents) async {
  await offlineWriteStringAtomic(_packRelativePath, contents);
}
