import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../offline_packages/domain/offline_trip.dart';
import 'emergency_safety_engine.dart'
    show IncidentDenial, standaloneIncidentDenial;
import 'survival_chat_api.dart';
import 'survival_offline_storage.dart';
import 'survival_offline_topics.dart';
import 'survival_web_knowledge_pack.dart' show normalizeVietnameseText;

const offlineKnowledgeRuntimeConfigV1 = 'ctms-069-local-knowledge-v1';
const _maxAnswerChars = 3400;

final _offlineGreetingPattern = RegExp(
  r'^(?:hi+|hello+|hey+|helo+|alo+|a lo|yo+|chao|chao ban|chao cau|chao shop|'
  r'chao ad|chao admin|chao bot|chao ai|chao tro ly|chao ditrek|'
  r'xin chao|xin chao ban|xin chao tro ly|xin chao ditrek|'
  r'chao buoi sang|chao buoi trua|chao buoi chieu|chao buoi toi|'
  r'hi there|hello there|hey there|good morning|good afternoon|good evening|'
  r'morning|evening)(?:\s+(?:ban|cau|bot|ai|tro ly|ditrek|nha|nhe|a|oi))?$',
);

final _offlineIdentityOrHelpPattern = RegExp(
  r'^(?:ban la ai|cau la ai|may la ai|tro ly la ai|'
  r'ban ten gi|cau ten gi|ten ban la gi|ten cua ban la gi|'
  r'ban lam duoc gi|cau lam duoc gi|ban co the lam gi|'
  r'ban giup duoc gi|ban co the giup gi|ban giup gi duoc|'
  r'ban co the giup gi cho minh|ban co the giup gi cho toi|'
  r'hoi duoc gi|co the hoi gi|minh hoi gi duoc|huong dan su dung|'
  r'help|menu|who are you|what can you do|what is your name)$',
);

final _offlineCheckInPattern = RegExp(
  r'^(?:ban khoe khong|ban co khoe khong|cau khoe khong|khoe khong|'
  r'ban on khong|co ai o do khong|co o do khong|co do khong|'
  r'ban o do khong|alo co ai khong|how are you|are you there|'
  r'anyone there|test|testing|ping)$',
);

final _offlineThanksPattern = RegExp(
  r'^(?:cam on|cam on ban|cam on cau|cam on nhieu|cam on ban nhieu|'
  r'cam on tro ly|cam on ditrek|cam on nha|cam on nhe|cam on a|'
  r'cam on ban nha|cam on ban nhe|thanks|thank you|thank u|tks|tk|ty|thx)'
  r'(?:\s+(?:nhieu|nha|nhe|a|ban|cau))?$',
);

final _offlineFarewellPattern = RegExp(
  r'^(?:tam biet|bye|bye bye|byebye|goodbye|good bye|hen gap lai|'
  r'chao tam biet|see you|see ya|chuc ngu ngon|good night|goodnight)'
  r'(?:\s+(?:ban|nha|nhe|a))?$',
);

final _offlineAckPattern = RegExp(
  r'^(?:ok|oke|okey|okay|okie|okela|duoc roi|dc roi|hieu roi|ro roi|'
  r'da hieu|da ro|biet roi|vang|da|da vang|um|uhm|hmm|tot roi|'
  r'hay qua|tuyet|tuyet voi|nice|great|cool|got it|understood)'
  r'(?:\s+(?:ban|nha|nhe|a|cam on))?$',
);

/// Handles pure greetings and casual small-talk when the assistant runs offline.
///
/// Matches complete normalized utterances only (never by prefix) so mixed
/// safety or survival queries such as "Hi, bị rắn cắn làm sao?" continue
/// through emergency screening and grounded knowledge search.
String? offlineSmallTalkReply(
  String question, {
  required bool hasOfflineKnowledge,
}) {
  switch (standaloneIncidentDenial(question)) {
    case IncidentDenial.injury:
      return 'Mừng là bạn không bị thương. Bạn có cần mình hỗ trợ gì thêm không?';
    case IncidentDenial.accident:
      return 'Mừng là bạn không gặp tai nạn. Bạn có cần mình hỗ trợ gì thêm không?';
    case null:
      break;
  }
  final normalized = normalizeVietnameseText(question);
  if (normalized.length < 2) return null;

  if (_offlineGreetingPattern.hasMatch(normalized)) {
    return hasOfflineKnowledge
        ? 'Xin chào! Mình là trợ lý sinh tồn DiTrek (đang hoạt động ngoại tuyến).\n\n'
              'Bạn có thể hỏi mình về sơ cứu, lọc nước, xử lý lạc đường, thời tiết xấu, '
              'chuẩn bị trang bị trekking hoặc số điểm dừng trong gói chuyến đi đã lưu.'
        : 'Xin chào! Mình là trợ lý sinh tồn DiTrek (đang hoạt động ngoại tuyến).\n\n'
              'Bạn có thể hỏi về chuẩn bị trang bị, đóng gói ba lô, chọn giày, lều trại, '
              'đọc bản đồ và la bàn. Khi có mạng trở lại, hãy tải gói tài liệu sinh tồn '
              'để tra cứu thêm sơ cứu và kỹ năng ngoài rừng.';
  }

  if (_offlineIdentityOrHelpPattern.hasMatch(normalized)) {
    return hasOfflineKnowledge
        ? 'Mình là trợ lý sinh tồn DiTrek. Hiện thiết bị đang ngoại tuyến nhưng đã có sẵn tài liệu sinh tồn trong máy.\n\n'
              'Bạn có thể hỏi trực tiếp về:\n'
              '• Sơ cứu (rắn cắn, chảy máu, bong gân, hạ thân nhiệt, say nắng)\n'
              '• Tìm và lọc nước uống an toàn\n'
              '• Xử lý khi bị lạc đường (quy tắc STOP), lũ quét, sạt lở, giông sét\n'
              '• Chuẩn bị ba lô, giày tất, trang phục, lều ngủ, bản đồ và la bàn'
        : 'Mình là trợ lý sinh tồn DiTrek (chế độ ngoại tuyến). Hiện mình có thể hỗ trợ tra cứu '
              'cẩm nang chuẩn bị trekking (ba lô, giày tất, áo mưa, lều, túi ngủ, bản đồ, la bàn) '
              'và số điểm dừng trong gói chuyến đi đã lưu.\n\n'
              'Khi có mạng, bạn có thể nhấn biểu tượng tải ở góc trên để lưu thêm tài liệu sơ cứu và sinh tồn.';
  }

  if (_offlineCheckInPattern.hasMatch(normalized)) {
    return 'Mình vẫn đang sẵn sàng hỗ trợ bạn ngoại tuyến đây! '
        'Bạn cần tra cứu thông tin chuẩn bị hay kỹ năng sinh tồn nào cứ nhắn nhé.';
  }

  if (_offlineThanksPattern.hasMatch(normalized)) {
    return 'Không có gì! Chúc bạn có chuyến đi an toàn. '
        'Nếu cần tra cứu thêm thông tin chuẩn bị hoặc kỹ năng sinh tồn, cứ nhắn cho mình nhé.';
  }

  if (_offlineFarewellPattern.hasMatch(normalized)) {
    return 'Tạm biệt bạn! Chúc bạn hành trình thuận lợi và an toàn. '
        'Khi cần hỗ trợ, cứ mở lại trợ lý bất cứ lúc nào nhé.';
  }

  if (_offlineAckPattern.hasMatch(normalized)) {
    return 'Rất vui được hỗ trợ bạn! Nếu có câu hỏi nào khác về hành trình hoặc kỹ năng sinh tồn, bạn cứ nhập tiếp nhé.';
  }

  return null;
}

const Set<String> _vietnameseStopWords = {
  'la',
  'cua',
  'va',
  'nhu',
  'the',
  'nao',
  'co',
  'duoc',
  'bi',
  'lam',
  'sao',
  'cho',
  'voi',
  'trong',
  'mot',
  'nhung',
  'cac',
  'de',
  'nen',
  'phai',
  'can',
  'gi',
  'toi',
  'ban',
  'minh',
  'hay',
  'ma',
  'thi',
  'se',
  'da',
  'dang',
  'cach',
  'giup',
  'hoi',
  'biet',
  'huong',
  'dan',
  'khi',
  'neu',
  'hoac',
  'khong',
  'ko',
  'di',
  've',
  'o',
  'tu',
  'tai',
  'tren',
  'duoi',
  'ra',
  'vao',
  'len',
  'xuong',
  'nguoi',
  'xu',
  'ly',
  'viec',
  'dieu',
};

