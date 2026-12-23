import 'survival_web_knowledge_pack.dart';

RegExp _phrases(String alternatives) => RegExp('\\b(?:$alternatives)\\b');

class OfflineTopic {
  OfflineTopic(
    String query,
    String evidence, {
    String? exclude,
    String? prefer,
    String? excludeTitle,
    this.excerpt,
    String? supplement,
  }) : _query = _phrases(query),
       _evidence = _phrases(evidence),
       _exclude = exclude == null ? null : _phrases(exclude),
       _excludedTitle = excludeTitle == null ? null : _phrases(excludeTitle),
       _supplement = supplement == null ? null : _phrases(supplement),
       _preferred = prefer == null ? null : _phrases(prefer);

  final RegExp _query;
  final RegExp _evidence;
  final RegExp? _exclude;
  final RegExp? _preferred;
  final RegExp? _excludedTitle;
  final RegExp? _supplement;
  final String Function(String)? excerpt;
  bool get hasSupplement => _supplement != null;

  bool mightMatch(String passage) => _evidence.hasMatch(passage);

  bool matches(String passage, String title) =>
      _evidence.hasMatch(passage) &&
      !(_excludedTitle?.hasMatch(title) ?? false) &&
      !(_exclude?.hasMatch(passage) ?? false);

  bool supplements(String passage) =>
      (_supplement?.hasMatch(passage) ?? false) &&
      !(_exclude?.hasMatch(passage) ?? false);

  bool prefers(String passage) => _preferred?.hasMatch(passage) ?? false;
}

final _friction = OfflineTopic(
  'phong rop|rop (?:got )?chan|(?:bong|mun) nuoc|blisters?',
  'phong rop|rop (?:got )?chan|(?:bong|mun) nuoc do ma sat|blisters?',
  prefer: 'ma sat|giay|got chan|friction|feet|heel|shoes',
  exclude:
      'chay nang|ram nang|vet bong|nuoc soi|cap cuu bong|phat ban do nhiet|'
      'sunburn|burns?|heat rash|mat dat|via he|sat lo|landslide|bong gan|bong hoa chat',
);
final _foot = _phrases('chan|got|giay|tat chan|ma sat|feet|foot|heel|friction');
final _burnCause = _phrases(
  'bong do|nuoc soi|nuoc nong|chay nang|ram nang|hoa chat|lua|burns?|sunburn',
);

bool asksAboutFrictionBlisters(String question) {
  final text = normalizeVietnameseText(question);
  return _friction._query.hasMatch(text) &&
      _foot.hasMatch(text) &&
      !question.toLowerCase().contains('bỏng') &&
      !_burnCause.hasMatch(text);
}

// PDF columns and section boundaries are sometimes lost during extraction.
// Select complete lines from the same source, never complete a missing step.
String _beforeSection(String body, RegExp boundary) => body
    .split('\n')
    .takeWhile((line) => !boundary.hasMatch(normalizeVietnameseText(line)))
    .join('\n');

final _heatStrokeSection = RegExp(r'^soc nhiet\b');
final _otherBurnSection = RegExp(
  r'^(?:\d+ )*(?:cap cuu mot so truong hop bong dac biet|bong dien|bong hoa chat)\b',
);
final _bleachSection = RegExp(r'^khu trung nuoc bang thuoc tay\b');
final _speciesSection = RegExp(r'^truong hop (?:cho|meo) can\b');

// The same PDF may list household supplies and outdoor sources. Keep the
// warning about treating all sources together with the rivers/lakes paragraph.
final _surfaceWater = _phrases('nuoc tu (?:song|ho)|bat ke nguon nuoc');
String _surfaceWaterExcerpt(String body) {
  final lines = body.split('\n');
  final start = lines.indexWhere(
    (line) => _surfaceWater.hasMatch(normalizeVietnameseText(line)),
  );
  if (start == -1) return body;
  return lines
      .skip(start)
      .takeWhile(
        (line) => _surfaceWater.hasMatch(normalizeVietnameseText(line)),
      )
      .join('\n');
}

