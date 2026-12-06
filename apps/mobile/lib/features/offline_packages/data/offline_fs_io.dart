import 'dart:io';
import 'dart:typed_data';

String normalizeOfflinePath(String path) => path;

Future<void> offlineEnsureDir(String dirPath) async {
  await Directory(dirPath).create(recursive: true);
}

Future<bool> offlineFileExists(String path) => File(path).exists();

Future<int> offlineFileLength(String path) => File(path).length();

Future<String?> offlineReadString(String path) async {
  final file = File(path);
  if (!await file.exists()) return null;
  return file.readAsString();
}

Future<void> offlineWriteString(String path, String contents) async {
  final file = File(path);
  await file.parent.create(recursive: true);
  await file.writeAsString(contents, flush: true);
}

Future<void> offlineWriteStringAtomic(
  String targetPath,
  String contents, {
  void Function()? beforePublish,
}) async {
  final target = File(targetPath);
  await target.parent.create(recursive: true);
  final temporary = File('$targetPath.tmp');
  await temporary.writeAsString(contents, flush: true);
  beforePublish?.call();
  if (beforePublish != null) {
    temporary.renameSync(target.path);
  } else {
    await temporary.rename(target.path);
  }
}

Future<Uint8List?> offlineReadBytes(String path, {int? maxBytes}) async {
  final file = File(path);
  if (!await file.exists()) return null;
  if (maxBytes == null) {
    return file.readAsBytes();
  }
  final opened = file.openSync();
  try {
    return opened.readSync(maxBytes);
  } finally {
    opened.closeSync();
  }
}

Future<void> offlineWriteBytes(String path, Uint8List bytes) async {
  final file = File(path);
  await file.parent.create(recursive: true);
  await file.writeAsBytes(bytes, flush: true);
}

Future<void> offlineTouchFile(String path) async {
  final file = File(path);
  await file.parent.create(recursive: true);
  await file.create();
}

Future<void> offlineRenameFile(String fromPath, String toPath) async {
  await File(fromPath).rename(toPath);
}

Future<void> offlineDeleteFile(String path) async {
  final file = File(path);
  if (await file.exists()) await file.delete();
}

Future<void> offlineDeleteDir(String dirPath) async {
  final dir = Directory(dirPath);
  if (await dir.exists()) await dir.delete(recursive: true);
}

Future<List<String>> offlineListFileNames(String dirPath) async {
  final dir = Directory(dirPath);
  if (!await dir.exists()) return const [];
  final names = <String>[];
  await for (final entry in dir.list(followLinks: false)) {
    if (entry is! File) continue;
    names.add(entry.uri.pathSegments.last);
  }
  return names;
}

Future<int> offlineWebAvailableStorageBytes() async => 0;
