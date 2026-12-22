type SupportedLanguage = "vi" | "en";
type LanguageAliases = Record<SupportedLanguage, readonly string[]>;
type Concept = LanguageAliases & { evidence?: LanguageAliases };

// Concepts are corroborating signals. Only the original excerpt can support the answer.
const CONCEPTS: readonly Concept[] = [
	{
		vi: ["thời tiết", "dự báo thời tiết", "trời mưa"],
		en: ["weather", "weather forecast", "forecast", "rain", "raining", "rainy"],
	},
	{
		vi: ["quá sức", "thể lực", "giới hạn bản thân", "khả năng của mình"],
		en: [
			"your limits",
			"fitness",
			"skill level",
			"skills",
			"experience level",
			"physical ability",
			"physical abilities",
		],
	},
	{
		vi: [
			"người nhà",
			"người thân",
			"người liên hệ",
			"người liên lạc",
			"liên hệ khẩn cấp",
			"báo cho",
			"nhắn lại",
		],
		en: ["trusted contact", "emergency contact", "designated contact", "trusted person"],
	},
	{
		vi: ["động vật hoang dã", "thú rừng"],
		en: ["wildlife", "wild animals", "animals"],
	},
	{
		vi: ["sấm sét", "sét đánh", "tránh sét", "chống sét", "tia sét"],
		en: ["lightning", "lightning strike"],
	},
	{
		vi: ["mưa dông", "giông bão", "dông bão", "trời có dông"],
		en: ["thunderstorm", "thunderstorms", "thunder"],
	},
	{ vi: ["lũ quét", "lũ đột ngột"], en: ["flash flood", "flash floods", "flash flooding"] },
	{
		vi: ["sạt lở đất", "sạt lở", "lở đất", "trượt đất"],
		en: ["landslide", "landslides", "debris flow", "debris flows", "mudslide"],
	},
	{ vi: ["đá rơi", "đá lăn"], en: ["rockfall", "rock fall", "falling rocks"] },
	{ vi: ["trú ẩn", "chỗ trú", "nơi trú"], en: ["shelter", "shelters", "take cover", "seek cover"] },
	{ vi: ["sơ tán", "di dời"], en: ["evacuate", "evacuation", "relocate immediately"] },
	{
		vi: ["bản đồ", "bản đồ địa hình"],
		en: ["map", "maps", "topographic map", "topographical map"],
	},
	{ vi: ["la bàn"], en: ["compass", "compasses"] },
	{
		vi: [
			"lạc đường",
			"bị lạc",
			"mất phương hướng",
			"chưa biết đường ra",
			"không tìm được đường ra",
		],
		en: [
			"get lost",
			"getting lost",
			"are lost",
			"become lost",
			"becomes lost",
			"lost hiker",
			"lost hikers",
			"went off trail",
			"retrace your steps",
			"retrace your steps if it is safe",
			"call for help",
			"wait for help",
			"stay put",
		],
	},
	{ vi: ["còi", "thổi còi"], en: ["whistle", "whistles"] },
	{
		vi: ["lều trại", "dựng lều", "cắm trại"],
		en: ["tent", "tents", "campsite", "campsites", "camping"],
	},
	{
		vi: [
			"nước uống",
			"nước sạch",
			"lọc nước",
			"nước an toàn",
			"đun sôi",
			"khử trùng nước",
			"xử lý nước",
			"nước suối",
		],
		en: [
			"drinking water",
			"water purification",
			"potable water",
			"filter water",
			"safe water",
			"boil water",
			"boiling",
			"disinfect",
			"disinfection",
			"emergency water",
			"treat water",
			"water treatment",
			"bleach",
			"chlorine",
		],
	},
	{
		vi: ["mất nước", "thiếu nước", "bù nước", "giữ đủ nước"],
		en: ["dehydration", "dehydrated", "hydration", "stay hydrated"],
		evidence: {
			vi: ["mất nước", "thiếu nước", "bù nước", "giữ đủ nước", "uống đủ nước"],
			en: [
				"dehydration",
				"dehydrated",
				"hydration",
				"stay hydrated",
				"keep hydrated",
				"extra water",
			],
		},
	},
	{ vi: ["hạ thân nhiệt"], en: ["hypothermia"] },
	{ vi: ["kiệt sức do nóng", "kiệt sức vì nóng"], en: ["heat exhaustion"] },
	{
		vi: ["sốc nhiệt", "say nắng", "đột quỵ do nóng"],
		en: ["heat stroke", "heatstroke", "sunstroke"],
	},
	{
		vi: ["bong gân", "trẹo cổ chân", "lật cổ chân"],
		en: ["sprain", "sprains", "sprained ankle", "twisted ankle"],
	},
	{ vi: ["gãy xương"], en: ["fracture", "fractures", "broken bone", "broken bones"] },
	{
		vi: ["chảy máu", "xuất huyết", "cầm máu"],
		en: ["bleeding", "blood loss", "hemorrhage", "haemorrhage"],
	},
	{
		vi: ["rắn cắn"],
		en: ["snake bite", "snake bites", "snakebite", "snakebites", "bitten by a snake"],
	},
	{ vi: ["cháy rừng"], en: ["wildfire", "wildfires", "forest fire", "forest fires"] },
];

