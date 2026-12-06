import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';
import 'package:web/web.dart' as web;

import '../../../../core/theme/app_colors.dart';
import '../../../../core/theme/app_typography.dart';

const _gsiScriptUrl = 'https://accounts.google.com/gsi/client';
Future<JSObject>? _gsiLoader;
int _nextViewFactoryId = 0;

JSObject? _readGoogleAccountsId() {
  final google = (web.window as JSObject)['google'];
  if (google == null || !google.isA<JSObject>()) return null;
  final accounts = (google as JSObject)['accounts'];
  if (accounts == null || !accounts.isA<JSObject>()) return null;
  final id = (accounts as JSObject)['id'];
  if (id == null || !id.isA<JSObject>()) return null;
  return id as JSObject;
}

Future<JSObject> _loadGoogleIdentity() {
  final existing = _readGoogleAccountsId();
  if (existing != null) return Future.value(existing);
  final pending = _gsiLoader;
  if (pending != null) return pending;

  final completer = Completer<JSObject>();
  final future = completer.future;
  _gsiLoader = future;

  void finishSuccess() {
    if (completer.isCompleted) return;
    final api = _readGoogleAccountsId();
    if (api != null) {
      completer.complete(api);
    } else {
      _gsiLoader = null;
      completer.completeError(
        StateError('Google Identity Services unavailable'),
      );
    }
  }

  void finishError() {
    if (completer.isCompleted) return;
    _gsiLoader = null;
    completer.completeError(
      StateError('Google Identity Services failed to load'),
    );
  }

  final existingTag = web.document.querySelector(
    'script[src="$_gsiScriptUrl"]',
  );
  if (existingTag != null) {
    existingTag.addEventListener(
      'load',
      ((web.Event _) => finishSuccess()).toJS,
    );
    existingTag.addEventListener(
      'error',
      ((web.Event _) => finishError()).toJS,
    );
    Future<void>.delayed(const Duration(milliseconds: 50), () {
      if (!completer.isCompleted && _readGoogleAccountsId() != null) {
        finishSuccess();
      }
    });
    return future;
  }

  final script = web.document.createElement('script') as web.HTMLScriptElement;
  script.src = _gsiScriptUrl;
  script.async = true;
  script.defer = true;
  script.addEventListener('load', ((web.Event _) => finishSuccess()).toJS);
  script.addEventListener('error', ((web.Event _) => finishError()).toJS);
  web.document.head?.appendChild(script);
  return future;
}

/// Web-only Google Identity Services (GIS) sign-in button for the Mobile PWA.
/// Renders Google's official button in popup mode and delivers the JWT ID token
/// to [onCredential] for `POST /auth/google`.
class GoogleWebSignInButton extends StatefulWidget {
  const GoogleWebSignInButton({
    super.key,
    required this.clientId,
    required this.onCredential,
    this.disabled = false,
  });

  final String clientId;
  final ValueChanged<String> onCredential;
  final bool disabled;

  @override
  State<GoogleWebSignInButton> createState() => _GoogleWebSignInButtonState();
}

class _GoogleWebSignInButtonState extends State<GoogleWebSignInButton> {
  late final String _viewType;
  web.HTMLDivElement? _container;
  bool _disposed = false;
  bool _failed = false;
  int _lastWidth = 320;

  @override
  void initState() {
    super.initState();
    _viewType = 'ctms-google-web-signin-${_nextViewFactoryId++}';
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (int _) {
      final host = web.document.createElement('div') as web.HTMLDivElement;
      host.style.width = '100%';
      host.style.height = '100%';
      host.style.display = 'flex';
      host.style.alignItems = 'center';
      host.style.justifyContent = 'center';
      host.style.overflow = 'hidden';
      _container = host;
      unawaited(_renderButtonInto(host, _lastWidth));
      return host;
    });
  }

  @override
  void didUpdateWidget(covariant GoogleWebSignInButton oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.clientId != widget.clientId && _container != null) {
      unawaited(_renderButtonInto(_container!, _lastWidth));
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _container = null;
    super.dispose();
  }

  Future<void> _renderButtonInto(web.HTMLDivElement container, int width) async {
    final clientId = widget.clientId.trim();
    if (clientId.isEmpty) return;
    try {
      final idApi = await _loadGoogleIdentity();
      if (_disposed || _container != container) return;

      final initConfig = JSObject();
      initConfig['client_id'] = clientId.toJS;
      initConfig['ux_mode'] = 'popup'.toJS;
      initConfig['callback'] = ((JSAny? response) {
        if (_disposed || widget.disabled) return;
        if (response == null || !response.isA<JSObject>()) return;
        final cred = (response as JSObject)['credential'];
        if (cred != null && cred.isA<JSString>()) {
          final token = (cred as JSString).toDart.trim();
          if (token.isNotEmpty) {
            widget.onCredential(token);
          }
        }
      }).toJS;
      idApi.callMethod<JSAny?>('initialize'.toJS, initConfig);

      container.textContent = '';
      final buttonConfig = JSObject();
      buttonConfig['type'] = 'standard'.toJS;
      buttonConfig['theme'] = 'outline'.toJS;
      buttonConfig['size'] = 'large'.toJS;
      buttonConfig['text'] = 'signin_with'.toJS;
      buttonConfig['shape'] = 'rectangular'.toJS;
      buttonConfig['logo_alignment'] = 'left'.toJS;
      buttonConfig['locale'] = 'vi'.toJS;
      buttonConfig['width'] = width.toJS;
      idApi.callMethod<JSAny?>('renderButton'.toJS, container, buttonConfig);

      if (_failed && mounted) {
        setState(() => _failed = false);
      }
    } catch (_) {
      if (!_disposed && mounted) {
        setState(() => _failed = true);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_failed) {
      return Text(
        'Không tải được nút đăng nhập Google. Vui lòng kiểm tra kết nối mạng hoặc đăng nhập bằng email/số điện thoại.',
        style: AppTypography.caption.copyWith(color: AppColors.textMuted),
        textAlign: TextAlign.center,
      );
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        final nextWidth = constraints.maxWidth.isFinite
            ? constraints.maxWidth.floor().clamp(200, 400)
            : 320;
        if (nextWidth != _lastWidth) {
          _lastWidth = nextWidth;
          final container = _container;
          if (container != null) {
            unawaited(_renderButtonInto(container, nextWidth));
          }
        }
        return SizedBox(
          height: 44,
          child: IgnorePointer(
            ignoring: widget.disabled,
            child: Opacity(
              opacity: widget.disabled ? 0.6 : 1,
              child: HtmlElementView(viewType: _viewType),
            ),
          ),
        );
      },
    );
  }
}
