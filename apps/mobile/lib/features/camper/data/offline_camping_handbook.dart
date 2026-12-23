import 'survival_local_policy_v1.dart';
import 'survival_web_knowledge_pack.dart';

const campingHandbookId = 'ctms-camping-handbook';
const campingHandbookVersion = '1.1.0';
const campingHandbookRuntime = 'ctms-069-camping-handbook-v1';

RegExp _topic(String pattern) => RegExp('\\b(?:$pattern)\\b');

final _incident = _topic(
  'cap cuu|so cuu|cuu ho|bi thuong|chan thuong|chay mau|vet thuong|'
  'phong rop|rop (?:got )?chan|mun nuoc|bong nuoc|bi bong|bong lua|bong gan|bi nga|bi te|'
  'ngo doc|kho tho|khong tho|ngat|bat tinh|di ung|chong mat|choang|lo mo|'
  'non mua|tieu chay|dau bung|dau nguc|mau|run ray|ret run|lanh run|ha than nhiet|'
  'bi can|ran (?:[a-z]+ ){0,3}can|ong (?:dot|chich|cham|vo ve|dat)|chuot rut|vop be|bi lac|tach doan|mat tich|chay rung|chay leu|leu chay|'
  'dang chay|ro ri|mui gas|lu quet|nuoc dang|sat lo|sam set|set danh|'
  'tieng sam|nghe sam|sam ren|giong bao|canh bao|du bao|thoi tiet|hien tai|hom nay|'
  'toa do|gps|checkpoint|sos|emergency|injury|bleeding|blisters?',
);