// General planning is an intent, not a medical/hazard topic. Match guidance in
// the original body and outdoor context; a high score or a matching title alone
// does not make a header, form label or unrelated preparation advice sufficient.
const PREPARATION: Record<SupportedLanguage, readonly string[]> = {
	vi: [
		"chuẩn bị",
		"mang theo",
		"cần mang",
		"cần đem",
		"hành trang",
		"lên kế hoạch",
		"trước khi đi",
	],
	en: [
		"prepare",
		"prepared",
		"preparing",
		"preparation",
		"pack",
		"packing",
		"bring",
		"carry",
		"check",
		"checklist",
		"trip plan",
		"trip planning",
		"backup plan",
	],
};
const OUTDOOR: Record<SupportedLanguage, readonly string[]> = {
	vi: ["trekking", "đi bộ đường dài", "đi rừng", "leo núi", "cung đường", "ngoài trời"],
	en: [
		"hike",
		"hikes",
		"hiking",
		"trek",
		"trekking",
		"trail",
		"trails",
		"outdoor",
		"outdoors",
		"adventure",
		"adventures",
		"park",
		"parks",
		"activity",
		"activities",
	],
};

const FIRST_AID_CONTEXT = {
	vi: ["sơ cứu", "sơ cấp cứu", "người bị nạn", "người gặp nạn", "người bị thương", "nạn nhân"],
	en: ["first aid", "first aider", "first aiders", "casualty", "casualties", "injured person"],
};

const FIRST_AID_TOPICS = [
	{
		includeEncounter: true,
		query: {
			vi: [
				"tiếp cận người bị nạn",
				"tiếp cận người gặp nạn",
				"tiếp cận nạn nhân",
				"đánh giá tình huống",
				"hiện trường",
				"an toàn khu vực",
			],
			en: [
				"approaching a casualty",
				"approach a casualty",
				"assess the situation",
				"assessing the situation",
				"scene safety",
				"make the area safe",
			],
		},
		evidence: {
			vi: [
				"đánh giá tình huống",
				"đảm bảo an toàn hiện trường",
				"bảo đảm an toàn hiện trường",
				"làm cho khu vực an toàn",
				"không đặt mình vào nguy hiểm",
			],
			en: [
				"assess the situation",
				"make the area safe",
				"make the scene safe",
				"check the scene is safe",
				"without putting yourself in danger",
			],
		},
	},
	{
		query: {
			vi: ["đào tạo sơ cứu", "tập huấn sơ cứu", "huấn luyện sơ cứu", "đào tạo sơ cấp cứu"],
			en: ["first aid training", "effective training", "training for first aiders"],
		},
		evidence: {
			vi: [
				"không thay thế đào tạo",
				"không thể thay thế đào tạo",
				"không thay thế việc đào tạo",
				"không thay thế tập huấn",
			],
			en: [
				"not a substitute for effective training",
				"not a substitute for first aid training",
				"does not replace first aid training",
				"cannot replace first aid training",
			],
		},
	},
] satisfies Array<
	Record<"query" | "evidence", Record<SupportedLanguage, string[]>> & { includeEncounter?: boolean }
>;

function asksHowToRespondToCasualty(normalized: string) {
	const plain = normalized.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d");
	const encounter =
		/ (?:gap|thay|phat hien|co) (?:(?:mot|co) )?(?:nguoi (?:bi nan|gap nan|bi thuong|bi chan thuong)|nan nhan|ai do bi thuong) /u;
	const initialAction =
		/ (?:dau tien|truoc tien|lam gi|lam sao|lam s|lam the nao|thi sao|xu ly the nao|xu ly sao) /u;
	return encounter.test(plain) && initialAction.test(plain);
}

export function baseLanguage(locale: string): string {
	return locale.split("-")[0];
}

function supported(language: string): language is SupportedLanguage {
	return language === "vi" || language === "en";
}