const List<List<String>> _survivalSynonymGroups = [
  ['ran can', 'ran doc', 'noc doc', 'ran luc', 'ran ho mang', 'snake bite'],
  [
    'loc nuoc',
    'dun soi',
    'dun soi nuoc',
    'nuoc uong',
    'nuoc suoi',
    'khu trung nuoc',
    'nuoc da duoc khu trung',
    'vien khu trung nuoc',
    'vien loc',
    'chlorine',
    'water filter',
    'purify',
    'purify water',
    'stream water',
    'drinking water',
    'disinfect water',
    'boil water',
  ],
  [
    'ha than nhiet',
    'lanh run',
    'ret run',
    'mat nhiet',
    'hypothermia',
    'chan giu nhiet',
  ],
  [
    'say nang',
    'soc nhiet',
    'kiet suc vi nhiet',
    'heat stroke',
    'heat exhaustion',
    'say nong',
  ],
  [
    'lac duong',
    'bi lac',
    'bi lac duong',
    'lac duong roi',
    'tach doan',
    'quy tac stop',
    'mat phuong huong',
    'quay lai duong cu',
    'goi cuu ho',
    'lost',
    'get lost',
    'retrace your steps',
    'wait for help',
  ],
  [
    'bong gan',
    'bong gan co chan',
    'trat mat ca',
    'trat mat ca chan',
    'dau mat ca',
    'trat chan',
    'lat co chan',
    'nguyen tac rice',
    'muscle strain',
    'sprain',
    'ankle',
  ],
  ['trat khop', 'dislocation'],
  ['phong rop', 'rop chan', 'blister', 'blisters'],
  ['chuot rut', 'vop be', 'chuot rut do nhiet', 'heat cramps', 'cramp'],
  [
    'dap dau',
    'chan thuong dau',
    'va dap dau',
    'te dap dau',
    'nga dap dau',
    'gay xuong',
    'gay tay',
    'gay chan',
    'gay canh tay',
    'gay cang tay',
    'gay xuong tay',
    'gay xuong chan',
    'gay xuong canh tay',
    'gay xuong cang tay',
    'gay xuong dui',
    'gay xuong cang chan',
    'gay xuong don',
    'gay xuong suon',
    'xuong gay',
    'co dinh gay xuong',
    'co dinh xuong',
    'co dinh xuong gay',
    'nep co dinh',
    'nut xuong',
    'chan thuong cot song',
    'cot song',
    'chan thuong nang',
    'fracture',
    'broken bones',
    'broken bone',
    'spinal injuries',
    'spinal injury',
    'major injuries',
    'major injury',
  ],
  [
    'dien giat',
    'bi dien giat',
    'giat dien',
    'ngat dien',
    'electric shock',
    'electrocution',
  ],
  [
    'bi te',
    'te nga',
    'bi nga',
    'vua te',
    'vua nga',
    'truot chan',
    'bi thuong',
    'chan thuong',
    'tray xuoc',
    'bam tim',
    'cang co',
    'minor injuries',
    'scrapes',
    'bruises',
    'muscle strain',
    'injured',
  ],
  [
    'chay mau',
    'cam mau',
    'vet thuong',
    'dut tay',
    'dao cat',
    'vet cat',
    'vet thuong be mat',
    'bang bo',
    'sat khuan',
    'nhiem trung',
    'bleeding',
    'severe bleeding',
    'major bleeding',
    'direct pressure',
    'bandage',
    'dressing',
  ],
  [
    'bi bong',
    'bong lua',
    'bong nuoc',
    'bong nuoc soi',
    'bong hoa chat',
    'so cuu bong',
    'cap cuu bong',
    'vung bong',
    'vet bong',
    'burns',
    'burn',
  ],
  [
    'chan thuong mat',
    'di vat mat',
    'di vat vao mat',
    'bui vao mat',
    'bui bay vao mat',
    'cat vao mat',
    'vao mat',
    'hoa chat vao mat',
    'dau mat',
    'eye injuries',
    'wash out the eye',
  ],
  [
    'bat tinh',
    'ngat xiu',
    'bi ngat',
    'mat y thuc',
    'khong phan ung',
    'ngung tho',
    'ep tim',
    'ho hap nhan tao',
    'tu the hoi phuc',
    'cpr',
    'aed',
    'check for a response',
    'open the airway',
    'breathing normally',
    'not breathing normally',
    'chest compressions',
    'recovery position',
    'unconscious',
  ],
  [
    'ngo doc thuc pham',
    'ngo doc nam',
    'nam rung',
    'nam doc',
    'qua dai',
    'an nham',
    'food poisoning',
    'mushroom',
  ],
  ['duoi nuoc', 'ngat nuoc', 'chet duoi', 'roi xuong suoi', 'drowning'],
  [
    'hoc di vat',
    'bi hoc',
    'nghet tho',
    'mac nghen',
    'nghen thuc an',
    'sac nuoc',
    'truc xuat vat la',
    'vat la khoi duong ho hap',
    'di vat duong tho',
    'heimlich',
    'vo lung',
    'an bung',
    'choking',
  ],
  [
    'ha duong huyet',
    'tut duong huyet',
    'duong huyet thap',
    'tieu duong',
    'hypoglycemia',
    'low blood sugar',
  ],
  ['hen suyen', 'con hen', 'suyen', 'asthma'],
  ['co giat', 'dong kinh', 'seizure', 'epilepsy'],
  ['di ung nang', 'soc phan ve', 'anaphylaxis'],
  ['say do cao', 'altitude sickness'],
  ['tieu chay', 'dau bung', 'diarrhea'],
  ['tut huyet ap', 'low blood pressure'],
  [
    'cho can',
    'cho rung',
    'cho dai',
    'khi can',
    'meo can',
    'dong vat can',
    'virus dai',
    'rabies',
    'animal bite',
  ],
  [
    'thu rung',
    'dong vat hoang da',
    'lon rung',
    'khi tan cong',
    'cho hoang',
    'wildlife',
  ],
  ['nhom lua', 'dot lua', 'da danh lua', 'campfire'],
  ['tru an khan cap', 'ket qua dem', 'ngu lai rung', 'shelter'],
  [
    'dieu phoi doan',
    'chot doan',
    'diem danh',
    'tach nhom',
    'porter',
    'truong doan',
  ],
  ['suong mu', 'fog'],
  ['suoi chay xiet', 'bang qua suoi', 'stream crossing'],
  ['chon giay', 'giay di trekking', 'giay vua chan', 'fit hiking boots'],
  ['xep do nang', 'xep ba lo', 'xep do vao ba lo', 'pack weight'],
  ['dap lua', 'dap tat lua', 'extinguish'],
  ['dot lua trai', 'lua trai', 'campfires', 'campfire'],
  ['troi toi', 'sap toi'],
  [
    'ong dot',
    'ong cham',
    'ong chich',
    'bi ong',
    'voi chich',
    'bee sting',
    'wasp sting',
  ],
  ['ret can', 'bi ret can', 'centipede'],
  ['vat can', 'vat rung', 'dia can', 'leech'],
  [
    '10 mon thiet yeu',
    '10 mon do thiet yeu',
    '10 vat dung thiet yeu',
    'muoi vat dung thiet yeu',
    'ten essentials',
    '10 essentials',
  ],
  [
    'lu quet',
    'lu ong',
    'lu lut',
    'nuoc lu',
    'ngap lut',
    'vuot suoi',
    'loi suoi',
    'nuoc dang',
    'nuoc duc dang',
    'flash flood',
    'flood',
  ],
  ['sat lo', 'lo dat', 'ta luy', 'da lan', 'landslide'],
  [
    'set danh',
    'giong set',
    'sam set',
    'sam chop',
    'mua dong',
    'giong bao',
    'dong bao',
    'lightning',
    'thunder',
    'thunderstorm',
    'struck',
    'indoors',
  ],
  [
    'cau cuu',
    'tin hieu',
    'thoi coi',
    'coi bao hieu',
    'cuu ho',
    'gui sos',
    'whistle',
  ],
  ['ba lo', 'balo', 'dong goi', 'xep do', 'hanh ly', 'backpack', 'packing'],
  [
    'giay trekking',
    'giay leo nui',
    'giay di rung',
    'tat trekking',
    'ao mua',
    'ao khoac',
    '3 lop',
    'ba lop',
    'trang phuc trekking',
    'trang phuc leo nui',
  ],
  ['leu', 'tui ngu', 'tam lot', 'cam trai', 'dung trai', 'ha trai', 'tent'],
  ['ban do', 'la ban', 'duong dong muc', 'compass'],
  ['mat nuoc', 'bu nuoc', 'dien giai', 'oresol', 'khat nuoc', 'dehydration'],
];

bool _containsPhrase(String paddedNormalizedText, String term) =>
    paddedNormalizedText.contains(' $term ');

/// Broad domain anchor for offline search when no curated survival synonym
/// group matched. Prevents off-topic queries (finance, coding, recipes, sports)
/// from matching stray common words in large PDF corpora.
final _offlineDomainSignalPattern = RegExp(
  r'\b(?:'
  r'trek(?:king)?|hike|hiking|camp(?:ing)?|trail|outdoor|wilderness|survival|'
  r'leo nui|di rung|di bo duong dai|cam trai|di da ngoai|do da ngoai|an toan da ngoai|sinh ton|tham hiem|'
  r'rung|nui|suoi|thac|duong mon|dinh nui|song nui|ta luy|vach da|'
  r'so cuu|cap cuu|cuu ho|sos|nan nhan|first aid|emergency|rescue|cpr|aed|'
  r'chan thuong|bi thuong|vet thuong|chay mau|cam mau|bang bo|nep co dinh|nep mem|dat nep|sat khuan|'
  r'gay xuong|gay tay|gay chan|bong gan|trat khop|trat mat ca|trat chan|bi trat|mat ca|co chan|chuot rut|phong rop|'
  r'bi te|te nga|bi nga|dap dau|cot song|bi bong|bong lua|bong nuoc|di vat|'
  r'ran can|ran doc|bi ran|vat can|vat rung|bi vat|dia can|ong dot|to ong|muoi|bo cap|ret can|ret run|con trung|noc doc|thu rung|lon rung|wildlife|'
  r'ngo doc|nam rung|qua dai|dau bung|tieu chay|buon non|non oi|'
  r'duoi nuoc|ngat nuoc|hoc di vat|bi hoc|hoc thuc an|hoc xuong|nghet tho|heimlich|'
  r'bat tinh|ngat xiu|bi ngat|ngung tho|kho tho|dau nguc|co giat|hen suyen|di ung|soc phan ve|ha duong huyet|'
  r'ha than nhiet|say nang|soc nhiet|kiet suc|choang|dau dau|mat nuoc|bu nuoc|dien giai|oresol|'
  r'loc nuoc|dun soi|nuoc uong|nuoc suoi|khu trung|'
  r'lac duong|bi lac|tach doan|ban do|la ban|dinh huong|phuong huong|gps|toa do|checkpoint|diem dung|'
  r'lu quet|lu lut|lu ong|sat lo|lo dat|sam set|set danh|giong set|mua dong|con bao|mua bao|bao lon|bao lu|chong bao|thien tai|tham hoa|so tan|thoi tiet|'
  r'ba lo|balo|dong goi|hanh ly|trang bi|checklist|leu|tui ngu|tam lot|den pin|thoi coi|coi bao hieu|coi cuu ho|ao mua|ao khoac|giay trekking|tat trekking|tat chan|gay trekking|'
  r'vat bam|ve rung|gai dam|xuong doc|tron truot|uong nuoc|tieng sam|'
  r'nhom lua|dot lua|tru an|chay rung|porter|truong doan|chot doan|diem danh|cang nan nhan|cang cuu thuong|'
  r'bleeding|burn|burns|fracture|broken|spinal|sprain|blister|hypothermia|heat|dehydration|'
  r'flood|landslide|lightning|thunder|storm|shelter|compass|backpack|tent|water|lost|injury|injured|casualty'
  r')\b',
);