final _floodAction = _phrases(
  'di chuyen den noi cao|khong (?:duoc )?(?:co )?bang qua vung nuoc lu|khong di bo.{0,45}nuoc lu|tranh xa.{0,40}dong nuoc',
);
String _floodExcerpt(String body) {
  final actions = body
      .split('\n')
      .where((line) => _floodAction.hasMatch(normalizeVietnameseText(line)));
  return actions.isEmpty ? body : actions.join('\n');
}

// Use the self-contained wound care and escalation section when it follows a
// separate stinger-removal procedure. Do not apply bee guidance to hornets.
final _stingCare = RegExp(r'^rua (?:sach )?(?:vung|vet).{0,35}(?:chich|dot)\b');
String _stingExcerpt(String body) {
  final lines = body.split('\n');
  final care = lines.indexWhere(
    (line) => _stingCare.hasMatch(normalizeVietnameseText(line)),
  );
  if (care <= 0) return body;
  final section = lines.skip(care).join('\n');
  return _stingEscalation.hasMatch(normalizeVietnameseText(section))
      ? section
      : body;
}

final _stingEscalation = _phrases('co so y te|cap cuu|benh vien');
final _unsafeStingerRemoval = _phrases(
  'lay (?:ngoi|voi) (?:ong|chich).{0,50}(?:bang|dung) nhip|dung nhip.{0,32}(?:ngoi ong|voi chich)',
);

bool blocksOfflineFirstAidAdvice(String text) =>
    _unsafeStingerRemoval.hasMatch(normalizeVietnameseText(text));

String _hydrationExcerpt(String body) {
  final sentences = body.split(RegExp(r'(?<=[.!?])\s+'));
  return sentences
      .where(
        (sentence) =>
            _drinkInterval.hasMatch(normalizeVietnameseText(sentence)),
      )
      .join(' ');
}

const _drinkAdvice =
    'uong.{0,50}(?:nuoc|coc).{0,50}(?:phut|thuong xuyen|truoc khi cam thay khat)|drink.{0,55}minutes?';
final _drinkInterval = _phrases(_drinkAdvice);

final _heatExhaustion = OfflineTopic(
  'kiet suc (?:vi|do) (?:nong|nhiet)|heat exhaustion',
  'met nhiet|kiet suc (?:vi|do) (?:nhiet|nong)|heat exhaustion',
  prefer: 'khan mat|noi mat|cho mat|cool place',
  exclude: 'yeu to lam tang nguy co|risk factors',
  excerpt: (body) => _beforeSection(body, _heatStrokeSection),
);

final _seriousReaction = _phrases(
  'kho tho|nghet tho|sung luoi|sung hong|sung moi|kho nuot|bat tinh|ngat xiu',
);
final _stingOrAllergy = _phrases(
  'ong (?:vo ve|dat|dot|cham|chich)|con trung (?:dot|can)|di ung|phan ve',
);
final _heatDanger = _phrases('lo mo|lu lan|bat tinh|mat y thuc|hon me|co giat');
const _headHit = 'dap dau|chan thuong dau|va dau vao|head injur(?:y|ies)';
final _vomiting = _phrases('non|oi mua|vomiting');
final _severeReactionTopic = OfflineTopic(
  'soc phan ve|anaphylaxis',
  'soc phan ve|phan ung di ung nghiem trong|anaphylaxis',
  exclude: 'huyet thanh|khang noc',
);
final _headDangerTopic = OfflineTopic(
  _headHit,
  '(?:chan thuong (?:vung )?dau|chan dong nao|dap dau|head injury|concussion).{0,280}(?:non|oi mua|vomiting)',
);
final _heatDangerTopic = OfflineTopic(
  'say nang|say nong|soc nhiet|heat stroke',
  '(?:soc nhiet|say nang|say nong|heat stroke).{0,260}(?:goi|lam mat|call|cool)',
  exclude: 'cho uong|uong nuoc|give fluids|nhap tung ngum|give water',
);

OfflineTopic? _dangerTopic(String text) {
  if ((_heatDangerTopic._query.hasMatch(text) ||
          _heatExhaustion._query.hasMatch(text)) &&
      _heatDanger.hasMatch(text)) {
    return _heatDangerTopic;
  }
  if (_headDangerTopic._query.hasMatch(text) && _vomiting.hasMatch(text)) {
    return _headDangerTopic;
  }
  if (_severeReactionTopic._query.hasMatch(text) ||
      (_stingOrAllergy.hasMatch(text) && _seriousReaction.hasMatch(text))) {
    return _severeReactionTopic;
  }
  return null;
}

