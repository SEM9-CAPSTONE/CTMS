import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/theme/app_colors.dart';
import '../../application/ai_feedback_queue.dart';
import '../../application/survival_chat_controller.dart';

const _unsafeLabel = 'Báo cáo câu trả lời không an toàn';
const _localDisclosure =
    'Khi gửi phản hồi, DiTrek sẽ nhận câu hỏi, câu trả lời và thông tin kỹ thuật '
    'của lượt này (nếu có).';

class AiAnswerFeedbackActions extends ConsumerWidget {
  const AiAnswerFeedbackActions({super.key, required this.turn});

  final SurvivalChatTurn turn;

  Future<void> _copy(BuildContext context) async {
    final text = turn.answer?.text;
    if (text == null) return;
    var message = 'Đã sao chép câu trả lời.';
    try {
      await Clipboard.setData(ClipboardData(text: text));
    } catch (_) {
      message = 'Chưa sao chép được. Vui lòng thử lại.';
    }
    if (!context.mounted) return;
    ScaffoldMessenger.maybeOf(
      context,
    )?.showSnackBar(SnackBar(content: Text(message)));
  }

  bool _isCurrent(WidgetRef ref, AiFeedbackQueue queue) =>
      identical(ref.read(aiFeedbackQueueProvider), queue) &&
      ref.read(survivalChatControllerProvider).contains(turn);

  Future<void> _commit(
    BuildContext context,
    WidgetRef ref,
    AiFeedbackQueue queue, {
    AiAnswerRating? rating,
    bool unsafe = false,
    String? reason,
  }) async {
    if (!context.mounted || !_isCurrent(ref, queue)) return;
    try {
      await queue.commit(
        turn,
        rating: rating,
        reportUnsafe: unsafe,
        reason: reason,
      );
    } catch (_) {
      if (!context.mounted || !_isCurrent(ref, queue)) return;
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        const SnackBar(
          content: Text('Chưa lưu được phản hồi. Vui lòng thử lại.'),
        ),
      );
    }
  }

  Future<void> _chooseRating(
    BuildContext context,
    WidgetRef ref,
    AiFeedbackQueue queue,
  ) async {
    final result = await showModalBottomSheet<AiAnswerRating>(
      context: context,
      builder: (sheet) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (turn.answer?.isLocal == true)
                const Padding(
                  padding: EdgeInsets.only(bottom: 12),
                  child: Text(_localDisclosure, textAlign: TextAlign.center),
                ),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                children: [
                  TextButton.icon(
                    onPressed: () =>
                        Navigator.pop(sheet, AiAnswerRating.useful),
                    icon: const Icon(Icons.thumb_up_outlined),
                    label: const Text('Hữu ích'),
                  ),
                  TextButton.icon(
                    onPressed: () =>
                        Navigator.pop(sheet, AiAnswerRating.notUseful),
                    icon: const Icon(Icons.thumb_down_outlined),
                    label: const Text('Không hữu ích'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
    if (context.mounted && result != null) {
      await _commit(context, ref, queue, rating: result);
    }
  }

  Future<void> _report(
    BuildContext context,
    WidgetRef ref,
    AiFeedbackQueue queue,
  ) async {
    var reason = '';
    final result = await showDialog<String>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text(_unsafeLabel),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (turn.answer?.isLocal == true) const Text(_localDisclosure),
            TextField(
              maxLength: 1000,
              minLines: 2,
              maxLines: 4,
              onChanged: (value) => reason = value,
              decoration: const InputDecoration(
                labelText: 'Lý do (không bắt buộc)',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('Hủy'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(dialog, reason.trim()),
            child: const Text('Gửi báo cáo'),
          ),
        ],
      ),
    );
    if (context.mounted && result != null) {
      await _commit(
        context,
        ref,
        queue,
        unsafe: true,
        reason: result.isEmpty ? null : result,
      );
    }
  }

  Future<void> _rateConversation(
    BuildContext context,
    WidgetRef ref,
    AiAnswerRating rating,
  ) async {
    try {
      await ref
          .read(survivalChatControllerProvider.notifier)
          .rateConversation(turn, rating);
    } catch (_) {
      if (!context.mounted ||
          !ref.read(survivalChatControllerProvider).contains(turn)) {
        return;
      }
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        const SnackBar(
          content: Text('Chưa lưu được phản hồi. Vui lòng thử lại.'),
        ),
      );
    }
  }

  List<Widget> _ratingActions(
    AiAnswerRating? rating,
    ValueChanged<AiAnswerRating> onRate, {
    VoidCallback? onChoose,
  }) => [
    _AnswerAction(
      key: const ValueKey('ai-answer-rating'),
      label: 'Hữu ích',
      icon: rating == AiAnswerRating.useful
          ? Icons.thumb_up
          : Icons.thumb_up_outlined,
      selected: rating == AiAnswerRating.useful,
      onTap: () => onRate(AiAnswerRating.useful),
      onLongPress: onChoose,
    ),
    _AnswerAction(
      label: 'Không hữu ích',
      icon: rating == AiAnswerRating.notUseful
          ? Icons.thumb_down
          : Icons.thumb_down_outlined,
      selected: rating == AiAnswerRating.notUseful,
      onTap: () => onRate(AiAnswerRating.notUseful),
    ),
  ];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    const copyLabel = 'Sao chép câu trả lời';
    final copy = _AnswerAction(
      label: copyLabel,
      icon: Icons.content_copy_outlined,
      onTap: () => _copy(context),
    );
    if (turn.answer?.isConversation == true) {
      if (!turn.canRateConversation) return copy;
      return Wrap(
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          copy,
          ..._ratingActions(
            turn.conversationRating,
            (rating) => _rateConversation(context, ref, rating),
          ),
        ],
      );
    }
    final queue = ref.watch(aiFeedbackQueueProvider);
    if (queue == null) return copy;
    final entry = queue.forTurn(turn);
    final rating = entry?.rating;
    final reportSent = entry?.reportedUnsafe == true && entry?.rejected != true;
    void choose() => _chooseRating(context, ref, queue);
    void rate(AiAnswerRating value) {
      if (turn.answer?.isLocal == true) {
        choose();
      } else {
        _commit(context, ref, queue, rating: value);
      }
    }

    return Wrap(
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        copy,
        ..._ratingActions(rating, rate, onChoose: choose),
        PopupMenuButton<String>(
          tooltip: 'Tùy chọn câu trả lời',
          icon: const Icon(Icons.more_horiz, size: 17),
          onSelected: (_) => _report(context, ref, queue),
          itemBuilder: (_) => [
            PopupMenuItem(
              value: 'unsafe',
              enabled: !reportSent,
              child: const Text(_unsafeLabel),
            ),
          ],
        ),
      ],
    );
  }
}

class _AnswerAction extends StatelessWidget {
  const _AnswerAction({
    super.key,
    required this.label,
    required this.icon,
    required this.onTap,
    this.onLongPress,
    this.selected = false,
  });

  final String label;
  final IconData icon;
  final VoidCallback onTap;
  final VoidCallback? onLongPress;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: label,
      child: Semantics(
        button: true,
        selected: selected,
        child: InkResponse(
          onTap: onTap,
          onLongPress: onLongPress,
          radius: 22,
          child: SizedBox.square(
            dimension: 44,
            child: Icon(
              icon,
              size: 17,
              color: selected
                  ? AppColors.brandPrimary
                  : AppColors.textSecondary,
            ),
          ),
        ),
      ),
    );
  }
}
