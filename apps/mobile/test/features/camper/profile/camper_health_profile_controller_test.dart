import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api/api_client.dart';
import 'package:mobile/core/storage/token_storage.dart';
import 'package:mobile/features/auth/application/auth_controller.dart';
import 'package:mobile/features/auth/domain/auth_user.dart';
import 'package:mobile/features/auth/domain/user_role.dart';
import 'package:mobile/features/camper/profile/application/camper_health_profile_controller.dart';
import 'package:mobile/features/camper/profile/data/camper_health_profile_repository.dart';
import 'package:mobile/features/camper/profile/domain/health_profile.dart';
import 'package:mobile/features/sync/data/offline_medical_store.dart';

const _camperA = AuthUser(
  id: 'user-1',
  fullName: 'Nguyễn Văn An',
  email: 'camper-a@example.com',
  role: UserRole.camper,
  roles: [UserRole.camper],
);

const _camperB = AuthUser(
  id: 'user-2',
  fullName: 'Trần Thị Bình',
  email: 'camper-b@example.com',
  role: UserRole.camper,
  roles: [UserRole.camper],
);

const _porterUser = AuthUser(
  id: 'porter-1',
  fullName: 'Lê Văn Hùng',
  email: 'porter@example.com',
  role: UserRole.porter,
  roles: [UserRole.porter],
);

const _healthProfileA = HealthProfile(
  id: 'hp-123',
  camperId: 'user-1',
  camperName: 'Nguyễn Văn An',
  bloodType: 'O+',
  physicalFitnessLevel: 'INTERMEDIATE',
  dietaryRestrictions: 'Kiêng hải sản',
  emergencyNotes: 'Mang ống hít dự phòng',
  allergies: [
    AllergyItem(id: 'alg-1', name: 'Đậu phộng', severity: 'HIGH', reaction: 'Nổi mẩn'),
  ],
  medicalConditions: [
    MedicalConditionItem(id: 'med-1', name: 'Hen suyễn nhẹ', medication: 'Salbutamol'),
  ],
  consent: HealthSharingConsent(
    isConsentGranted: false,
    allowedRoles: ['HOST', 'PORTER'],
  ),
  accountStatus: 'ACTIVE',
  updatedAt: '2026-08-08T00:00:00.000Z',
  version: 1,
);

const _healthProfileB = HealthProfile(
  id: 'hp-456',
  camperId: 'user-2',
  camperName: 'Trần Thị Bình',
  bloodType: 'A-',
  physicalFitnessLevel: 'BEGINNER',
  dietaryRestrictions: '',
  emergencyNotes: '',
  allergies: [],
  medicalConditions: [],
  consent: HealthSharingConsent(
    isConsentGranted: false,
    allowedRoles: ['HOST', 'PORTER'],
  ),
  accountStatus: 'ACTIVE',
  updatedAt: '2026-08-08T00:00:00.000Z',
  version: 1,
);

class _FakeAuthController extends AuthController {
  _FakeAuthController(this._initial);

  final AuthUser? _initial;

  @override
  Future<AuthUser?> build() async => _initial;

  void switchUser(AuthUser? user) {
    state = AsyncData(user);
  }
}

class _RecordingCamperHealthProfileRepository extends CamperHealthProfileRepository {
  _RecordingCamperHealthProfileRepository(this._currentUserGetter)
      : super(ApiClient(TokenStorage(const FlutterSecureStorage())));

  final AuthUser? Function() _currentUserGetter;
  int getCallCount = 0;
  int updateCallCount = 0;
  int consentCallCount = 0;
  UpdateHealthProfileInput? lastInput;
  int? lastVersion;
  bool? lastConsentGrant;

  HealthProfile get _activeProfile =>
      _currentUserGetter()?.id == _camperB.id ? _healthProfileB : _healthProfileA;

  @override
  Future<HealthProfile> getProfile() async {
    getCallCount++;
    return _activeProfile;
  }

  @override
  Future<HealthProfile> updateProfile(UpdateHealthProfileInput input, int version) async {
    updateCallCount++;
    lastInput = input;
    lastVersion = version;
    final current = _activeProfile;
    return HealthProfile(
      id: current.id,
      camperId: current.camperId,
      camperName: current.camperName,
      bloodType: input.bloodType,
      physicalFitnessLevel: input.physicalFitnessLevel,
      dietaryRestrictions: input.dietaryRestrictions ?? '',
      emergencyNotes: input.emergencyNotes ?? '',
      allergies: input.allergies,
      medicalConditions: input.medicalConditions,
      consent: HealthSharingConsent(
        isConsentGranted: input.isConsentGranted,
        allowedRoles: current.consent.allowedRoles,
      ),
      accountStatus: current.accountStatus,
      updatedAt: DateTime.now().toIso8601String(),
      version: version + 1,
    );
  }

  @override
  Future<HealthProfile> grantConsent() async {
    consentCallCount++;
    lastConsentGrant = true;
    final current = _activeProfile;
    return HealthProfile(
      id: current.id,
      camperId: current.camperId,
      camperName: current.camperName,
      bloodType: current.bloodType,
      physicalFitnessLevel: current.physicalFitnessLevel,
      dietaryRestrictions: current.dietaryRestrictions,
      emergencyNotes: current.emergencyNotes,
      allergies: current.allergies,
      medicalConditions: current.medicalConditions,
      consent: const HealthSharingConsent(
        isConsentGranted: true,
        allowedRoles: ['HOST', 'PORTER'],
      ),
      accountStatus: current.accountStatus,
      updatedAt: DateTime.now().toIso8601String(),
      version: current.version + 1,
    );
  }