function phraseText(text: string): string {
	return ` ${text
		.normalize("NFKD")
		.toLowerCase()
		.replace(/\p{M}/gu, "")
		.replace(/đ/gu, "d")
		.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
		.trim()} `;
}

function containsAlias(text: string, aliases: readonly string[]): boolean {
	return aliases.some((alias) => text.includes(phraseText(alias)));
}

function matchesConceptEvidence(passage: string, concept: Concept, language: SupportedLanguage) {
	return containsAlias(passage, (concept.evidence ?? concept)[language]);
}

/** Positive first-aid corroboration, including within the same language. */
export function firstAidCorroboration(question: string, language: string) {
	if (!supported(language)) return;
	const normalized = phraseText(question);
	const encounter = language === "vi" && asksHowToRespondToCasualty(normalized);
	if (!encounter && !containsAlias(normalized, FIRST_AID_CONTEXT[language])) return;
	const topics = FIRST_AID_TOPICS.filter(
		({ query, includeEncounter }) =>
			(includeEncounter && encounter) || containsAlias(normalized, query[language])
	);
	if (!topics.length) return;
	return (content: string, sourceLanguage: string) => {
		if (!supported(sourceLanguage) || /^[^\n:]{1,80}:\s*$/.test(content.trim())) return false;
		const passage = phraseText(content);
		return (
			containsAlias(passage, FIRST_AID_CONTEXT[sourceLanguage]) &&
			topics.every(({ evidence }) => containsAlias(passage, evidence[sourceLanguage]))
		);
	};
}

/** Positive corroboration in the passage body. A false result is not a semantic rejection. */
export function crossLingualCorroboration(question: string, questionLanguage: string) {
	const normalized = phraseText(question);
	const concepts = supported(questionLanguage)
		? CONCEPTS.filter((concept) => containsAlias(normalized, concept[questionLanguage]))
		: [];
	const firstAid = firstAidCorroboration(question, questionLanguage);
	const preparation =
		supported(questionLanguage) && containsAlias(normalized, PREPARATION[questionLanguage]);
	const outdoor =
		supported(questionLanguage) && containsAlias(normalized, OUTDOOR[questionLanguage]);
	return (content: string, sourceLanguage: string): boolean => {
		if (!supported(sourceLanguage)) return false;
		if (/^[^\n:]{1,80}:\s*$/.test(content.trim())) return false;
		const passage = phraseText(content);
		// Specific topics keep their existing all-topic body corroboration. General
		// travel wording must not prevent retrieval of relevant safety instructions.
		if (firstAid)
			return (
				firstAid(content, sourceLanguage) &&
				concepts.every((concept) => matchesConceptEvidence(passage, concept, sourceLanguage))
			);
		if (concepts.length)
			return concepts.every((concept) => matchesConceptEvidence(passage, concept, sourceLanguage));
		return (
			preparation &&
			passage.trim().split(/\s+/).length >= 6 &&
			containsAlias(passage, PREPARATION[sourceLanguage]) &&
			(!outdoor || containsAlias(passage, OUTDOOR[sourceLanguage]))
		);
	};
}

/** Existing aliases supply bounded ranking hints; unknown phrasing remains eligible by similarity. */
export function crossLingualRankingSignal(question: string, questionLanguage: string) {
	const normalized = phraseText(question);
	const mentions = (aliases: Record<SupportedLanguage, readonly string[]>) =>
		containsAlias(normalized, aliases.vi) || containsAlias(normalized, aliases.en);
	const concepts = supported(questionLanguage) ? CONCEPTS.filter(mentions) : [];
	const firstAid = supported(questionLanguage)
		? firstAidCorroboration(question, questionLanguage)
		: undefined;
	const firstAidContext = supported(questionLanguage) && mentions(FIRST_AID_CONTEXT);
	const preparation = supported(questionLanguage) && mentions(PREPARATION);
	return (content: string, sourceLanguage: string): number => {
		if (!supported(sourceLanguage)) return 0;
		const passage = phraseText(content);
		if (firstAid?.(content, sourceLanguage)) return 0.2;
		if (concepts.length) {
			return (
				(0.2 *
					concepts.filter((concept) => matchesConceptEvidence(passage, concept, sourceLanguage))
						.length) /
				concepts.length
			);
		}
		if (firstAidContext)
			return containsAlias(passage, FIRST_AID_CONTEXT[sourceLanguage]) ? 0.02 : 0;
		return preparation &&
			containsAlias(passage, PREPARATION[sourceLanguage]) &&
			containsAlias(passage, OUTDOOR[sourceLanguage])
			? 0.08
			: 0;
	};
}
