import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../auth/application/auth_controller.dart';
import '../data/camper_profile_repository.dart';
import '../domain/camper_profile.dart';

class CamperProfileController extends AsyncNotifier<CamperProfile?> {
  bool _isSaving = false;

  bool get isSaving => _isSaving;

  @override
  Future<CamperProfile?> build() async {
    final authUser = ref.watch(authControllerProvider).valueOrNull;
    if (authUser == null) {
      return null;
    }
    return ref.watch(camperProfileRepositoryProvider).getProfile();
  }

  Future<void> refresh() async {
    final authUser = ref.read(authControllerProvider).valueOrNull;
    if (authUser == null) {
      state = const AsyncData(null);
      return;
    }
    state = const AsyncLoading();
    state = await AsyncValue.guard(() => ref.read(camperProfileRepositoryProvider).getProfile());
  }

  Future<bool> save(UpdateCamperProfileInput input) async {
    if (_isSaving) return false;
    final authUser = ref.read(authControllerProvider).valueOrNull;
    if (authUser == null) return false;

    _isSaving = true;

    final result = await AsyncValue.guard(
      () => ref.read(camperProfileRepositoryProvider).updateProfile(input),
    );
    state = result;
    _isSaving = false;

    return result.hasValue;
  }
}

final camperProfileControllerProvider =
    AsyncNotifierProvider<CamperProfileController, CamperProfile?>(
      CamperProfileController.new,
    );