  @override
  Future<HealthProfile> revokeConsent() async {
    consentCallCount++;
    lastConsentGrant = false;
    final current = _activeProfile;
    return HealthProfile(
      id: current.id,
      camperId: current.camperId,
      camperName: current.camperName,
      bloodType: current.bloodType,
      physicalFitnessLevel: current.physicalFitnessLevel,
      dietaryRestrictions: current.dietaryRestrictions,
      emergencyNotes: current.emergencyNotes,
      allergies: current.allergies,
      medicalConditions: current.medicalConditions,
      consent: const HealthSharingConsent(
        isConsentGranted: false,
        allowedRoles: ['HOST', 'PORTER'],
      ),
      accountStatus: current.accountStatus,
      updatedAt: DateTime.now().toIso8601String(),
      version: current.version + 1,
    );
  }
}

void main() {
  group('CamperHealthProfileController', () {
    test('loads current health profile and consent settings for camper', () async {
      final auth = _FakeAuthController(_camperA);
      final repository = _RecordingCamperHealthProfileRepository(() => auth.state.valueOrNull);
      final container = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(() => auth),
          camperHealthProfileRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);

      await container.read(authControllerProvider.future);
      final profile = await container.read(camperHealthProfileControllerProvider.future);

      expect(profile?.bloodType, 'O+');
      expect(profile?.allergies.single.name, 'Đậu phộng');
      expect(profile?.consent.isConsentGranted, isFalse);
      expect(repository.getCallCount, 1);
    });

    test('updates health profile fields through update API', () async {
      final auth = _FakeAuthController(_camperA);
      final repository = _RecordingCamperHealthProfileRepository(() => auth.state.valueOrNull);
      final container = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(() => auth),
          camperHealthProfileRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);
      await container.read(authControllerProvider.future);
      await container.read(camperHealthProfileControllerProvider.future);

      final input = UpdateHealthProfileInput(
        bloodType: 'AB-',
        physicalFitnessLevel: 'EXPERT',
        dietaryRestrictions: 'Ăn chay',
        emergencyNotes: 'Không có',
        allergies: const [],
        medicalConditions: const [],
        isConsentGranted: true,
      );

      final success = await container
          .read(camperHealthProfileControllerProvider.notifier)
          .save(input, 1);

      expect(success, isTrue);
      expect(repository.updateCallCount, 1);
      expect(repository.lastInput?.bloodType, 'AB-');
      expect(repository.lastVersion, 1);
      expect(container.read(camperHealthProfileControllerProvider).value?.version, 2);
    });

    test('toggles consent and purges offline medical store on revoke', () async {
      final auth = _FakeAuthController(_camperA);
      final repository = _RecordingCamperHealthProfileRepository(() => auth.state.valueOrNull);
      final container = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(() => auth),
          camperHealthProfileRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);
      await container.read(authControllerProvider.future);
      await container.read(camperHealthProfileControllerProvider.future);

      final medicalStore = container.read(offlineMedicalStoreProvider);
      expect(await medicalStore.isConsentActive(), isFalse);

      final granted = await container
          .read(camperHealthProfileControllerProvider.notifier)
          .toggleConsent(true);
      expect(granted, isTrue);
      expect(await medicalStore.isConsentActive(), isTrue);

      await medicalStore.saveMedicalData({'bloodType': 'O+'});
      expect(await medicalStore.readMedicalData(), isNotNull);

      final revoked = await container
          .read(camperHealthProfileControllerProvider.notifier)
          .toggleConsent(false);
      expect(revoked, isTrue);
      expect(await medicalStore.isConsentActive(), isFalse);
      expect(await medicalStore.readMedicalData(), isNull);
    });

    test('prevents cross-account health data leakage after logout and account switch', () async {
      final auth = _FakeAuthController(_camperA);
      final repository = _RecordingCamperHealthProfileRepository(() => auth.state.valueOrNull);
      final container = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(() => auth),
          camperHealthProfileRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);

      await container.read(authControllerProvider.future);
      final profileA = await container.read(camperHealthProfileControllerProvider.future);
      expect(profileA?.camperId, _camperA.id);
      expect(profileA?.bloodType, 'O+');

      // Logout clears health profile state immediately
      auth.switchUser(null);
      final afterLogout = await container.read(camperHealthProfileControllerProvider.future);
      expect(afterLogout, isNull);

      // Camper B logs in -> never sees Camper A's health data
      auth.switchUser(_camperB);
      final profileB = await container.read(camperHealthProfileControllerProvider.future);
      expect(profileB?.camperId, _camperB.id);
      expect(profileB?.bloodType, 'A-');
      expect(profileB?.allergies, isEmpty);
    });

    test('blocks non-camper role (Porter) from fetching camper health profile', () async {
      final auth = _FakeAuthController(_porterUser);
      final repository = _RecordingCamperHealthProfileRepository(() => auth.state.valueOrNull);
      final container = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(() => auth),
          camperHealthProfileRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);

      await container.read(authControllerProvider.future);
      final profile = await container.read(camperHealthProfileControllerProvider.future);

      expect(profile, isNull);
      expect(repository.getCallCount, 0);
    });
  });

  group('MemoryOfflineMedicalStore fail-closed behavior', () {
    test('defaults to consent inactive and refuses saving or reading until granted', () async {
      final store = MemoryOfflineMedicalStore(ownerUserId: 'user-1');

      expect(await store.isConsentActive(), isFalse);
      await store.saveMedicalData({'bloodType': 'O+'});
      expect(await store.readMedicalData(), isNull);
    });
  });
}