final _notCurrent = _phrases(
  'gia su|phong tranh|phong ngua|la gi|tim hieu|hom qua',
);
final _current = _phrases('dang|vua|bay gio|hien tai');
final _acuteIncident = _phrases(
  'mau chay (?:mai|hoai|khong dung|khong ngung)|an (?:nham|phai) nam doc|bi dien giat',
);
final _activeSlide = OfflineTopic(
  '(?:dat|da|taluy|ta luy|suon nui|duong) (?:dang |vua )(?:sat|lo|truot)|'
      'dang (?:bi )?sat lo|(?:dat|da) (?:do|sat|lo) xuong',
  '(?:sat lo|dat lo|da roi|landslide).{0,110}(?:roi khoi|tranh xa dong|thoat khoi|move away|out of the path)',
  exclude: 'chuan bi ngay|sau khi sat lo|lu luy',
);
final _fireReport = _phrases(
  'gap chay rung|rung dang chay|bi ket.{0,24}chay rung',
);
final _negatedDanger = RegExp(
  r'\b(?:khong|chua)(?: bi| co)? (?:kho tho|non|lo mo|lu lan|sung luoi|sung hong|sung moi|kho nuot|soc phan ve|dien giat)\b',
);

// These combinations must not fall through to routine advice for a sting,
// overheating or a minor fall. Keep the existing emergency policy in charge
// of protocols and user-facing actions.
bool hasOfflineDangerSigns(String question) {
  final text = normalizeVietnameseText(question);
  final report = text.replaceAll(_negatedDanger, '');
  if (_notCurrent.hasMatch(report) && !_current.hasMatch(report)) {
    return false;
  }
  return _dangerTopic(report) != null ||
      _acuteIncident.hasMatch(report) ||
      _activeSlide._query.hasMatch(report) ||
      _fireReport.hasMatch(report);
}

final _wasp = OfflineTopic(
  'ong vo ve|ong dat (?:chich|dot|cham)|hornet stings?|wasp stings?',
  'ong vo ve|ong dat|wasp stings?|hornet stings?|hornets?|wasps?',
);

String? missingOfflineSubject(String question) {
  final topic = offlineTopicFor(question);
  if (topic == _friction) return 'phồng rộp chân do ma sát';
  if (topic == _cramps) return 'chuột rút cơ khi vận động';
  if (topic == _wasp) return 'vết đốt của ong vò vẽ hoặc ong đất';
  return null;
}