bool isOfflineSurvivalDomainQuery(String question) {
  final normalized = normalizeVietnameseText(question);
  if (normalized.isEmpty) return false;
  final padded = ' $normalized ';
  if (_survivalSynonymGroups.any(
    (group) => group.any((term) => _containsPhrase(padded, term)),
  )) {
    return true;
  }
  return _offlineDomainSignalPattern.hasMatch(normalized) ||
      offlineTopicFor(question) != null;
}

const _figureIdPattern = r'(?:\d+(?:\.\d+)*[a-z]?|[a-z](?!\p{L}))\)?';
const _figurePrefixPattern =
    r'(?:h[ìi]nh(?:\s+minh\s*h[ọo]a)?|h\.|fig(?:ure)?\.?)';
const _figureListPattern =
    '$_figureIdPattern(?:(?:\\s*(?:,|;|\\/|-|–|—|và|va|&|and)\\s*|\\s+)(?:$_figurePrefixPattern\\s*)?$_figureIdPattern)*';
const _figurePositionPattern =
    r'(?:(?:bên\s+)?(?:dưới|trên|trái|phải|cạnh)|bên|minh\s*h[ọo]a|below|above)';
const _figureRefTargetPattern =
    '(?:$_figureListPattern|$_figurePositionPattern)';
const _inlineBracketedFigureBody =
    '(?:(?:xem(?:\\s+thêm)?|(?:như\\s+)?(?:ở|tại|trong)|như|theo|minh\\s*h[ọo]a(?:\\s+(?:ở|tại|trong))?|see|shown\\s+in|in)\\s+)?$_figurePrefixPattern\\s*$_figureRefTargetPattern';

final _orphanFigureLine = RegExp(
  '^\\s*(?:$_figurePrefixPattern\\s*(?:$_figureListPattern)?\\s*[:.\\-–—]?|$_figurePrefixPattern\\s*$_figureListPattern(?:\\s*[:.\\-–—]\\s+.*|\\s+\\p{Lu}.*))\$',
  caseSensitive: false,
  unicode: true,
);

final _bareDiagramIndexLine = RegExp(
  r'^\s*(?:\([a-z0-9]{1,2}\)|[1-9][a-z]?[.)]?|[a-z][.)]?)(?:(?:\s*,\s*|\s+)(?:\([a-z0-9]{1,2}\)|[1-9][a-z]?[.)]?|[a-z][.)]?))+\s*$',
  caseSensitive: false,
  unicode: true,
);

final _emergencyNumberLine = RegExp(r'^\s*(?:000|112|113|114|115|911|999)\s*$');

final _orphanPageNumberLine = RegExp(
  r'^\s*(?:\([a-z]\)|[a-z][.)]?|(?:trang\s*)?\d{1,4})\s*$',
  caseSensitive: false,
  unicode: true,
);

final _inlineParenFigureRef = RegExp(
  '\\s*(?:\\(\\s*$_inlineBracketedFigureBody\\s*\\)|\\[\\s*$_inlineBracketedFigureBody\\s*\\])',
  caseSensitive: false,
  unicode: true,
);

final _inlinePhraseFigureRef = RegExp(
  '(?:[,;]\\s*|\\s+)(?:xem(?:\\s+thêm)?|(?:như\\s+)?(?:ở|tại|trong)|như|theo|minh\\s*h[ọo]a(?:\\s+(?:ở|tại|trong))?)\\s+$_figurePrefixPattern\\s*$_figureRefTargetPattern(?=\$|[\\s.,;:!?])',
  caseSensitive: false,
  unicode: true,
);

final _trailingFigureRef = RegExp(
  '(?:(?<=[.!?])\\s+|\\s*[,;–—-]\\s*)$_figurePrefixPattern\\s*$_figureListPattern\\s*\\.?(?=\$|\\s*[.;!?]?\\s*\$)',
  caseSensitive: false,
  unicode: true,
);

final _pdfBrokenBulletAfterMarker = RegExp(
  r'((?:^|\n)\s*(?:[-•*]|\d+[.)])\s*)[\u0080-\u009F\uE000-\uF8FF\uFFFD■▪▫●○◆◇➢➣➤►▸]+\s*',
);

final _pdfBrokenBulletLineStart = RegExp(
  r'(^|\n)\s*[\u0080-\u009F\uE000-\uF8FF\uFFFD■▪▫➢➣➤►▸]+\s*',
);

final _pdfStrayPrivateUseGlyph = RegExp(r'[\u0080-\u009F\uE000-\uF8FF\uFFFD]+');

final _redundantOutlineBullet = RegExp(
  r'^(\s*)[-•*]\s+([a-z][.)]\s+)',
  caseSensitive: false,
  multiLine: true,
);

final _leadingSectionNumberPattern = RegExp(
  r'^(?:(?:[IVXLCDM]+|\d+(?:\.\d+)*)\s*[.)]\s+)+',
  caseSensitive: false,
);

final _inlineNumberedStepPattern = RegExp(r'(?:^|\s)(\d+)\)\s+');
final _inlineLetteredStepPattern = RegExp(
  r'(?:^|\s)([a-f])\)\s+',
  caseSensitive: false,
);
final _inlineDottedStepSplit = RegExp(r'(?<=[:.!?;])[ \t]+(?=\d+\.[ \t]+)');
final _warningCalloutSplit = RegExp(
  r'([^\n])\n((?:Lưu ý|Cảnh báo|Không nên|Tuyệt đối không|TUYỆT ĐỐI KHÔNG|CẢNH BÁO|Warning|Note|Do not)\s*[:!])',
);
final _letteredSubsectionSplit = RegExp(
  r'([^\n])\n([a-z][.)]\s+\S.*:\s*$)',
  caseSensitive: false,
  multiLine: true,
);

/// Cleans a chunk heading for display by removing PDF artifacts, leading
/// chapter/section numbers (e.g. "7. ", "2.1. ", "II. "), and trailing colons.
String cleanOfflineHeading(String raw) {
  var heading = cleanOfflineDisplayText(raw);
  heading = heading.replaceFirst(_leadingSectionNumberPattern, '').trim();
  heading = heading.replaceFirst(RegExp(r':+$'), '').trim();
  return heading;
}

final _continuationHeadingPattern = RegExp(
  r'^(?:[b-z][.)]\s*|ti[ếe]n h[àa]nh|c[áa]ch (?:l[àa]m|x[ửu] l[ýy]|th[ựuc]c hi[ệe]n)|l[ưu]u [ýy]|c[áa]c b[ưu][ớo]c)',
  caseSensitive: false,
);

bool _shouldStitchNextChunk(
  OfflineKnowledgeChunk current,
  OfflineKnowledgeChunk next,
) {
  if (current.chunkSetId != next.chunkSetId ||
      next.chunkIndex != current.chunkIndex + 1) {
    return false;
  }
  final nextHeading = next.headings.isNotEmpty
      ? cleanOfflineDisplayText(next.headings.join(' · '))
      : '';
  final currentHeading = current.headings.isNotEmpty
      ? cleanOfflineDisplayText(current.headings.join(' · '))
      : '';
  if (nextHeading.isNotEmpty &&
      currentHeading.isNotEmpty &&
      nextHeading == currentHeading) {
    return true;
  }
  if (nextHeading.isNotEmpty &&
      _continuationHeadingPattern.hasMatch(nextHeading)) {
    return true;
  }
  if (nextHeading.isNotEmpty &&
      RegExp(r'^1\.\s+\S').hasMatch(nextHeading) &&
      currentHeading.isNotEmpty &&
      !RegExp(r'^\d+\.\s').hasMatch(currentHeading)) {
    return true;
  }
  if (nextHeading.isNotEmpty &&
      currentHeading.isNotEmpty &&
      _symptomHeadingPattern.hasMatch(
        normalizeVietnameseText(currentHeading),
      ) &&
      _treatmentFollowUpHeadingPattern.hasMatch(
        normalizeVietnameseText(nextHeading),
      )) {
    return true;
  }
  if (nextHeading.isEmpty) {
    final cleanedCurrent = cleanOfflineDisplayText(current.content);
    if (cleanedCurrent.isNotEmpty &&
        RegExp(r'[:;,…]$|\.\.\.$').hasMatch(cleanedCurrent)) {
      return true;
    }
  }
  return false;
}

