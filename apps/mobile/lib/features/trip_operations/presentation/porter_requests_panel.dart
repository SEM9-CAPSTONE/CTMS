import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/api/api_exception.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/widgets/ctms_section_card.dart';
import '../../offline_packages/presentation/package_policy_copy.dart';
import '../application/trip_operations_providers.dart';
import '../data/porter_requests_api.dart';

class PorterRequestsPanel extends ConsumerStatefulWidget {
  const PorterRequestsPanel({
    super.key,
    required this.accountId,
    required this.onViewTrip,
  });
  final String accountId;
  final ValueChanged<String> onViewTrip;
  @override
  ConsumerState<PorterRequestsPanel> createState() =>
      _PorterRequestsPanelState();
}

class _PorterRequestsPanelState extends ConsumerState<PorterRequestsPanel> {
  Timer? _timer;
  bool _busy = false;
  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (!_busy && mounted) {
        ref.invalidate(porterTripRequestsProvider(widget.accountId));
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _refresh() async {
    ref.invalidate(porterTripRequestsProvider(widget.accountId));
    try {
      await ref.read(porterTripRequestsProvider(widget.accountId).future);
    } catch (_) {}
  }

  Future<void> _respond(PorterTripRequest request, bool accept) async {
    if (_busy || !request.canRespond) return;
    final account = widget.accountId;
    setState(() => _busy = true);
    try {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(accept ? 'Chấp nhận lời mời?' : 'Từ chối lời mời?'),
          content: Text(
            accept
                ? 'Bạn sẽ tham gia chuyến “${request.title}” với vai trò ${request.role == 'lead' ? 'dẫn đoàn' : 'hỗ trợ'}.'
                : 'Bạn có chắc muốn từ chối tham gia chuyến “${request.title}”?',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Quay lại'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(accept ? 'Chấp nhận' : 'Từ chối'),
            ),
          ],
        ),
      );
      if (confirmed != true ||
          !mounted ||
          ref.read(porterOperationsAccountProvider) != account) {
        return;
      }
      await ref
          .read(porterRequestsApiProvider)
          .respond(account, request.id, accept: accept);
      if (!mounted || ref.read(porterOperationsAccountProvider) != account) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: AppColors.statusSuccess,
          content: Text(
            accept
                ? 'Đã chấp nhận lời mời tham gia chuyến đi.'
                : 'Đã từ chối lời mời.',
          ),
        ),
      );
    } catch (error) {
      if (!mounted || ref.read(porterOperationsAccountProvider) != account) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: AppColors.statusDanger,
          content: Text(_requestError(error)),
        ),
      );
    } finally {
      if (mounted && ref.read(porterOperationsAccountProvider) == account) {
        // Also reconcile ambiguous network errors: the server may have saved the response.
        ref.invalidate(porterTripRequestsProvider(account));
        ref.invalidate(assignedOperationalTripsProvider(account));
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final query = ref.watch(porterTripRequestsProvider(widget.accountId));
    // Never expose cached invitation details after an authorization/read failure.
    final requests = query.hasError ? null : query.valueOrNull;
    return RefreshIndicator(
      onRefresh: _refresh,
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        physics: const AlwaysScrollableScrollPhysics(),
        children: [
          if (requests == null) ...[
            if (query.isLoading)
              const Center(child: CircularProgressIndicator())
            else
              Column(
                children: [
                  Text(_requestError(query.error)),
                  TextButton(onPressed: _refresh, child: const Text('Thử lại')),
                ],
              ),
          ] else if (requests.isEmpty) ...[
            const Icon(
              Icons.mail_outline,
              size: 40,
              color: AppColors.textSecondary,
            ),
            const SizedBox(height: AppSpacing.md),
            const Text(
              'Chưa có lời mời tham gia chuyến đi',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: AppSpacing.sm),
            const Text(
              'Lời mời từ chủ chuyến sẽ xuất hiện tại đây.',
              textAlign: TextAlign.center,
            ),
          ] else ...[
            for (final request
                in [...requests]..sort((a, b) {
                  if (a.canRespond != b.canRespond) {
                    return a.canRespond ? -1 : 1;
                  }
                  return b.expiresAt.compareTo(a.expiresAt);
                })) ...[
              CtmsSectionCard(
                title: request.title,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      request.statusLabel,
                      style: const TextStyle(
                        fontWeight: FontWeight.w600,
                        color: AppColors.brandPrimary,
                      ),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    Text(
                      'Vai trò: ${request.role == 'lead' ? 'Dẫn đoàn' : 'Hỗ trợ'}',
                    ),
                    if (request.trip['startsAt'] case final String value)
                      Text('Khởi hành: ${packageTime(value)}'),
                    if (request.trip['endsAt'] case final String value)
                      Text('Kết thúc: ${packageTime(value)}'),
                    if (request.trip['meetingAt'] case final String value)
                      Text('Tập trung: ${packageTime(value)}'),
                    if (request.note?.trim().isNotEmpty == true)
                      Padding(
                        padding: const EdgeInsets.only(top: AppSpacing.sm),
                        child: Text(request.note!),
                      ),
                    if (request.status == 'pending')
                      Text('Hạn phản hồi: ${packageTime(request.expiresAt)}'),
                    const SizedBox(height: AppSpacing.md),
                    if (request.canRespond)
                      Row(
                        children: [
                          Expanded(
                            child: OutlinedButton(
                              onPressed: _busy
                                  ? null
                                  : () => _respond(request, false),
                              child: const Text('Từ chối'),
                            ),
                          ),
                          const SizedBox(width: AppSpacing.sm),
                          Expanded(
                            child: FilledButton(
                              onPressed: _busy
                                  ? null
                                  : () => _respond(request, true),
                              child: const Text('Chấp nhận'),
                            ),
                          ),
                        ],
                      ),
                    if (request.status == 'accepted')
                      OutlinedButton.icon(
                        onPressed: _busy
                            ? null
                            : () => widget.onViewTrip(request.tripId),
                        icon: const Icon(Icons.event_note_outlined),
                        label: const Text('Xem chuyến đi'),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.md),
            ],
          ],
        ],
      ),
    );
  }
}

String _requestError(Object? error) {
  if (error is ApiException) {
    return switch (error.statusCode) {
      401 => 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
      403 => 'Bạn không có quyền xem hoặc phản hồi lời mời này.',
      404 => 'Lời mời không còn tồn tại. Hãy tải lại danh sách.',
      409 =>
        'Lời mời đã thay đổi, hết hạn hoặc trùng lịch. Hãy kiểm tra lại danh sách.',
      _ => 'Không thể cập nhật lời mời. Kiểm tra kết nối và thử lại.',
    };
  }
  return 'Không thể tải hoặc phản hồi lời mời. Vui lòng thử lại.';
}
