import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../auth/application/auth_controller.dart';
import '../../../auth/domain/auth_user.dart';
import '../../../auth/domain/user_role.dart';
import '../../../sync/data/offline_medical_store.dart';
import '../../data/trip_recommendations_api.dart';
import '../data/camper_health_profile_repository.dart';
import '../domain/health_profile.dart';

bool _hasCamperRole(AuthUser? user) {
  if (user == null) return false;
  return user.role == UserRole.camper || user.roles.contains(UserRole.camper);
}

class CamperHealthProfileController extends AsyncNotifier<HealthProfile?> {
  bool _isSaving = false;

  bool get isSaving => _isSaving;

  @override
  Future<HealthProfile?> build() async {
    final authUser = ref.watch(authControllerProvider).valueOrNull;
    if (!_hasCamperRole(authUser)) {
      return null;
    }
    return ref.watch(camperHealthProfileRepositoryProvider).getProfile();
  }

  Future<void> refresh() async {
    final authUser = ref.read(authControllerProvider).valueOrNull;
    if (!_hasCamperRole(authUser)) {
      state = const AsyncData(null);
      return;
    }
    state = const AsyncLoading();
    state = await AsyncValue.guard(() => ref.read(camperHealthProfileRepositoryProvider).getProfile());
  }

  Future<bool> save(UpdateHealthProfileInput input, int version) async {
    if (_isSaving) return false;
    final authUser = ref.read(authControllerProvider).valueOrNull;
    if (!_hasCamperRole(authUser)) return false;

    _isSaving = true;

    final result = await AsyncValue.guard(
      () => ref.read(camperHealthProfileRepositoryProvider).updateProfile(input, version),
    );
    state = result;
    _isSaving = false;

    if (result.hasValue) {
      if (!input.isConsentGranted) {
        await ref.read(offlineMedicalStoreProvider).setConsentActive(false);
      }
      ref.invalidate(tripRecommendationsProvider);
    }

    return result.hasValue;
  }

  Future<bool> toggleConsent(bool grant) async {
    if (_isSaving) return false;
    final authUser = ref.read(authControllerProvider).valueOrNull;
    if (!_hasCamperRole(authUser)) return false;

    _isSaving = true;

    final result = await AsyncValue.guard(() {
      if (grant) {
        return ref.read(camperHealthProfileRepositoryProvider).grantConsent();
      } else {
        return ref.read(camperHealthProfileRepositoryProvider).revokeConsent();
      }
    });

    state = result;
    _isSaving = false;

    if (result.hasValue) {
      await ref.read(offlineMedicalStoreProvider).setConsentActive(grant);
      ref.invalidate(tripRecommendationsProvider);
    }
    return result.hasValue;
  }
}

final camperHealthProfileControllerProvider =
    AsyncNotifierProvider<CamperHealthProfileController, HealthProfile?>(
      CamperHealthProfileController.new,
    );
