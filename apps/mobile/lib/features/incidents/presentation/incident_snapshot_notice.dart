import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../domain/incident_snapshot.dart';

/// Compact advisory next to the existing trip map, including offline state.
class IncidentSnapshotNotice extends StatelessWidget {
  const IncidentSnapshotNotice({super.key, this.snapshot, this.stale = false});
  final TripIncidentSnapshot? snapshot;
  final bool stale;

  @override
  Widget build(BuildContext context) {
    final data = snapshot;
    if (data == null && !stale) return const SizedBox.shrink();
    final incidents = [...?data?.incidents, ...?data?.fieldIncidents];
    final outdated = stale || data?.status != 'CURRENT' || data?.asOf == null;
    final fieldOutdated =
        stale || data?.fieldStatus != 'CURRENT' || data?.fieldAsOf == null;
    return Card(
      child: ExpansionTile(
        leading: const Icon(Icons.warning_amber),
        title: Text(
          incidents.isEmpty
              ? 'Thông tin sự cố chưa đầy đủ'
              : 'Cảnh báo tham khảo · ${incidents.length}',
        ),
        subtitle: Text(
          outdated
              ? 'Chưa có cập nhật mới; không kết luận tuyến an toàn.'
              : 'Thông tin tham khảo; chưa xác nhận an toàn hoặc hiện trạng.',
        ),
        children: [
          if (data?.fieldIncidents.isNotEmpty == true)
            Text(
              fieldOutdated
                  ? 'Khu vực nguy hiểm CTMS: dữ liệu lưu trước đó, cần cập nhật.'
                  : 'Khu vực nguy hiểm CTMS do Admin công bố.',
            ),
          if (data?.asOf != null)
            Text(
              'Tra cứu lúc ${DateFormat('HH:mm · dd/MM/yyyy').format(data!.asOf!.toLocal())}',
            ),
          for (final incident in incidents)
            ListTile(
              title: Text(switch (incident.category) {
                'PHYSICAL' => 'Gián đoạn đường đi',
                'PEDESTRIAN' => 'Hạn chế đi lại',
                'COMMERCIAL' => 'Hạn chế thương mại',
                _ => 'Thông tin sự cố',
              }),
              subtitle: Text(
                [
                  if (incident.verificationStatus == 'ADMIN_VERIFIED')
                    'Khu vực nguy hiểm do Admin công bố; chưa xác nhận đường bị đóng.'
                  else if (incident.verificationStatus == 'OFFICIAL_DECISION')
                    'Quyết định chính thức theo đánh giá hiện có.'
                  else if (incident.verificationStatus == 'OFFICIAL_REVIEW')
                    'Nguồn chính thức; cần xác minh phạm vi áp dụng.'
                  else
                    'Thông tin tham khảo, chưa xác nhận hạn chế.',
                  incident.reason,
                  if (incident.precision == 'UNRESOLVED')
                    'Chưa xác định vị trí.',
                  if (incident.eventDate != null)
                    'Ngày xảy ra: ${incident.eventDate}',
                  if (incident.observedAt != null)
                    'Ngày quan sát: ${DateFormat('dd/MM/yyyy').format(incident.observedAt!.toLocal())}',
                ].join('\n'),
              ),
              trailing: incident.source == null
                  ? null
                  : IconButton(
                      tooltip: 'Xem nguồn tham khảo',
                      onPressed: () async {
                        try {
                          await launchUrl(
                            incident.source!,
                            mode: LaunchMode.externalApplication,
                          );
                        } catch (_) {
                          // Source may not be reachable while offline.
                        }
                      },
                      icon: const Icon(Icons.open_in_new),
                    ),
            ),
        ],
      ),
    );
  }
}
