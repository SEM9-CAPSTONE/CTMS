import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'survival_model_store.dart';
import 'survival_web_knowledge_pack.dart';

const _webPackStorageKey = 'ctms_survival_web_pack_v1';

/// Web PWA offline preparation handbook backed by browser persistent storage.
///
/// Replaces native `fllama` GGUF inference (impossible reliably in mobile
/// browsers) while preserving the exact `SurvivalLocalModel` contract and
/// `localSafetyPolicyV1` guardrails. Native Android/iOS builds never compile
/// this file.
class SurvivalLocalModel {
  SurvivalLocalModel({required this.enabled, FlutterSecureStorage? storage})
      : _storage = storage ?? const FlutterSecureStorage();

  final bool enabled;
  final FlutterSecureStorage _storage;
  SurvivalWebKnowledgePack? _cachedPack;
  bool _busy = false;

  bool get supported => enabled;

  Future<SurvivalWebKnowledgePack?> _loadStoredPack() async {
    if (_cachedPack != null) return _cachedPack;
    try {
      final raw = await _storage.read(key: _webPackStorageKey);
      if (raw == null || raw.trim().isEmpty) return null;
      final parsed = SurvivalWebKnowledgePack.tryParse(raw);
      if (parsed != null &&
          parsed.id == webSurvivalKnowledgePackId &&
          parsed.version == webSurvivalKnowledgePackVersion) {
        _cachedPack = parsed;
        return parsed;
      }
    } catch (_) {}
    return null;
  }

  Future<bool> latestReady() async {
    if (!supported) return false;
    return await _loadStoredPack() != null;
  }

  Future<void> download(void Function(int) progress) async {
    if (!supported || _busy) throw LocalModelFailure.unavailable;
    _busy = true;
    try {
      const pack = SurvivalWebKnowledgePack();
      final payload = pack.toJsonString();
      final byteLength = utf8.encode(payload).length;
      progress(byteLength ~/ 2);
      await _storage.write(key: _webPackStorageKey, value: payload);
      _cachedPack = pack;
      progress(byteLength);
    } on LocalModelFailure {
      rethrow;
    } catch (_) {
      throw LocalModelFailure.storage;
    } finally {
      _busy = false;
    }
  }

  Future<SurvivalLocalReply> generate(String question) async {
    if (!supported || _busy) throw LocalModelFailure.unavailable;
    _busy = true;
    try {
      final pack = await _loadStoredPack();
      if (pack == null) throw LocalModelFailure.unavailable;
      final observedAt = DateTime.now().toUtc();
      final text = pack.answer(question);
      if (text == null || text.trim().isEmpty) {
        throw LocalModelFailure.inference;
      }
      return (
        text: text.trim(),
        modelId: pack.id,
        modelVersion: pack.version,
        observedAt: observedAt,
        runtimeConfigVersion: webSurvivalKnowledgeRuntimeVersion,
      );
    } on LocalModelFailure {
      rethrow;
    } catch (_) {
      throw LocalModelFailure.inference;
    } finally {
      _busy = false;
    }
  }
}