/// Cleans visual PDF extraction artifacts (broken Private-Use-Area bullet boxes,
/// standalone/multi-figure "Hình 1 2 3 / Hình a b / Hinhc" labels, inline figure
/// references "(xem hình 1, 2)", bare diagram index rows, and bare page numbers)
/// and formats inline steps/sections cleanly without modifying actual survival
/// or first-aid instructions.
String cleanOfflineDisplayText(String raw) {
  var text = raw.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  text = text.replaceAllMapped(
    _pdfBrokenBulletAfterMarker,
    (match) => match[1]!,
  );
  text = text.replaceAllMapped(
    _pdfBrokenBulletLineStart,
    (match) => '${match[1]}• ',
  );
  text = text.replaceAll(_pdfStrayPrivateUseGlyph, '');
  text = text.replaceAllMapped(
    _redundantOutlineBullet,
    (match) => '${match[1]}${match[2]}',
  );

  final cleanedLines = <String>[];
  for (final rawLine in text.split('\n')) {
    final trimmed = rawLine.trim();
    if (trimmed.isNotEmpty &&
        !_emergencyNumberLine.hasMatch(trimmed) &&
        (_orphanFigureLine.hasMatch(trimmed) ||
            _bareDiagramIndexLine.hasMatch(trimmed) ||
            _orphanPageNumberLine.hasMatch(trimmed))) {
      continue;
    }
    var cleaned = rawLine
        .replaceAll('容器', ' bình chứa ')
        .replaceAll(_inlineParenFigureRef, '')
        .replaceAll(_inlinePhraseFigureRef, '')
        .replaceAll(_trailingFigureRef, '')
        .replaceAllMapped(RegExp(r'[ \t]+([.,;:!?])'), (m) => m[1]!)
        .replaceAllMapped(RegExp(r'([,;])\s*([.,;!?])'), (m) => m[2]!)
        .replaceAll(RegExp(r'[ \t]{2,}'), ' ')
        .trimRight();
    if (trimmed.isNotEmpty && cleaned.trim().isEmpty) {
      continue;
    }
    cleanedLines.add(cleaned);
  }

  var result = cleanedLines
      .join('\n')
      .replaceAll(RegExp(r'\n{3,}'), '\n\n')
      .trim();

  // Convert inline numbered steps ("... 1) ... 2) ..." or "1. ... 2. ...")
  // into a clean multi-line list for readability on mobile screens.
  if (RegExp(r'(?:^|\s)1\)\s+').hasMatch(result) &&
      RegExp(r'(?:^|\s)2\)\s+').hasMatch(result)) {
    result = result.replaceAllMapped(_inlineNumberedStepPattern, (match) {
      return match.start == 0 ? '• ' : '\n• ';
    });
  } else if (RegExp(r'(?:^|\n|(?<=[:.!?;])[ \t]+)1\.[ \t]+').hasMatch(result) &&
      RegExp(r'(?<=[:.!?;])[ \t]+2\.[ \t]+').hasMatch(result)) {
    result = result.replaceAll(_inlineDottedStepSplit, '\n');
  }

  // Split inline lettered sub-items ("... a) ... b) ..." or "... a. ... b. ...") onto separate lines.
  if (RegExp(r'(?:^|\s)a\)\s+', caseSensitive: false).hasMatch(result) &&
      RegExp(r'(?:^|\s)b\)\s+', caseSensitive: false).hasMatch(result)) {
    result = result.replaceAllMapped(_inlineLetteredStepPattern, (match) {
      return match.start == 0 ? '• ' : '\n• ';
    });
  } else if (RegExp(
        r'(?:^|\n|(?<=[:.!?;])[ \t]+)a\.[ \t]+',
        caseSensitive: false,
      ).hasMatch(result) &&
      RegExp(
        r'(?<=[:.!?;])[ \t]+b\.[ \t]+',
        caseSensitive: false,
      ).hasMatch(result)) {
    result = result.replaceAll(
      RegExp(r'(?<=[:.!?;])[ \t]+(?=[a-f]\.[ \t]+)', caseSensitive: false),
      '\n',
    );
  }

  // Split inline bullet chains ("... • ... • ...") onto separate lines.
  if (RegExp(r'\S[ \t]+•\s+').hasMatch(result)) {
    result = result.replaceAll(RegExp(r'[ \t]+•\s+'), '\n• ');
  }

  // Separate lettered sub-sections and warning callouts with blank lines.
  result = result
      .replaceAllMapped(
        _letteredSubsectionSplit,
        (match) => '${match[1]}\n\n${match[2]}',
      )
      .replaceAllMapped(
        _warningCalloutSplit,
        (match) => '${match[1]}\n\n${match[2]}',
      )
      .replaceAll(RegExp(r'\n{3,}'), '\n\n')
      .trim();

  return result;
}

class OfflineKnowledgeChunk {
  const OfflineKnowledgeChunk({
    required this.chunkId,
    required this.chunkSetId,
    required this.chunkIndex,
    required this.documentId,
    required this.documentVersionId,
    required this.sourceVersion,
    required this.title,
    required this.classification,
    required this.locale,
    required this.headings,
    required this.content,
    required this.locations,
    this.originalLocale,
    this.translated = false,
    this.attribution,
    this.licenseUrl,
  });

  final String chunkId;
  final String chunkSetId;
  final int chunkIndex;
  final String documentId;
  final String documentVersionId;
  final int sourceVersion;
  final String title;
  final String classification;
  final String locale;
  final String? originalLocale;
  final bool translated;
  final List<String> headings;
  final String content;
  final String? attribution;
  final String? licenseUrl;
  final List<({int page, String itemRef})> locations;

  Map<String, Object?> toJson() => {
    'chunkId': chunkId,
    'chunkSetId': chunkSetId,
    'chunkIndex': chunkIndex,
    'documentId': documentId,
    'documentVersionId': documentVersionId,
    'sourceVersion': sourceVersion,
    'title': title,
    'classification': classification,
    'locale': locale,
    if (originalLocale != null) 'originalLocale': originalLocale,
    if (translated) 'translated': true,
    'headings': headings,
    'content': content,
    if (attribution != null) 'attribution': attribution,
    if (licenseUrl != null) 'licenseUrl': licenseUrl,
    'locations': [
      for (final loc in locations) {'page': loc.page, 'itemRef': loc.itemRef},
    ],
  };

  static OfflineKnowledgeChunk? tryParse(Object? raw) {
    if (raw is! Map) return null;
    final json = Map<String, Object?>.from(raw);
    final chunkId = json['chunkId'];
    final chunkSetId = json['chunkSetId'];
    final chunkIndex = json['chunkIndex'];
    final documentId = json['documentId'];
    final documentVersionId = json['documentVersionId'];
    final sourceVersion = json['sourceVersion'];
    final title = json['title'];
    final classification = json['classification'];
    final locale = json['locale'];
    final content = json['content'];
    if (chunkId is! String ||
        chunkSetId is! String ||
        chunkIndex is! int ||
        documentId is! String ||
        documentVersionId is! String ||
        sourceVersion is! int ||
        title is! String ||
        classification is! String ||
        locale is! String ||
        content is! String ||
        content.trim().isEmpty) {
      return null;
    }
    final rawHeadings = json['headings'];
    final headings = rawHeadings is List
        ? rawHeadings
              .whereType<String>()
              .where((h) => h.trim().isNotEmpty)
              .toList()
        : const <String>[];
    final rawLocations = json['locations'];
    final locations = <({int page, String itemRef})>[];
    if (rawLocations is List) {
      for (final item in rawLocations) {
        if (item is Map) {
          final page = item['page'];
          final itemRef = item['itemRef'];
          if (page is int &&
              page > 0 &&
              itemRef is String &&
              itemRef.isNotEmpty) {
            locations.add((page: page, itemRef: itemRef));
          }
        }
      }
    }
    final attribution = json['attribution'];
    final licenseUrl = json['licenseUrl'];
    final originalLocale = json['originalLocale'];
    final translated = json['translated'] == true;
    return OfflineKnowledgeChunk(
      chunkId: chunkId,
      chunkSetId: chunkSetId,
      chunkIndex: chunkIndex,
      documentId: documentId,
      documentVersionId: documentVersionId,
      sourceVersion: sourceVersion,
      title: title.trim(),
      classification: classification,
      locale: locale,
      originalLocale:
          originalLocale is String && originalLocale.trim().isNotEmpty
          ? originalLocale.trim()
          : null,
      translated: translated,
      headings: List.unmodifiable(headings),
      content: content.trim(),
      attribution: attribution is String && attribution.trim().isNotEmpty
          ? attribution.trim()
          : null,
      licenseUrl: licenseUrl is String && licenseUrl.trim().isNotEmpty
          ? licenseUrl.trim()
          : null,
      locations: List.unmodifiable(locations),
    );
  }

  SurvivalChatSource toSurvivalChatSource() => SurvivalChatSource(
    documentId: documentId,
    documentVersionId: documentVersionId,
    sourceVersion: sourceVersion,
    chunkSetId: chunkSetId,
    chunkId: chunkId,
    chunkIndex: chunkIndex,
    title: title,
    classification: classification,
    locale: locale,
    attribution: attribution,
    licenseUrl: licenseUrl,
    locations: locations,
  );
}

class OfflineKnowledgeSearchResult {
  const OfflineKnowledgeSearchResult({
    required this.answerText,
    required this.sources,
    required this.packVersion,
    required this.matchedChunkCount,
  });

  final String answerText;
  final List<SurvivalChatSource> sources;
  final String packVersion;
  final int matchedChunkCount;
}

class OfflineKnowledgePackMeta {
  const OfflineKnowledgePackMeta({
    required this.packVersion,
    required this.documentCount,
    required this.chunkCount,
    required this.syncedAt,
  });

  final String packVersion;
  final int documentCount;
  final int chunkCount;
  final DateTime syncedAt;
}

class SurvivalOfflineKnowledgePack {
  const SurvivalOfflineKnowledgePack({
    required this.schemaVersion,
    required this.packVersion,
    required this.generatedAt,
    required this.documentCount,
    required this.chunkCount,
    required this.entries,
    required this.syncedAt,
  });

  final int schemaVersion;
  final String packVersion;
  final String generatedAt;
  final int documentCount;
  final int chunkCount;
  final List<OfflineKnowledgeChunk> entries;
  final DateTime syncedAt;

  OfflineKnowledgePackMeta get meta => OfflineKnowledgePackMeta(
    packVersion: packVersion,
    documentCount: documentCount,
    chunkCount: chunkCount,
    syncedAt: syncedAt,
  );