final _guides = <RegExp, String>{
  _topic(
    '(?:qua|vuot|loi|bang ngang) (?:con |dong )?(?:suoi|song).{0,28}(?:xiet|xoay|manh|cuon|sau)|'
    '(?:suoi|song|dong nuoc) (?:chay )?(?:xiet|manh|cuon).{0,28}(?:vuot|qua|loi)',
  ): 'Dừng lại trên bờ vững và lùi xa mép nước. Đừng cố lội qua dòng chảy xiết, kể cả khi có dây hoặc gậy.\n'
      '• Cùng cả nhóm quay lại đường đã biết hoặc tìm cầu trên tuyến được phép. Nếu phải chờ, chọn chỗ cao, cách xa lòng suối. Chỉ đi tiếp khi có đường qua an toàn.\n'
      '• Khi chuẩn bị lộ trình, đánh dấu cầu và đường quay lại trên bản đồ.\n'
      'Tham khảo NPS – Safe River Crossings.',
  _topic(
    'suong mu (?:day|che|kin)|(?:di bo|leo nui|trekking|duong mon|deo).{0,32}(?:suong mu|tam nhin kem)|'
    '(?:sap toi|troi toi|het anh sang|toi troi).{0,40}(?:toi noi|chua den|cam trai|ha trai|duong mon)|'
    '(?:chua den|chua toi).{0,30}(?:sap toi|troi toi|toi troi)',
  ): 'Dừng cả nhóm ở chỗ an toàn khi không còn nhìn rõ đường. Kiểm tra quân số, giữ ấm và lấy đèn, bản đồ, la bàn ra.\n'
      '• Chỉ quay lại theo đường đã biết nếu nhìn rõ và còn đủ thời gian. Đừng tách nhóm hay đi tắt để kịp giờ.\n'
      '• Nếu không xác định được đường đi, ở yên nơi an toàn, dùng đồ che mưa gió và gọi trợ giúp khi có thể. Mô tả cho người hỗ trợ nơi bạn đang ở.\n'
      'Tham khảo NPS – Hike Smart và Yosemite Hiking Safety.',
  _topic(
    '(?:mang|chuan bi|chon) (?:do an|thuc pham|luong thuc).{0,40}(?:trekking|di rung|leo nui|dai ngay)|'
    '(?:trekking|di rung|leo nui).{0,30}(?:mang|chuan bi) (?:do an|thuc pham|luong thuc)',
  ): 'Chuẩn bị từng phần ăn theo ngày, tính cả bữa chính, bữa phụ và một ngày dự phòng không cần nấu.\n'
      '• Chọn đồ nhẹ, quen ăn và để được ở nhiệt độ thường như yến mạch ăn liền, bánh mì khô, trái cây sấy và các loại hạt nếu bạn ăn được.\n'
      '• Tính cả nước và nhiên liệu cho món cần nấu. Để đồ ăn nhẹ ở ngăn dễ lấy của ba lô. Cất kín đồ ăn và mang rác ra khỏi rừng.\n'
      'Tham khảo NPS – About Hiking Safety và Trip Planning Guide.',
  _topic(
    '(?:quay (?:dau|lai|ve)|dung hanh trinh).{0,38}(?:dinh|leo|nui|rung|trekking)|'
    '(?:leo nui|len dinh|trekking).{0,32}(?:quay (?:dau|lai|ve)|dung hanh trinh)',
  ): 'Quay lại khi đến giờ quay đầu đã thống nhất, kể cả khi đỉnh còn rất gần. Tính đủ thời gian xuống núi trước khi trời tối.\n'
      '• Dừng sớm hơn nếu đường khó đi, tầm nhìn giảm, cả nhóm không còn đủ sức, nước hoặc ánh sáng để trở về. Đừng để ai quay về một mình.\n'
      '• Khi chuẩn bị, đánh dấu đường về và điểm dừng trên bản đồ. Nếu đã mất phương hướng, đừng dò đường trong điều kiện nguy hiểm.\n'
      'Tham khảo NPS – Hike Smart.',
  _topic(
    'bep.{0,32}(?:trong|gan|duoi|sat) leu|nau (?:an|nuoc).{0,24}trong leu|'
    'trong leu.{0,30}(?:bep|nau an|dot than)',
  ): 'Không dùng bếp gas, bếp than hay bếp đốt nhiên liệu trong lều, kể cả khi mở cửa. Khí CO không màu, không mùi có thể tích tụ, ngoài ra còn có nguy cơ cháy.\n'
      '• Đặt bếp ngoài trời trên nền vững, thoáng, cách xa lều và vật dễ cháy. Chỉ dùng bếp tại nơi cho phép.\n'
      'Tham khảo: CPSC – Portable Heaters & Camping Equipment; NPS – Cooking in Camp.',
  _topic(
    '(?:neo|chang|chong gio cho|dong coc) leu|(?:dung leu|ha trai).{0,42}(?:gio manh|nen da|toan da|dong coc)|'
    '(?:coc leu|dong coc).{0,24}(?:dat cung|da|gio)',
  ): 'Chọn chỗ khuất gió, tránh cành khô phía trên. Cả lều tự đứng cũng cần được neo.\n'
      '• Cố định các góc và dây chằng vào đúng điểm neo theo hướng dẫn của mẫu lều, căng đều rồi kiểm tra lại.\n'
      '• Đừng cố đóng cọc xuyên đá. Nếu không có điểm neo phù hợp hoặc gió quá mạnh, chọn bãi khác an toàn hơn.\n'
      'Tham khảo: MSR – Tents and Shelters.',
  _topic(
    '(?:leu|tang leu).{0,38}(?:ngam nuoc|mua|chong tham|bi dot|tham nuoc)|'
    '(?:chong tham|che mua|trai bat|lot day) (?:cho )?leu',
  ): 'Dựng lều trên nền thoát nước, tránh chỗ trũng và rãnh nước.\n'
      '• Gấp mép tấm lót gọn dưới đáy lều để nước mưa không chảy vào giữa hai lớp.\n'
      '• Lắp tấm phủ mưa đúng chiều, căng dây đều để nước không đọng trên mái. Kiểm tra đường may và lớp chống thấm trước khi đi.\n'
      'Tham khảo: NPS – Finding and Setting Up a Campsite; MSR – Tents and Shelters.',
  _topic(
    'chon (?:cho|noi|diem|bai|dia diem) (?:dung leu|ha trai|cam trai)|'
    '(?:cam trai|dung leu|ha trai) (?:o dau|cho nao|(?:o |ngay |sat |gan )?(?:bo suoi|gan suoi|sat suoi|canh suoi|gan song|canh song))',
  ): 'Không dựng lều sát bờ suối, trên bãi bồi hay trong lòng suối khô. Ưu tiên bãi được phép, có sẵn, bằng phẳng, cao ráo và thoát nước.\n'
      '• Khi tự chọn bãi, nên cách nguồn nước ít nhất khoảng 60 m để bảo vệ bờ suối; khoảng cách này không bảo đảm tránh được lũ.\n'
      '• Tránh cành cây mục, chân vách đá và khu nấu ăn. Tuân theo quy định tại chỗ.\n'
      'Tham khảo: NPS – Finding and Setting Up a Campsite; Leave No Trace.',
  _topic(
    '(?:dap|tat|dot|nhom|nhen|canh) (?:tat )?lua trai|'
    'lua trai.{0,24}(?:di ngu|qua dem|duoc phep|dap tat)',
  ): 'Không phải bãi nào cũng cho đốt lửa trại. Hỏi ban quản lý trước, chỉ dùng khu đốt lửa được phép, tránh xa lều. Không nhóm khi có lệnh cấm, trời khô hoặc gió mạnh.\n'
      '• Chuẩn bị sẵn nước và luôn có người trông lửa. Trước khi ngủ hay rời trại, tưới đẫm cả than, đảo tro rồi tưới lại đến khi nguội hẳn.\n'
      '• Đừng chỉ phủ đất hoặc cát vì than có thể còn âm ỉ.\n'
      'Tham khảo: NPS – Campfires.',
  _topic(
    '(?:bao quan|mang|giu lanh).{0,24}(?:thit tuoi|thit song|thuc pham tuoi)|'
    '(?:thit tuoi|thit song|thuc pham tuoi).{0,32}(?:giu lanh|bao quan|tu lanh)',
  ): 'Không mang thịt tươi đi cắm trại nếu không giữ lạnh liên tục được. Thay bằng đồ hộp chưa mở hoặc thực phẩm khô bảo quản được ở nhiệt độ thường.\n'
      '• Nếu có thùng cách nhiệt, chuẩn bị đủ đá hoặc túi gel lạnh và nhiệt kế để giữ thịt ở 4 °C trở xuống. Đóng gói kín, tách khỏi đồ ăn sẵn.\n'
      'Tham khảo: USDA FSIS – How can I keep food safe while engaging in outdoor activities?',
  _topic(
    '(?:cat|de|giu|bao quan) (?:giu )?(?:do an|thuc an|thuc pham).{0,45}(?:leu|thu rung|dong vat|cam trai|qua dem)|'
    '(?:do an|thuc an|thuc pham).{0,20}(?:trong leu|thu hut thu rung)',
  ): 'Không để đồ ăn, kể cả thức ăn thừa, trong lều ngủ qua đêm.\n'
      '• Dọn sạch vụn thức ăn. Cất đồ ăn, đồ có mùi và rác trong tủ hoặc thùng chống động vật theo quy định của bãi, xa chỗ ngủ.\n'
      '• Không cho thú ăn, không chôn thức ăn thừa. Mang rác ra khỏi rừng.\n'
      'Tham khảo: NPS – Camping Safely: During Your Stay.',
  _topic(
    '(?:di ve sinh|nha ve sinh|xu ly phan).{0,34}(?:cam trai|trong rung|di rung|trekking)|'
    '(?:cam trai|trong rung|di rung|trekking).{0,34}(?:di ve sinh|nha ve sinh)',
  ): 'Dùng nhà vệ sinh nếu có. Nếu không, chuẩn bị túi chuyên dụng để mang chất thải ra ngoài, nhất là nơi cấm chôn hoặc không thể đào.\n'
      '• Chỉ khi được phép, chọn đất phù hợp cách nguồn nước, trại và đường mòn ít nhất khoảng 60 m. Đào hố sâu 15–20 cm rồi lấp kín sau khi dùng.\n'
      '• Mang giấy và đồ vệ sinh đã dùng ra ngoài trong túi kín. Rửa tay sạch.\n'
      'Tham khảo: NPS – Dispose of Waste Properly.',
  _topic(
    '(?:phong|tranh|chong|ngan) (?:tranh )?muoi.{0,32}(?:ngu|leu|cam trai)|'
    '(?:leu|cam trai).{0,32}(?:phong|tranh|chong) muoi',
  ): 'Kiểm tra và vá lưới chống muỗi của lều, đóng kín cửa lưới sau mỗi lần ra vào.\n'
      '• Nếu chỗ ngủ không có lưới kín, dùng màn không rách, giắt mép dưới đệm và tránh để da áp sát màn. Để màn xa nguồn lửa.\n'
      'Tham khảo: CDC – About Mosquito Nets.',
  _topic(
    '(?:nhom|doan|dong doi|ban dong hanh).{0,30}di cham|giu doi hinh khi (?:di rung|trekking|leo nui)',
  ): 'Đặt người đi chậm gần đầu đoàn và để cả nhóm theo nhịp của họ. Không để ai phải đi một mình phía sau.\n'
      '• Khi chuẩn bị hành trình, thống nhất người chốt đoàn, các điểm nghỉ và giờ quay về. Dừng kiểm tra đủ người ở ngã rẽ, rút ngắn lộ trình nếu cần.\n'
      'Tham khảo: NPS – Hike Smart; Outdoor Emergency Plan.',
  _topic(
    '(?:xuong doc|xuong nui).{0,30}(?:tron|khoi nga|chong truot|buoc chan)|(?:di|buoc).{0,12}doc tron',
  ): 'Tránh dốc trơn nếu có đường an toàn hơn. Nếu không có chỗ đặt chân vững, đừng cố xuống.\n'
      '• Đi chậm, bước ngắn và thử độ bám trước khi chuyển trọng lượng. Không chạy hoặc cắt ngang khúc cua. Mang giày có đế bám và giữ tay rảnh để thăng bằng.\n'
      'Tham khảo: NPS – Hike Smart; Tailgate Safety Series.',
  _topic(
    '(?:dep|sandal).{0,24}(?:doc da|leo nui|trekking|duong da)|(?:doc da|leo nui).{0,24}(?:dep|sandal)',
  ): 'Trên dốc đá, ưu tiên giày đi bộ đường dài ôm chắc gót, bảo vệ mũi chân và có đế bám tốt thay vì dép hở mũi.\n'
      '• Thử với tất sẽ mang khi đi, kiểm tra ngón chân không đập vào mũi giày khi xuống dốc. Đi thử vài quãng ngắn trước chuyến dài.\n'
      'Tham khảo: NPS – Hiking Safety, Great Smoky Mountains.',
  _topic(
    '(?:mua mua|troi mua).{0,25}(?:mang|dem|chuan bi)|(?:mang|dem|chuan bi).{0,40}mua mua',
  ): 'Đi bộ mùa mưa, để áo mưa ở ngăn dễ lấy và bọc đồ quan trọng trong túi kín bên trong ba lô.\n'
      '• Mang áo quần nhanh khô, lớp giữ ấm, bộ đồ khô để thay, tất dự phòng và giày có đế bám.\n'
      '• Bọc riêng bản đồ, điện thoại, pin, đèn đội đầu và túi ngủ. Kiểm tra điều kiện trên tuyến trước khi đi.\n'
      'Tham khảo: NPS – Hike Smart; What to Bring.',
};

