import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api/api_client.dart';
import 'package:mobile/core/storage/token_storage.dart';
import 'package:mobile/features/auth/application/auth_controller.dart';
import 'package:mobile/features/auth/domain/auth_user.dart';
import 'package:mobile/features/auth/domain/user_role.dart';
import 'package:mobile/features/camper/profile/application/camper_profile_controller.dart';
import 'package:mobile/features/camper/profile/data/camper_profile_repository.dart';
import 'package:mobile/features/camper/profile/domain/camper_profile.dart';

const _userA = AuthUser(
  id: 'user-1',
  fullName: 'Nguyen Van B',
  email: 'camper@example.com',
  role: UserRole.camper,
  roles: [UserRole.camper],
);

const _userB = AuthUser(
  id: 'user-2',
  fullName: 'Le Thi Hoa',
  email: 'hoa@example.com',
  role: UserRole.camper,
  roles: [UserRole.camper],
);

const _profile = CamperProfile(
  id: 'user-1',
  email: 'camper@example.com',
  phone: '+84912345678',
  fullName: 'Nguyen Van B',
  dateOfBirth: '1995-04-12',
  gender: 'male',
  address: 'Da Lat, Lam Dong',
  bio: 'Weekend trekker',
  emergencyContacts: [
    EmergencyContact(
      id: 'contact-1',
      name: 'Tran Thi C',
      relationship: 'mother',
      phone: '+84911111111',
      email: 'mom@example.com',
    ),
  ],
);

const _profileB = CamperProfile(
  id: 'user-2',
  email: 'hoa@example.com',
  phone: '+84933333333',
  fullName: 'Le Thi Hoa',
  dateOfBirth: '',
  gender: 'female',
  address: 'Đà Nẵng',
  bio: '',
  emergencyContacts: [],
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

class _RecordingCamperProfileRepository extends CamperProfileRepository {
  _RecordingCamperProfileRepository(this._currentUserGetter)
    : super(ApiClient(TokenStorage(const FlutterSecureStorage())));

  final AuthUser? Function() _currentUserGetter;
  int getCallCount = 0;
  int updateCallCount = 0;
  UpdateCamperProfileInput? lastInput;

  CamperProfile get _active =>
      _currentUserGetter()?.id == _userB.id ? _profileB : _profile;

  @override
  Future<CamperProfile> getProfile() async {
    getCallCount++;
    return _active;
  }

  @override
  Future<CamperProfile> updateProfile(UpdateCamperProfileInput input) async {
    updateCallCount++;
    lastInput = input;
    final current = _active;
    return CamperProfile(
      id: current.id,
      email: current.email,
      phone: current.phone,
      fullName: input.fullName,
      dateOfBirth: input.dateOfBirth,
      gender: input.gender,
      address: input.address,
      bio: input.bio,
      emergencyContacts: input.emergencyContacts,
    );
  }
}

void main() {
  group('CamperProfileController', () {
    test('loads current profile and emergency-contact data', () async {
      final auth = _FakeAuthController(_userA);
      final repository = _RecordingCamperProfileRepository(() => auth.state.valueOrNull);
      final container = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(() => auth),
          camperProfileRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);

      await container.read(authControllerProvider.future);
      final profile = await container.read(camperProfileControllerProvider.future);

      expect(profile?.fullName, 'Nguyen Van B');
      expect(profile?.emergencyContacts.single.phone, '+84911111111');
      expect(repository.getCallCount, 1);
    });

    test('updates profile through the API contract payload', () async {
      final auth = _FakeAuthController(_userA);
      final repository = _RecordingCamperProfileRepository(() => auth.state.valueOrNull);
      final container = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(() => auth),
          camperProfileRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);
      await container.read(authControllerProvider.future);
      await container.read(camperProfileControllerProvider.future);

      final input = UpdateCamperProfileInput(
        fullName: 'Nguyen Van C',
        dateOfBirth: '1995-04-12',
        gender: 'female',
        address: 'Sa Pa, Lao Cai',
        bio: 'Updated',
        emergencyContacts: const [
          EmergencyContact(name: 'Le Van D', relationship: 'brother', phone: '0922222222'),
        ],
      );

      final success = await container.read(camperProfileControllerProvider.notifier).save(input);

      expect(success, isTrue);
      expect(repository.updateCallCount, 1);
      expect(repository.lastInput?.fullName, 'Nguyen Van C');
      expect(container.read(camperProfileControllerProvider).value?.address, 'Sa Pa, Lao Cai');
    });

    test('a second concurrent save is ignored', () async {
      final auth = _FakeAuthController(_userA);
      final repository = _RecordingCamperProfileRepository(() => auth.state.valueOrNull);
      final container = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(() => auth),
          camperProfileRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);
      await container.read(authControllerProvider.future);
      await container.read(camperProfileControllerProvider.future);

      final input = UpdateCamperProfileInput(
        fullName: 'Nguyen Van C',
        dateOfBirth: '1995-04-12',
        gender: 'male',
        address: 'Sa Pa, Lao Cai',
        bio: '',
        emergencyContacts: const [],
      );

      await Future.wait([
        container.read(camperProfileControllerProvider.notifier).save(input),
        container.read(camperProfileControllerProvider.notifier).save(input),
      ]);

      expect(repository.updateCallCount, 1);
    });

    test('clears emergency contacts on logout and isolates accounts on switch', () async {
      final auth = _FakeAuthController(_userA);
      final repository = _RecordingCamperProfileRepository(() => auth.state.valueOrNull);
      final container = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(() => auth),
          camperProfileRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);

      await container.read(authControllerProvider.future);
      final loadedA = await container.read(camperProfileControllerProvider.future);
      expect(loadedA?.emergencyContacts.single.phone, '+84911111111');

      auth.switchUser(null);
      expect(await container.read(camperProfileControllerProvider.future), isNull);

      auth.switchUser(_userB);
      final loadedB = await container.read(camperProfileControllerProvider.future);
      expect(loadedB?.id, _userB.id);
      expect(loadedB?.emergencyContacts, isEmpty);
    });
  });
}