  Map<String, Object?> toJson() => {
    'schemaVersion': schemaVersion,
    'packVersion': packVersion,
    'generatedAt': generatedAt,
    'documentCount': documentCount,
    'chunkCount': chunkCount,
    'syncedAt': syncedAt.toUtc().toIso8601String(),
    'entries': [for (final entry in entries) entry.toJson()],
  };

  String toJsonString() => jsonEncode(toJson());

  static SurvivalOfflineKnowledgePack? tryParseMap(
    Map<String, dynamic>? json, {
    DateTime? syncedAtOverride,
  }) {
    if (json == null) return null;
    final schemaVersion = json['schemaVersion'];
    final packVersion = json['packVersion'];
    final generatedAt = json['generatedAt'];
    final rawEntries = json['entries'];
    if (schemaVersion is! int ||
        packVersion is! String ||
        packVersion.isEmpty ||
        generatedAt is! String ||
        rawEntries is! List) {
      return null;
    }
    final entries = <OfflineKnowledgeChunk>[];
    for (final item in rawEntries) {
      final parsed = OfflineKnowledgeChunk.tryParse(item);
      if (parsed != null) entries.add(parsed);
    }
    final documentIds = {for (final e in entries) e.documentId};
    final rawSyncedAt = json['syncedAt'];
    final syncedAt =
        syncedAtOverride ??
        (rawSyncedAt is String ? DateTime.tryParse(rawSyncedAt) : null) ??
        DateTime.now().toUtc();
    return SurvivalOfflineKnowledgePack(
      schemaVersion: schemaVersion,
      packVersion: packVersion,
      generatedAt: generatedAt,
      documentCount: json['documentCount'] is int
          ? json['documentCount'] as int
          : documentIds.length,
      chunkCount: entries.length,
      entries: List.unmodifiable(entries),
      syncedAt: syncedAt.toUtc(),
    );
  }