final _gearTopics = {
  'backpack-packing': _topic(
    '(?:xep do|dong goi).{0,32}(?:ba lo|balo|trekking|hanh ly|di rung)|xep ba lo|phan bo hanh ly',
  ),
  'footwear-socks': _topic('chon giay|chon tat|chon vo chan'),
  'map-compass': _topic('(?:doc|dung|su dung) (?:ban do|la ban)'),
  'tent-sleeping-bag': _topic(
    'chon tui ngu|tam lot cach nhiet|ngu leu.{0,24}(?:bi lanh|giu am)|'
    '(?:trekking|cam trai|qua dem|mot dem).{0,36}(?:do ngu|tui ngu)',
  ),
  'clothing-rain-layers': _topic(
    'mac nhieu lop|mac.{0,16}lop ao|chon ao khoac|mac ao khoac.{0,30}(?:ret|lanh|len cao|giu am)',
  ),
};

String? offlineCampingGuide(String question) {
  if (blocksLocalTextV1(question)) return null;
  final text = normalizeVietnameseText(question);
  if (_incident.hasMatch(text)) return null;
  for (final entry in _guides.entries) {
    if (entry.key.hasMatch(text)) return entry.value;
  }
  final sections = [
    for (final entry in defaultWebSurvivalKnowledgeEntries)
      if (_gearTopics[entry.id]?.hasMatch(text) == true) entry.body,
  ];
  return sections.isEmpty ? null : sections.join('\n\n');
}

// A downloaded passage can cover several gear choices together. Do not replace
// a specific answer with a general checklist that just mentions the equipment.
final _gearEvidence = {
  'backpack-packing': _topic(
    'sat lung|trong tam|phan bo trong luong|pack weight',
  ),
  'footwear-socks': _topic('chon giay|om got|vua chan|de bam|do bam|shoe fit'),
  'map-compass': _topic('kim la ban|huong bac|duong dong muc|compass needle'),
  'tent-sleeping-bag': _topic('tam lot cach nhiet|dem cach nhiet|sleeping pad'),
  'clothing-rain-layers': _topic('3 lop|ba lop|lop giu am|base layer'),
};

bool coversGearQuestion(String question, String answer) {
  final query = normalizeVietnameseText(question);
  final topics = _gearTopics.keys.where(
    (id) => _gearTopics[id]!.hasMatch(query),
  );
  final passage = normalizeVietnameseText(answer);
  return topics.isNotEmpty &&
      topics.every((id) => _gearEvidence[id]!.hasMatch(passage));
}