final _topics = [
  _activeSlide,
  OfflineTopic(
    'duoi nuoc|chet duoi|ngat nuoc|drowning',
    'duoi nuoc|chet duoi|ngat nuoc|drowning',
    exclude: 'doc nguoc|vac nguoc|nuoc lu|ngap lut|floodwaters?',
  ),
  OfflineTopic(
    _headHit,
    'chan thuong (?:vung )?dau|chan dong nao|dap dau|head injur(?:y|ies)|concussion|spinal injur(?:y|ies)',
    prefer: 'chan dong nao|head injur(?:y|ies)|concussion',
  ),
  OfflineTopic(
    'dien giat|giat dien|electric shock',
    '(?:dien giat|giat dien|electric shock).{0,350}(?:khong cham|khong tiep xuc|ngat nguon dien|do not touch|turn off the power)',
    exclude: 'go nan nhan ra khoi|nhanh chong tach nan nhan',
  ),
  OfflineTopic(
    '(?:bi hoc|nghen thuc an|hoc di vat).{0,40}khong tho|khong tho.{0,40}(?:bi hoc|nghen thuc an|hoc di vat)',
    'vo lung|back blows|ep bung|an bung|abdominal thrusts',
  ),
  OfflineTopic(
    '(?:cho|meo|dong vat) (?:dai )?can|(?:dog|cat|animal) bites?',
    '(?:cho|meo|dong vat) can|virus dai|benh dai|rabies|animal bite',
    exclude: 'khong can tiem|chi can theo doi',
    excerpt: (body) => _beforeSection(body, _speciesSection),
  ),
  OfflineTopic(
    '(?:bui|cat|di vat).{0,28}(?:vao|trong) mat',
    'di vat (?:vao|trong) mat|foreign body in the eye|eye injur(?:y|ies)',
    prefer: 'rua mat bang nuoc sach|nuoc vo trung|rinse',
  ),
  OfflineTopic(
    'con trung.{0,24}(?:vao|trong) tai',
    'con trung.{0,24}(?:vao|trong) tai|insect in the ear',
    exclude: 'nho con|ruou vao tai|bom nuoc',
  ),
  OfflineTopic(
    '(?:ep tim|hoi suc tim phoi|cpr).{0,30}(?:nguoi lon|adult)|(?:nguoi lon|adult).{0,30}(?:ep tim|hoi suc tim phoi|cpr)',
    'ep tim|chest compressions|cpr',
    prefer: '100 (?:den )?120|5 (?:den )?6 cm',
    exclude: '1 3 be day|tre so sinh|infants?',
  ),
  OfflineTopic('chay nang|ram nang|sunburn', 'chay nang|ram nang|sunburn'),
  OfflineTopic(
    'bong hoa chat|bong dien|chemical burns?|electrical burns?',
    'bong hoa chat|bong dien|chemical burns?|electrical burns?',
  ),
  OfflineTopic(
    'bong lua|bong nuoc soi|vet bong|bi bong(?! gan)',
    'vet bong|cap cuu bong|so cuu bong|vung bong|burns?',
    excerpt: (body) => _beforeSection(body, _otherBurnSection),
  ),
  OfflineTopic('tieu chay|di ngoai nhieu', 'tieu chay|diarrh(?:ea|oea)'),
  OfflineTopic(
    'di ung|soc phan ve',
    'di ung nang|di ung thuc pham|phan ung di ung|soc phan ve|allergic reaction|anaphylaxis',
  ),
  OfflineTopic(
    '(?:lanh|ret) run|run.{0,12}vi lanh|ha than nhiet',
    'ha than nhiet|hypothermia|lam am co the',
    exclude: 'altitude sickness',
  ),
  OfflineTopic(
    'phong (?:tranh )?(?:say nang|say nong|soc nhiet)',
    'phong ngua benh do nhiet|phong (?:tranh )?say nang|thiet bi chong nang|prevent heat illness',
  ),
  OfflineTopic(
    'dau hieu mat nuoc|trieu chung mat nuoc',
    'dau hieu.{0,28}mat nuoc|trieu chung.{0,28}mat nuoc|signs of dehydration',
  ),
  OfflineTopic(
    'dau dau goi|dau goi bi dau',
    'dau dau goi|dau goi bi dau|knee pain',
  ),
  OfflineTopic('gai dam|dam gai', 'gai dam|dam gai|splinter|thorn'),
  OfflineTopic(
    'vat bam|dia bam|vat can vao chan',
    'vat bam|dia bam|vat can chan|leech',
  ),
  _wasp,
  OfflineTopic(
    'ong (?:mat )?(?:dot|chich|cham)',
    'ong (?:mat )?(?:dot|chich|cham)|bee stings?',
    excerpt: _stingExcerpt,
  ),
  OfflineTopic(
    'muoi dot|muoi can',
    'muoi dot|duoi muoi|chong muoi|mosquitoes?',
  ),
  OfflineTopic(
    'phong (?:tranh )?ran can|tranh bi ran can',
    'phong (?:tranh )?ran can|tranh bi ran can|prevent snake ?bites',
  ),
  OfflineTopic(
    'ran (?:[a-z]+ ){0,3}can|snake ?bites?',
    'bat dong|nam yen|immobili[sz]e|keep still|giu yen|khong di chuyen',
    exclude: 'ga ?ro phia tren|buoc ga ?ro|that ga ?ro',
    supplement:
        '(?:chuyen|dua).{0,60}(?:benh vien|co so y te).{0,95}(?:chi bi can|noc ran)',
  ),
  OfflineTopic(
    '(?:tui|hop|bo) (?:dung cu )?so cuu|first aid kit',
    '(?:tui|hop|bo) (?:dung cu )?so cuu.{0,60}(?:bao gom|can co|gom co|nen co)|first aid kit contents',
  ),
  OfflineTopic(
    'nuoc.{0,25}(?:hoa chat|kim loai nang)',
    'kim loai nang|chemical contaminants|heavy metals',
  ),
  OfflineTopic(
    'uong nuoc.{0,36}(?:bao lau|may phut|tan suat|thuong xuyen)|bao lau.{0,24}uong nuoc',
    _drinkAdvice,
    exclude: 'thuoc|dieu tri|nguoi benh|benh nhan',
    excerpt: _hydrationExcerpt,
  ),
  OfflineTopic(
    'nuoc (?:bi )?duc|loc nuoc|dun soi|dun nuoc|khu trung nuoc',
    'dun soi|loc nuoc|loc qua|lang can|boil(?:ing)? water|water filter',
    prefer: 'dun soi.{0,32}(?:phut|giay)|loc qua|lang can',
    excerpt: (body) => _beforeSection(body, _bleachSection),
  ),
  OfflineTopic(
    'tim nguon nuoc|het nuoc|nuoc (?:suoi|song|ho).{0,24}trong.{0,25}uong|uong (?:thang|truc tiep) nuoc (?:suoi|song|ho)',
    'tim (?:kiem )?(?:cac )?nguon nuoc|nuoc tu song|water sources?',
    prefer: 'bat ke nguon nuoc',
    excerpt: _surfaceWaterExcerpt,
  ),
  OfflineTopic(
    '(?:nuoc|suoi)(?: [a-z]+){0,5} dang (?:nhanh|cao)|lu quet|lu ong|ngap nuoc|suoi chay xiet',
    'noi cao hon|dat cao|higher ground|tranh xa.{0,32}chay xiet|khong (?:duoc )?(?:co )?bang qua vung nuoc lu',
    excerpt: _floodExcerpt,
  ),
  OfflineTopic(
    '(?:dau hieu|nhan biet).{0,28}(?:sat lo|dat lo)',
    'vet nut|dat di chuyen|cracks|warning signs',
    exclude: 'lu luy',
  ),
  OfflineTopic(
    'sat lo|dat lo|dat da (?:dang )?sat',
    'sat lo|lo dat|dat lo|landslides?',
    exclude: 'lu luy',
    prefer: 'di tan|so tan|tranh xa|evacuate',
  ),
  OfflineTopic(
    '(?:cay cao|goc cay).{0,28}(?:set|giong)|(?:set|giong).{0,28}(?:cay cao|goc cay)',
    'cay cao|cay don doc|isolated tree',
  ),
  OfflineTopic(
    'tieng sam|nghe sam|sam ren|sam set|co set|giong set|set danh|lightning',
    'tieng sam|sam set|giong set|set danh|lightning|thunder',
    exclude: 'tim hieu them ve|truy cap trang web',
  ),
  OfflineTopic(
    '(?:bao|gui|chia se) (?:vi tri|toa do)',
    'toa do|vi tri cuoi|gps coordinates|last known location',
  ),
  OfflineTopic(
    'bao hieu|mat song|khong co song|tin hieu cau cuu',
    'tin hieu cau cuu|sos|signal for help|whistle',
  ),
  OfflineTopic(
    '(?:dong doi|doan|nhom).{0,20}di cham|giu doi hinh|di cung nhom',
    'o gan nhau|dong hanh|toc do cua|stay together|slowest',
  ),
  OfflineTopic(
    'quay dau.{0,30}(?:dinh|leo|nui|rung)|quay ve hay di tiep',
    'nen quay lai|dung hanh trinh|turn back|turn around',
  ),
  OfflineTopic(
    '(?:chuyen di|lich trinh).{0,48}nguoi than|bao lich trinh|chia se ke hoach chuyen di',
    'nguoi (?:dang )?tin cay|nguoi lien he tin cay|trusted contact',
  ),
  OfflineTopic(
    'dinh huong.{0,36}(?:dien thoai|rung|nui)|dien thoai het pin.{0,28}dinh huong',
    'la ban|ban do giay|compass',
  ),
  OfflineTopic(
    '(?:dung|doc|su dung) (?:la ban|ban do)',
    'kim la ban|huong bac|duong dong muc|compass needle',
  ),
  OfflineTopic(
    '(?:leu|cam trai).{0,24}(?:bi lanh|giu am)',
    'tui ngu|tam lot cach nhiet|sleeping pad',
    exclude: 'chan thuong',
  ),
  OfflineTopic(
    'thit tuoi|thuc pham tuoi',
    'thit tuoi|thuc pham tuoi|perishable food',
  ),
  OfflineTopic(
    '(?:sap toi|troi toi).{0,35}(?:cam trai|duong mon)',
    'troi toi|sap toi|after dark|nightfall',
  ),
  OfflineTopic(
    'do ngu|tui ngu',
    'tui ngu|sleeping bags?',
    exclude: 'chan thuong nhe',
  ),
  OfflineTopic(
    'cam trai.{0,24}(?:bo suoi|gan suoi|sat suoi)',
    'cach xa suoi|cach nguon nuoc|(?:feet|meters) (?:away )?from water',
    exclude: 'toilets|human waste',
  ),
  OfflineTopic(
    'chon (?:cho|noi|vi tri|dia diem) (?:dung leu|cam trai)',
    'cho dung leu|diem cam trai|choose (?:an? )?(?:established|campsite)',
  ),
  OfflineTopic(
    '(?:di ve sinh|nha ve sinh).{0,32}(?:cam trai|rung|trekking)',
    'di ve sinh|chat thai cua nguoi|human waste|catholes',
    prefer: 'catholes|dispose of waste',
  ),
  OfflineTopic(
    'cat (?:giu )?(?:do an|thuc an|thuc pham)',
    'cat (?:giu )?(?:do an|thuc an|thuc pham)|food storage|bear canister',
    prefer: 'bear resistant|bear canister',
  ),
  OfflineTopic('(?:bep|nau an).{0,24}leu', 'trong leu|inside (?:the |a )?tent'),
  OfflineTopic(
    'neo leu|chang leu|leu.{0,30}(?:ngam nuoc|chong tham)',
    'neo leu|chang leu|coc leu|guy ?lines?|rainfly',
  ),
  OfflineTopic(
    'dap (?:tat )?lua trai',
    'dap (?:tat )?lua|extinguish|drown the fire',
  ),
  OfflineTopic('chay rung', 'thoat.{0,24}chay rung|wildfire evacuation'),
  OfflineTopic(
    '(?:mang|chuan bi) (?:do an|thuc pham).{0,36}(?:di rung|trekking|cam trai)',
    'thuc pham du phong|do an nhe|trail snacks',
    exclude: 'chan thuong nhe',
  ),
  OfflineTopic(
    'truoc khi (?:di bo|leo nui|di rung|trekking)|chuan bi.{0,24}di mot minh',
    'truoc khi khoi hanh|truoc khi di|ke hoach du phong|plan ahead',
  ),
  OfflineTopic(
    '(?:trekking|di rung|leo nui).{0,30}(?:mang|dem) (?:theo )?(?:nhung )?gi|(?:mon do|vat dung|do dung) thiet yeu',
    'vat dung thiet yeu|do dung thiet yeu|ten essentials|danh sach do',
    prefer:
        '1 .{1,70} 2 .{1,70} 3 .{1,70} 4|den pin.{0,100}(?:dao|diem|thuc pham)',
  ),
];

OfflineTopic? offlineTopicFor(String question) {
  final text = normalizeVietnameseText(question);
  final danger = _dangerTopic(text.replaceAll(_negatedDanger, ''));
  if (danger != null) return danger;
  if (asksAboutFrictionBlisters(question)) return _friction;
  if (_heatExhaustion._query.hasMatch(text) &&
      !_heatDangerTopic._query.hasMatch(text)) {
    return _heatExhaustion;
  }
  for (final topic in _topics) {
    if (topic._query.hasMatch(text)) return topic;
  }
  if (_cramps._query.hasMatch(text) && !_heat.hasMatch(text)) return _cramps;
  return null;
}

final _cramps = OfflineTopic(
  'chuot rut|vop be|vot be|muscle cramps?',
  'chuot rut|vop be|muscle cramps?',
  exclude: 'do nhiet|moi truong nong|say nang|soc nhiet|heat cramps?|bong gan',
  excludeTitle: 'heat|nhiet|say nang|say nong',
);
final _heat = _phrases('nhiet|troi nong|troi nang|say nang|nang gat|nong buc');