  static SurvivalOfflineKnowledgePack? tryParseJsonString(String raw) {
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return null;
      return tryParseMap(Map<String, dynamic>.from(decoded));
    } catch (_) {
      return null;
    }
  }

  /// Extractive BM25 + phrase + synonym search over synced verified chunks
  /// and optional downloaded trip [OfflineGuide] items.
  OfflineKnowledgeSearchResult? search(
    String question, {
    List<OfflineGuide> tripGuides = const [],
  }) => _search(question, tripGuides);

  OfflineKnowledgeSearchResult? _search(
    String question,
    List<OfflineGuide> tripGuides, {
    List<_IndexedDoc>? index,
  }) {
    final normalizedQuery = normalizeVietnameseText(question);
    if (normalizedQuery.isEmpty) return null;

    final rawTokens = normalizedQuery
        .split(' ')
        .where((token) => token.length >= 2)
        .toList();
    if (rawTokens.isEmpty) return null;

    final queryTokens = rawTokens
        .where((token) => !_vietnameseStopWords.contains(token))
        .toSet();
    final effectiveTokens = queryTokens.isNotEmpty
        ? queryTokens
        : rawTokens.toSet();

    final queryBigrams = <String>[];
    for (var i = 0; i + 1 < rawTokens.length; i++) {
      final a = rawTokens[i];
      final b = rawTokens[i + 1];
      if (_vietnameseStopWords.contains(a) &&
          _vietnameseStopWords.contains(b)) {
        continue;
      }
      queryBigrams.add('$a $b');
    }

    final paddedQuery = ' $normalizedQuery ';
    final matchedSynonymGroups = <List<String>>[
      for (final group in _survivalSynonymGroups)
        if (group.any((term) => _containsPhrase(paddedQuery, term))) group,
    ];

    final focus = offlineTopicFor(question);
    if (focus == null &&
        matchedSynonymGroups.isEmpty &&
        !_offlineDomainSignalPattern.hasMatch(normalizedQuery)) {
      return null;
    }

    final candidates = <_IndexedDoc>[
      ...?index,
      if (index == null)
        for (final entry in entries) _IndexedDoc.fromChunk(entry),
      for (var i = 0; i < tripGuides.length; i++)
        _IndexedDoc.fromTripGuide(tripGuides[i], i),
    ];
    if (candidates.isEmpty) return null;

    // Document frequencies for BM25 IDF.
    final df = <String, int>{};
    var totalBodyLen = 0;
    for (final doc in candidates) {
      totalBodyLen += doc.bodyTokens.length;
      for (final token in doc.uniqueTokens) {
        df[token] = (df[token] ?? 0) + 1;
      }
    }
    final avgLen = math.max(1.0, totalBodyLen / candidates.length);
    const k1 = 1.2;
    const b = 0.65;

    final scored =
        <
          ({
            _IndexedDoc doc,
            double score,
            bool preferred,
            bool matchedGroup,
            bool matchedHeadingGroup,
          })
        >[];
    for (final doc in candidates) {
      final passage = doc.passageFor(focus);
      if (focus != null && !focus.matches(passage, doc.normalizedTitle)) {
        continue;
      }
      var score = 0.0;
      var matchedTokens = 0;

      for (final token in effectiveTokens) {
        final tfBody = doc.bodyTermFreq[token] ?? 0;
        final tfHeading = doc.headingTermFreq[token] ?? 0;
        final tfTitle = doc.titleTermFreq[token] ?? 0;
        if (tfBody == 0 && tfHeading == 0 && tfTitle == 0) continue;

        matchedTokens++;
        final docFreq = df[token] ?? 1;
        final idf = math.log(
          1.0 + (candidates.length - docFreq + 0.5) / (docFreq + 0.5),
        );

        if (tfBody > 0) {
          final denom =
              tfBody + k1 * (1 - b + b * (doc.bodyTokens.length / avgLen));
          score += idf * ((tfBody * (k1 + 1)) / denom);
        }
        if (tfHeading > 0) {
          score += idf * 3.0;
        }
        if (tfTitle > 0) {
          score += idf * 1.4;
        }
      }

      // Exact phrase/bigram boost (strong Vietnamese compound word matching).
      var matchedBigram = false;
      var matchedHeadingOrTitle = false;
      for (final token in effectiveTokens) {
        if ((doc.headingTermFreq[token] ?? 0) > 0 ||
            (doc.titleTermFreq[token] ?? 0) > 0) {
          matchedHeadingOrTitle = true;
          break;
        }
      }
      for (final bigram in queryBigrams) {
        if (doc.normalizedHeadings.contains(bigram)) {
          score += 7.5;
          matchedBigram = true;
          matchedHeadingOrTitle = true;
        } else if (doc.normalizedTitle.contains(bigram)) {
          score += 4.0;
          matchedBigram = true;
          matchedHeadingOrTitle = true;
        }
        if (doc.normalizedBody.contains(bigram)) {
          score += 3.5;
          matchedBigram = true;
        }
      }

      // Survival synonym group boost (word-boundary matched across Vietnamese/English).
      var matchedGroup = false;
      var matchedHeadingGroup = false;
      if (matchedSynonymGroups.isNotEmpty) {
        final paddedHeadings = ' ${doc.normalizedHeadings} ';
        final paddedBody = ' ${doc.normalizedBody} ';
        for (final group in matchedSynonymGroups) {
          final inHeading = group.any(
            (term) => _containsPhrase(paddedHeadings, term),
          );
          final inBody = group.any((term) => _containsPhrase(paddedBody, term));
          if (inHeading) {
            score += 18.0;
            matchedGroup = true;
            matchedHeadingGroup = true;
          } else if (inBody) {
            score += 3.5;
            matchedGroup = true;
          }
        }
      }

      if (_isOutlineOrCoverChunk(doc)) {
        score -= 20.0;
      }

      // Guard against question-only / blank form prompt stubs (e.g. NPS planning worksheets).
      final trimmedContent = doc.content.trim();
      final contentLines = trimmedContent
          .split('\n')
          .map((l) => l.trim())
          .where((l) => l.isNotEmpty)
          .toList();
      final questionLineCount = contentLines
          .where((l) => l.endsWith('?'))
          .length;
      final looksLikeWorksheetStub =
          (trimmedContent.length < 130 && trimmedContent.endsWith('?')) ||
          RegExp(r'\n\?\n').hasMatch(trimmedContent) ||
          (contentLines.length >= 2 &&
              questionLineCount * 2 >= contentLines.length) ||
          (trimmedContent.length < 90 && doc.normalizedHeadings.endsWith('?'));
      if (looksLikeWorksheetStub) continue;

      // Prevent the 101-chunk specialist snakebite manual from hijacking non-snake queries.
      final asksAboutSnake =
          _containsPhrase(paddedQuery, 'ran') ||
          _containsPhrase(paddedQuery, 'ran can') ||
          _containsPhrase(paddedQuery, 'ran doc') ||
          _containsPhrase(paddedQuery, 'noc doc') ||
          _containsPhrase(paddedQuery, 'snake') ||
          _containsPhrase(paddedQuery, 'snakebite');
      final isSnakeDoc =
          doc.normalizedTitle.contains('ran doc') ||
          doc.normalizedTitle.contains('ran can') ||
          doc.normalizedHeadings.contains('ran can') ||
          doc.normalizedHeadings.contains('ran doc') ||
          doc.normalizedHeadings.contains('khang noc') ||
          doc.normalizedHeadings.contains('ran luc') ||
          doc.normalizedHeadings.contains('ran ho');
      if (!asksAboutSnake && isSnakeDoc) {
        continue;
      }
      if (asksAboutSnake &&
          !isSnakeDoc &&
          !RegExp(
            r'\b(?:ran|snake|snakebite)\b',
          ).hasMatch(doc.normalizedBody)) {
        continue;
      }

      // Keep "insect in ear" guidance strictly for ear queries.
      final asksAboutEar =
          _containsPhrase(paddedQuery, 'tai') ||
          _containsPhrase(paddedQuery, 'ear');
      if (!asksAboutEar && doc.normalizedHeadings.contains('chui vao tai')) {
        continue;
      }

      // Keep lightning/thunderstorm chunks from hijacking unrelated weather/porter/darkness queries.
      final asksAboutStormOrLightning =
          _containsPhrase(paddedQuery, 'set') ||
          _containsPhrase(paddedQuery, 'sam') ||
          _containsPhrase(paddedQuery, 'chop') ||
          _containsPhrase(paddedQuery, 'giong') ||
          _containsPhrase(paddedQuery, 'dong bao') ||
          _containsPhrase(paddedQuery, 'mua lon') ||
          _containsPhrase(paddedQuery, 'lightning') ||
          _containsPhrase(paddedQuery, 'thunder') ||
          _containsPhrase(paddedQuery, 'storm');
      final isLightningDoc =
          doc.normalizedTitle.contains('sam set') ||
          doc.normalizedTitle.contains('lightning') ||
          doc.normalizedTitle.contains('thunderstorm') ||
          doc.normalizedHeadings.contains('tu set') ||
          doc.normalizedHeadings.contains('set danh');
      if (!asksAboutStormOrLightning && isLightningDoc) {
        continue;
      }

      // Do not suggest CPR chest compressions for conscious chest-pain/shortness-of-breath queries.
      final asksAboutUnconsciousOrCpr =
          _containsPhrase(paddedQuery, 'bat tinh') ||
          _containsPhrase(paddedQuery, 'ngat') ||
          _containsPhrase(paddedQuery, 'ngat xiu') ||
          _containsPhrase(paddedQuery, 'khong tho') ||
          _containsPhrase(paddedQuery, 'ngung tho') ||
          _containsPhrase(paddedQuery, 'ngung tim') ||
          _containsPhrase(paddedQuery, 'ep tim') ||
          _containsPhrase(paddedQuery, 'cpr') ||
          _containsPhrase(paddedQuery, 'duoi nuoc') ||
          _containsPhrase(paddedQuery, 'dien giat') ||
          _containsPhrase(paddedQuery, 'unconscious');
      final isCprChunk =
          doc.normalizedHeadings.contains('ep tim') ||
          doc.normalizedHeadings.contains('khong tho binh thuong') ||
          doc.normalizedHeadings.contains('ho hap nhan tao') ||
          doc.normalizedHeadings.contains('hoi suc tim phoi');
      if (!asksAboutUnconsciousOrCpr && isCprChunk) {
        score -= 22.0;
      }

      // Prevent heat-illness chunks from hijacking altitude sickness, seizures, or compass/map queries.
      final asksAboutHeatOrDehydration =
          _containsPhrase(paddedQuery, 'say nang') ||
          _containsPhrase(paddedQuery, 'say nong') ||
          _containsPhrase(paddedQuery, 'soc nhiet') ||
          _containsPhrase(paddedQuery, 'nang') ||
          _containsPhrase(paddedQuery, 'nong') ||
          _containsPhrase(paddedQuery, 'kiet suc') ||
          _containsPhrase(paddedQuery, 'chuot rut') ||
          _containsPhrase(paddedQuery, 'vop be') ||
          _containsPhrase(paddedQuery, 'uong nuoc') ||
          _containsPhrase(paddedQuery, 'mat nuoc') ||
          _containsPhrase(paddedQuery, 'khat nuoc') ||
          _containsPhrase(paddedQuery, 'chong mat') ||
          _containsPhrase(paddedQuery, 'heat') ||
          _containsPhrase(paddedQuery, 'dehydration');
      final isHeatDoc =
          doc.normalizedTitle.contains('heat') ||
          doc.normalizedHeadings.contains('say nang') ||
          doc.normalizedHeadings.contains('moi truong nong') ||
          doc.normalizedHeadings.contains('phat ban do nhiet') ||
          doc.normalizedHeadings.contains('chuot rut do nhiet') ||
          doc.normalizedHeadings.contains('trung nhiet') ||
          doc.normalizedHeadings.contains('met nhiet');
      if (!asksAboutHeatOrDehydration && isHeatDoc) {
        continue;
      }

      // Disambiguate Vietnamese homographs after diacritic stripping ("bỏng" vs "bong gân").
      final isBurnQuery =
          (RegExp(r'\bbỏng\b', caseSensitive: false).hasMatch(question) ||
              _containsPhrase(paddedQuery, 'bi bong') ||
              _containsPhrase(paddedQuery, 'bong nuoc') ||
              _containsPhrase(paddedQuery, 'bong lua') ||
              _containsPhrase(paddedQuery, 'bong hoa chat') ||
              _containsPhrase(paddedQuery, 'so cuu bong') ||
              _containsPhrase(paddedQuery, 'burn') ||
              _containsPhrase(paddedQuery, 'burns')) &&
          !_containsPhrase(paddedQuery, 'bong gan');
      final isSprainQuery =
          _containsPhrase(paddedQuery, 'bong gan') ||
          _containsPhrase(paddedQuery, 'trat khop') ||
          _containsPhrase(paddedQuery, 'sprain');
      if (isBurnQuery &&
          (doc.normalizedHeadings.contains('bong gan') ||
              doc.normalizedBody.contains('bong gan'))) {
        score -= 25.0;
      } else if (isSprainQuery &&
          (doc.normalizedHeadings.contains('cap cuu bong') ||
              doc.normalizedBody.contains('vet bong'))) {
        score -= 25.0;
      }

      // Keep nosebleed / ear-bleed chunks out of general severe bleeding queries.
      final asksAboutNoseOrEar =
          _containsPhrase(paddedQuery, 'chay mau cam') ||
          _containsPhrase(paddedQuery, 'mau cam') ||
          _containsPhrase(paddedQuery, 'mui') ||
          _containsPhrase(paddedQuery, 'tai');
      if (!asksAboutNoseOrEar &&
          (doc.normalizedHeadings.contains('chay mau cam') ||
              doc.normalizedHeadings.contains('chay mau tai'))) {
        score -= 20.0;
      }

      // Keep rabies / dog-bite chunks strictly for mammal-bite queries.
      final asksAboutMammalBite =
          _containsPhrase(paddedQuery, 'cho') ||
          _containsPhrase(paddedQuery, 'meo') ||
          _containsPhrase(paddedQuery, 'khi') ||
          _containsPhrase(paddedQuery, 'dai') ||
          _containsPhrase(paddedQuery, 'dong vat');
      if (!asksAboutMammalBite &&
          (doc.normalizedHeadings.contains('dong vat can') ||
              doc.normalizedBody.contains('virus dai') ||
              doc.normalizedBody.contains('cho can'))) {
        continue;
      }

      // Keep bee-sting chunks strictly for bee/wasp queries (avoid matching generic hives/rashes).
      final asksAboutBeeSting =
          _containsPhrase(paddedQuery, 'ong') ||
          _containsPhrase(paddedQuery, 'ong dot') ||
          _containsPhrase(paddedQuery, 'ong cham') ||
          _containsPhrase(paddedQuery, 'ong chich') ||
          _containsPhrase(paddedQuery, 'voi chich') ||
          _containsPhrase(paddedQuery, 'bee') ||
          _containsPhrase(paddedQuery, 'wasp');
      if (!asksAboutBeeSting &&
          (doc.normalizedHeadings.contains('ong cham') ||
              doc.normalizedHeadings.contains('ong dot'))) {
        continue;
      }

      // Keep drowning chunks strictly for drowning/water-immersion queries.
      final asksAboutDrowning =
          _containsPhrase(paddedQuery, 'duoi nuoc') ||
          _containsPhrase(paddedQuery, 'chet duoi') ||
          _containsPhrase(paddedQuery, 'ngat nuoc') ||
          _containsPhrase(paddedQuery, 'roi xuong suoi') ||
          _containsPhrase(paddedQuery, 'drowning');
      if (!asksAboutDrowning &&
          (doc.normalizedHeadings.contains('chet duoi') ||
              doc.normalizedHeadings.contains('duoi nuoc'))) {
        continue;
      }

      // Disambiguate "cháy rừng" (wildfire) vs "chảy máu" (bleeding) and skin blisters vs landslide ground cracks.
      final isWildfireQuery =
          RegExp(r'\bcháy\b', caseSensitive: false).hasMatch(question) ||
          _containsPhrase(paddedQuery, 'chay rung');
      if (isWildfireQuery &&
          (doc.normalizedHeadings.contains('chay mau') ||
              doc.normalizedHeadings.contains('cam mau'))) {
        continue;
      }
      final asksAboutSkinBlister =
          _containsPhrase(paddedQuery, 'phong rop') ||
          _containsPhrase(paddedQuery, 'blister');
      if (asksAboutSkinBlister &&
          (doc.normalizedTitle.contains('landslide') ||
              doc.normalizedTitle.contains('sat lo') ||
              doc.normalizedTitle.contains('dat lo') ||
              doc.normalizedBody.contains('lu luy'))) {
        continue;
      }

      // Keep electric-shock chunks strictly for electrical queries.
      final asksAboutElectricity =
          _containsPhrase(paddedQuery, 'dien') ||
          _containsPhrase(paddedQuery, 'dien giat') ||
          _containsPhrase(paddedQuery, 'electric');
      if (!asksAboutElectricity &&
          doc.normalizedHeadings.contains('dien giat')) {
        continue;
      }

      // Keep water-disinfection chunks out of unrelated cooking/campfire queries.
      final asksAboutWater =
          _containsPhrase(paddedQuery, 'nuoc') ||
          _containsPhrase(paddedQuery, 'suoi') ||
          _containsPhrase(paddedQuery, 'loc') ||
          _containsPhrase(paddedQuery, 'dun soi') ||
          _containsPhrase(paddedQuery, 'khu trung') ||
          _containsPhrase(paddedQuery, 'water') ||
          _containsPhrase(paddedQuery, 'purify');
      if (!asksAboutWater &&
          (doc.normalizedTitle.contains('drinking water') ||
              doc.normalizedHeadings.contains('nuoc uong') ||
              doc.normalizedHeadings.contains('khu trung dung cach'))) {
        continue;
      }

      if (_isActionableFirstAidQuery(normalizedQuery)) {
        if (_isTheoryOnlyHeading(doc.normalizedHeadings)) {
          score -= 10.0;
        } else if (_isTreatmentHeadingOrBody(doc)) {
          score += 6.0;
        }
      }

      final hasLexicalCoverage = effectiveTokens.length <= 1
          ? matchedTokens == 1 && matchedHeadingOrTitle && score >= 5.0
          : (matchedHeadingOrTitle &&
                    matchedTokens >= 2 &&
                    (matchedBigram ||
                        matchedTokens / effectiveTokens.length >= 0.5) &&
                    score >= 8.0) ||
                (matchedTokens >= 3 &&
                    matchedBigram &&
                    matchedTokens / effectiveTokens.length >= 0.6 &&
                    score >= 11.0);
      // When the query names a specific survival/medical topic (synonym group),
      // require an actual topic match (never fall back to incidental words).
      final passesRelevance =
          focus != null ||
          (matchedSynonymGroups.isNotEmpty
              ? (matchedGroup && score >= 4.0)
              : hasLexicalCoverage);

      if (passesRelevance) {
        // Only apply checklist/locale tie-breaker bonuses AFTER relevance passes.
        final listBonus =
            RegExp(
              r'\b1\.\s+[\s\S]+?\b2\.\s+[\s\S]+?\b3\.\s+',
            ).hasMatch(doc.content)
            ? 8.0
            : 0.0;
        final prefersVietnamese = _looksVietnameseQuery(question, rawTokens);
        final localeBonus = prefersVietnamese && doc.locale == 'vi' ? 2.0 : 0.0;
        scored.add((
          doc: doc,
          score: score + listBonus + localeBonus,
          preferred: focus?.prefers(passage) == true,
          matchedGroup: matchedGroup,
          matchedHeadingGroup: matchedHeadingGroup,
        ));
      }
    }

    if (scored.isEmpty) return null;
    scored.sort((left, right) {
      if (left.preferred != right.preferred) return left.preferred ? -1 : 1;
      return right.score.compareTo(left.score);
    });

    final queryIsVietnamese = _looksVietnameseQuery(question, rawTokens);

    final best = scored.first;
    final selected = <_IndexedDoc>[best.doc];
    final origin = best.doc.source;
    if (focus != null && focus.hasSupplement && origin != null) {
      // Keep separate citations when a first-aid procedure and transport
      // advice are different sections of the same published document.
      final related = candidates.where((doc) {
        final source = doc.source;
        return source != null &&
            source.chunkSetId == origin.chunkSetId &&
            source.documentVersionId == origin.documentVersionId &&
            source.chunkIndex > origin.chunkIndex &&
            source.chunkIndex <= origin.chunkIndex + 2 &&
            doc.locale == best.doc.locale &&
            focus.supplements(doc.passageFor(focus));
      }).firstOrNull;
      if (related != null) selected.add(related);
    }
    if (focus == null && scored.length > 1) {
      final second = scored[1];
      final compatibleTopic = !best.matchedHeadingGroup || second.matchedGroup;
      if (compatibleTopic &&
          second.score >= 5.0 &&
          second.score >= best.score * 0.78) {
        selected.add(second.doc);
      }
    }

    final entriesBySetAndIndex = <String, OfflineKnowledgeChunk>{
      for (final entry in entries)
        '${entry.chunkSetId}:${entry.chunkIndex}': entry,
    };

    final sections = <String>[];
    final sources = <SurvivalChatSource>[];
    final includedChunkIds = <String>{};
    var totalLength = 0;

    for (final item in selected) {
      final source = item.source;
      if (source != null && includedChunkIds.contains(source.chunkId)) {
        continue;
      }
      final heading = cleanOfflineHeading(item.headingLabel);
      final body = _displayExcerpt(
        focus?.excerpt?.call(item.content) ?? item.content,
        item.locale,
      );
      if (body.isEmpty) continue;

      final untranslatedEnglishNote = queryIsVietnamese && item.locale != 'vi'
          ? '[Trích tài liệu gốc tiếng Anh — chế độ ngoại tuyến chưa có bản dịch]\n'
          : '';
      final blockBuffer = StringBuffer(
        heading.isNotEmpty
            ? '$untranslatedEnglishNote$heading\n$body'
            : '$untranslatedEnglishNote$body',
      );
      final itemSources = <SurvivalChatSource>[?source];

      // Stitch an adjacent continuation chunk when PDF splitting broke a
      // procedure across consecutive chunks (e.g., "a. Chuẩn bị:" -> "b. Tiến hành:").
      if (source != null) {
        final currentChunk =
            entriesBySetAndIndex['${source.chunkSetId}:${source.chunkIndex}'];
        final nextChunk =
            entriesBySetAndIndex['${source.chunkSetId}:${source.chunkIndex + 1}'];
        if (currentChunk != null &&
            nextChunk != null &&
            focus?.excerpt == null &&
            nextChunk.documentVersionId == currentChunk.documentVersionId &&
            nextChunk.locale == currentChunk.locale &&
            !includedChunkIds.contains(nextChunk.chunkId) &&
            _shouldStitchNextChunk(currentChunk, nextChunk) &&
            (focus == null ||
                focus.matches(
                  normalizeVietnameseText(
                    '${nextChunk.headings.join(' ')} ${nextChunk.content}',
                  ),
                  normalizeVietnameseText(nextChunk.title),
                ))) {
          final nextHeading = nextChunk.headings.isNotEmpty
              ? cleanOfflineDisplayText(nextChunk.headings.join(' · '))
              : '';
          final nextBody = _displayExcerpt(nextChunk.content, nextChunk.locale);
          if (nextBody.isNotEmpty) {
            final appendHeading =
                nextHeading.isNotEmpty && nextHeading != heading;
            blockBuffer.write(
              appendHeading ? '\n\n$nextHeading\n$nextBody' : '\n$nextBody',
            );
            itemSources.add(nextChunk.toSurvivalChatSource());
          }
        }
      }

      final block = blockBuffer.toString();
      if (sections.isNotEmpty &&
          totalLength + block.length + 2 > _maxAnswerChars) {
        break;
      }
      sections.add(block);
      totalLength += block.length + 2;
      for (final itemSource in itemSources) {
        if (includedChunkIds.add(itemSource.chunkId)) {
          sources.add(itemSource);
        }
      }
    }

    if (sections.isEmpty) return null;
    final answerText = sections.join('\n\n');
    return OfflineKnowledgeSearchResult(
      answerText: answerText.length <= _maxAnswerChars
          ? answerText
          : '${answerText.substring(0, _maxAnswerChars - 1)}…',
      sources: List.unmodifiable(sources),
      packVersion: packVersion,
      matchedChunkCount: sections.length,
    );
  }
}

// A translated document can still contain an isolated foreign emergency
// number in a diagram or a second instruction. Keep the local call wording.
final _foreignEmergencyLabel = RegExp(r'\s*\(911 trong tài liệu gốc\)');
final _foreignCall = RegExp(r'\bgọi 911\b', caseSensitive: false);
final _altitudePair = RegExp(
  r'(\d{1,2}[.,]?\d{3})\s*mét\s*\((\d{1,2}[.,]?\d{3})\s*feet\)',
  caseSensitive: false,
);

String _displayExcerpt(String raw, String locale) {
  final text = cleanOfflineDisplayText(raw);
  if (locale != 'vi') return text;
  final local = text.contains('911 trong tài liệu gốc')
      ? text
            .split('\n')
            .where((line) => line.trim() != '911')
            .join('\n')
            .replaceAll(_foreignEmergencyLabel, '')
            .replaceAll(_foreignCall, 'gọi số khẩn cấp tại địa phương')
      : text;
  // Never infer a corrected threshold from two incompatible source units.
  return local
      .split('\n')
      .map((line) {
        final pair = _altitudePair.firstMatch(line);
        if (pair == null || !line.contains('đun sôi')) return line;
        int amount(int index) =>
            int.parse(pair[index]!.replaceAll(RegExp('[.,]'), ''));
        final metres = amount(1);
        final feetAsMetres = amount(2) * 0.3048;
        if ((metres - feetAsMetres).abs() <= metres * 0.05) return line;
        final start = line.lastIndexOf('. ', pair.start);
        final prefix = start < 0 ? '' : '${line.substring(0, start + 1)}\n';
        return '$prefix[Hai mốc độ cao trong tài liệu không khớp. Chưa xác định được thời gian đun cho vùng núi cao.]';
      })
      .join('\n');
}

class _IndexedDoc {
  String passageFor(OfflineTopic? topic) {
    final extract = topic?.excerpt;
    final passage = '$normalizedHeadings $normalizedBody';
    if (extract == null) return passage;
    if (!topic!.mightMatch(passage)) return '';
    final body = normalizeVietnameseText(extract(content));
    return body.isEmpty ? '' : '$normalizedHeadings $body';
  }

  _IndexedDoc({
    required this.locale,
    required this.headingLabel,
    required this.content,
    required this.normalizedTitle,
    required this.normalizedHeadings,
    required this.normalizedBody,
    required this.bodyTokens,
    required this.bodyTermFreq,
    required this.headingTermFreq,
    required this.titleTermFreq,
    required this.uniqueTokens,
    required this.source,
  });

  factory _IndexedDoc.fromChunk(OfflineKnowledgeChunk chunk) {
    final headingLabel = chunk.headings.isNotEmpty
        ? chunk.headings.join(' · ')
        : chunk.title;
    return _IndexedDoc._build(
      locale: chunk.locale,
      headingLabel: headingLabel,
      content: chunk.content,
      title: chunk.title,
      headings: chunk.headings.join(' '),
      source: chunk.toSurvivalChatSource(),
    );
  }

  factory _IndexedDoc.fromTripGuide(OfflineGuide guide, int index) {
    return _IndexedDoc._build(
      locale: 'vi',
      headingLabel: guide.topic,
      content: guide.content,
      title: guide.sourceTitle,
      headings: guide.topic,
      source: null,
    );
  }

  factory _IndexedDoc._build({
    required String locale,
    required String headingLabel,
    required String content,
    required String title,
    required String headings,
    required SurvivalChatSource? source,
  }) {
    final normTitle = normalizeVietnameseText(title);
    final normHeadings = normalizeVietnameseText(headings);
    final normBody = normalizeVietnameseText(content);

    final bodyTokens = normBody
        .split(' ')
        .where((t) => t.length >= 2 && !_vietnameseStopWords.contains(t))
        .toList();
    final headingTokens = normHeadings
        .split(' ')
        .where((t) => t.length >= 2 && !_vietnameseStopWords.contains(t))
        .toList();
    final titleTokens = normTitle
        .split(' ')
        .where((t) => t.length >= 2 && !_vietnameseStopWords.contains(t))
        .toList();

    Map<String, int> freq(List<String> tokens) {
      final map = <String, int>{};
      for (final token in tokens) {
        map[token] = (map[token] ?? 0) + 1;
      }
      return map;
    }

    final bodyFreq = freq(bodyTokens);
    final headingFreq = freq(headingTokens);
    final titleFreq = freq(titleTokens);
    final unique = <String>{
      ...bodyFreq.keys,
      ...headingFreq.keys,
      ...titleFreq.keys,
    };

    return _IndexedDoc(
      locale: locale,
      headingLabel: headingLabel,
      content: content,
      normalizedTitle: normTitle,
      normalizedHeadings: normHeadings,
      normalizedBody: normBody,
      bodyTokens: bodyTokens,
      bodyTermFreq: bodyFreq,
      headingTermFreq: headingFreq,
      titleTermFreq: titleFreq,
      uniqueTokens: unique,
      source: source,
    );
  }

  final String locale;

  final String headingLabel;
  final String content;
  final String normalizedTitle;
  final String normalizedHeadings;
  final String normalizedBody;
  final List<String> bodyTokens;
  final Map<String, int> bodyTermFreq;
  final Map<String, int> headingTermFreq;
  final Map<String, int> titleTermFreq;
  final Set<String> uniqueTokens;
  final SurvivalChatSource? source;
}

abstract class SurvivalOfflineKnowledgeStorage {
  Future<String?> read();
  Future<void> write(String contents);
}

class OfflineFsKnowledgeStorage implements SurvivalOfflineKnowledgeStorage {
  @override
  Future<String?> read() => readOfflineKnowledgePackRaw();

  @override
  Future<void> write(String contents) => writeOfflineKnowledgePackRaw(contents);
}

class SurvivalOfflineKnowledgeStore {
  SurvivalOfflineKnowledgeStore({SurvivalOfflineKnowledgeStorage? storage})
    : _storage = storage ?? OfflineFsKnowledgeStorage();

  final SurvivalOfflineKnowledgeStorage _storage;
  SurvivalOfflineKnowledgePack? _cached;
  List<_IndexedDoc>? _index;
  bool _loaded = false;

  bool get hasLoadedPack => _cached != null && _cached!.entries.isNotEmpty;

  Future<SurvivalOfflineKnowledgePack?> load() async {
    if (_loaded) return _cached;
    final raw = await _storage.read();
    _loaded = true;
    if (raw == null || raw.trim().isEmpty) {
      _cached = null;
      return null;
    }
    _cached = SurvivalOfflineKnowledgePack.tryParseJsonString(raw);
    return _cached;
  }

  Future<bool> hasPack() async {
    final pack = await load();
    return pack != null && pack.entries.isNotEmpty;
  }

  Future<OfflineKnowledgePackMeta?> meta() async => (await load())?.meta;

  Future<SurvivalOfflineKnowledgePack> save(
    SurvivalOfflineKnowledgePack pack,
  ) async {
    await _storage.write(pack.toJsonString());
    _index = null;
    _cached = pack;
    _loaded = true;
    return pack;
  }

  Future<SurvivalOfflineKnowledgePack> syncFromApi(
    SurvivalChatApi api, {
    required String account,
  }) async {
    final pack = await api.fetchOfflineKnowledgePack(account: account);
    return save(pack);
  }

  Future<OfflineKnowledgeSearchResult?> search(
    String question, {
    List<OfflineGuide> tripGuides = const [],
  }) async {
    final pack = await load();
    if (pack != null && pack.entries.isNotEmpty) {
      // Only cache published pack entries. Trip guides are account-specific
      // and must be supplied anew for every request.
      final index = _index ??= pack.entries.map(_IndexedDoc.fromChunk).toList();
      return pack._search(question, tripGuides, index: index);
    }
    if (tripGuides.isEmpty) return null;
    final virtualPack = SurvivalOfflineKnowledgePack(
      schemaVersion: 1,
      packVersion: 'trip-guides',
      generatedAt: DateTime.now().toUtc().toIso8601String(),
      documentCount: 0,
      chunkCount: 0,
      entries: const [],
      syncedAt: DateTime.now().toUtc(),
    );
    return virtualPack.search(question, tripGuides: tripGuides);
  }
}

final _outlineOrCoverPattern = RegExp(
  r'(?:^|\s)(?:muc luc|tong quan\b.*dich te|pgs\.?\s*ts|truong bo mon|table of contents)',
  caseSensitive: false,
);

final _publisherOrReferenceBodyPattern = RegExp(
  r'(?:\bisbn\b|mua sach tai|hieu sach uy tin|bang anh\s*\(goi|phien ban tai xuong mien phi|all rights reserved)',
  caseSensitive: false,
);

final _referenceHeadingPattern = RegExp(
  r'^(?:tai lieu tham khao|thong tin them|references|muc luc|table of contents)$',
  caseSensitive: false,
);

bool _isOutlineOrCoverChunk(_IndexedDoc doc) {
  if (_publisherOrReferenceBodyPattern.hasMatch(doc.normalizedBody)) {
    return true;
  }
  if (_referenceHeadingPattern.hasMatch(doc.normalizedHeadings.trim())) {
    return true;
  }
  if (doc.normalizedBody.length < 30 &&
      !doc.normalizedBody.contains('buoc') &&
      !doc.normalizedBody.contains('goi')) {
    return true;
  }
  final source = doc.source;
  if (source != null &&
      source.chunkIndex == 0 &&
      _outlineOrCoverPattern.hasMatch(doc.normalizedBody)) {
    return true;
  }
  return false;
}

final _actionableQueryPattern = RegExp(
  r'\b(?:so cuu|cap cuu|xu ly|xu tri|lam sao|lam gi|cach|huong dan|loc nuoc|khu trung nuoc|dun soi|first aid|how to|treat)\b',
);

bool _isActionableFirstAidQuery(String normalizedQuery) =>
    _actionableQueryPattern.hasMatch(normalizedQuery);

final _theoryOnlyHeadingPattern = RegExp(
  r'^(?:\d+\s+)?(?:dinh nghia|nguyen nhan|phan loai|khai niem|tong quan|dich te|huong dan bo sung|thong tin bo sung|additional\b)|^khu trung khan cap nuoc uong$',
);

bool _isTheoryOnlyHeading(String normalizedHeadings) =>
    _theoryOnlyHeadingPattern.hasMatch(normalizedHeadings.trim());

final _symptomHeadingPattern = RegExp(
  r'\b(?:bieu hien|trieu chung|dau hieu|warning signs?|symptoms?)\b',
);

final _treatmentFollowUpHeadingPattern = RegExp(
  r'^(?:cach\s+)?(?:xu tri|xu ly|so cuu|cap cuu|what to do|treatment)\b',
);

final _treatmentHeadingPattern = RegExp(
  r'\b(?:xu tri|xu ly|so cuu|cap cuu|cach lam|tien hanh|co dinh|chan thuong nghiem trong|gay xuong va chan thuong|khu trung dung cach|phuong phap khu trung)\b',
);

bool _isTreatmentHeadingOrBody(_IndexedDoc doc) =>
    _treatmentHeadingPattern.hasMatch(doc.normalizedHeadings) ||
    doc.normalizedBody.contains('buoc 1') ||
    doc.normalizedBody.contains('co dinh') ||
    (doc.normalizedBody.contains('dun soi') &&
        doc.normalizedBody.contains('loc qua'));

final _vietnameseDiacriticPattern = RegExp(
  r'[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]',
  caseSensitive: false,
);

const _vietnameseAsciiHintTokens = <String>{
  'bi',
  'lac',
  'duong',
  'ran',
  'can',
  'nuoc',
  'chay',
  'mau',
  'gay',
  'xuong',
  'say',
  'nang',
  'soc',
  'nhiet',
  'sat',
  'giong',
  'cach',
  'cuu',
  'lam',
  'sao',
  'phai',
  'khong',
  'toi',
  'minh',
  'khi',
  'ngoai',
  'rung',
};

bool _looksVietnameseQuery(String rawQuestion, List<String> normalizedTokens) {
  if (_vietnameseDiacriticPattern.hasMatch(rawQuestion)) return true;
  return normalizedTokens.any(_vietnameseAsciiHintTokens.contains);
}

final survivalOfflineKnowledgeStoreProvider =
    Provider<SurvivalOfflineKnowledgeStore>(
      (ref) => SurvivalOfflineKnowledgeStore(),
    );

final survivalOfflineKnowledgeMetaProvider =
    FutureProvider.autoDispose<OfflineKnowledgePackMeta?>(
      (ref) => ref.watch(survivalOfflineKnowledgeStoreProvider).meta(),
    );
