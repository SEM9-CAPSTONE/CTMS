/** Only presentation requests without a new topic or instruction qualify. */
export function isStepFormattingRequest(question: string): boolean {
	const text = question
		.normalize("NFKD")
		.toLowerCase()
		.replace(/\p{M}/gu, "")
		.replace(/đ/gu, "d")
		.replace(/[.!?,:;]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
	return (
		text === "liet ke" ||
		/^(?:(?:hay |vui long |ban co the |co the )?(?:dua|cho|liet ke|trinh bay|viet|tach|chia|chuyen|sap xep|huong dan|tra loi)(?: lai| ra)?(?: cho toi| cho minh| toi| minh)?(?: (?:cau tra loi|noi dung|phan huong dan)(?: tren| truoc| vua roi)| no)?(?: thanh| theo| duoi dang)? )?(?:cac buoc|tung buoc|danh sach cac buoc)(?: cu the| ro rang)?(?: tu cau tra loi (?:tren|truoc)| nhu tren| o tren)?(?: di| nhe| voi| duoc khong)?$/u.test(
			text
		) ||
		/^(?:please )?(?:(?:can you )?(?:give|show|list)(?: me)? (?:the )?steps|(?:break (?:that|it) down|rewrite (?:that|it)) (?:into|as) (?:numbered )?steps)(?: please)?$/u.test(
			text
		)
	);
}

/** A complete request for brevity, with no added topic or instruction to omit safeguards. */
export function isConciseFormattingRequest(question: string): boolean {
	const text = question
		.normalize("NFKD")
		.toLowerCase()
		.replace(/\p{M}/gu, "")
		.replace(/đ/gu, "d")
		.replace(/[.!?,:;]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
	return (
		/^(?:(?:gi|sao) )?(?:dai dong|dai|lan man)(?: qua| vay| z| the)?(?: vay| z| the)?$/u.test(
			text
		) ||
		/^(?:(?:noi|viet|tra loi) )?ngan(?: gon)?(?: lai| hon| nua)?(?: di| thoi| voi| nhe)?$/u.test(
			text
		) ||
		/^(?:(?:ban|ban oi|hay|vui long) )?(?:tom tat|rut gon)(?: lai)?(?: cau tra loi| noi dung)?(?: tren| truoc| vua roi)?(?: cho (?:toi|minh|t))?(?: thanh checklist| thanh y chinh)?(?: di| voi| nhe| duoc khong)?$/u.test(
			text
		) ||
		/^(?:too long|tl dr|(?:please )?(?:summarize (?:that|it)|make (?:that|it) shorter|keep it brief)(?: please)?)$/u.test(
			text
		)
	);
}

/** Lossless display transform: retain every sentence, condition, warning and number in order. */
export function numberedAnswer(answer: string, locale: string): string | undefined {
	const text = answer.trim();
	if (!text || !/^(vi|en)(-|$)/u.test(locale)) return;
	// Existing lists already provide the requested presentation. Do not renumber embedded quantities.
	if (/^\d+[.)]\s+/u.test(text)) {
		if (/\n\s*\d+[.)]\s+/u.test(text)) return text;
		const reformatted = numberedAnswer(text.replace(/^\d+[.)]\s+/u, ""), locale);
		return reformatted && /\n\s*2\.\s+/u.test(reformatted) ? reformatted : text;
	}
	// A model may put an entire enumeration in one sentence. Keep its shared
	// context above the list; never detach a condition from an individual action.
	const colon = text.indexOf(":");
	if (colon >= 0 && !text.slice(0, colon).includes("\n")) {
		const introduction = text.slice(0, colon + 1);
		const body = text.slice(colon + 1).trim();
		const items = body.split(/(?<=,)\s+/u);
		const action =
			/^(?:(?:cùng với việc|và|sau đó|tiếp theo)\s+)?(?:đánh giá|kiểm tra|làm cho|ưu tiên|gọi|liên hệ|giữ|tránh|chuẩn bị|mang|check|assess|make|prioritize|call|contact|keep|avoid|prepare|bring)(?=\s|$)/iu;
		if (
			items.length >= 2 &&
			items.length <= 20 &&
			items.every((item) => action.test(item)) &&
			items.join(" ") === body
		) {
			const result = `${introduction}\n\n${items.map((item, index) => `${index + 1}. ${item}`).join("\n\n")}`;
			if (result.length <= 3000) return result;
		}
	}
	const sentences = Array.from(
		new Intl.Segmenter(locale, { granularity: "sentence" }).segment(text),
		({ segment }) => segment.trim()
	).filter(Boolean);
	if (!sentences.length || sentences.length > 20) return;
	// Defensive equality gate: adding numbering/line breaks is the only allowed change.
	if (sentences.join(" ").replace(/\s+/gu, " ") !== text.replace(/\s+/gu, " ")) return;
	const result = sentences.map((sentence, index) => `${index + 1}. ${sentence}`).join("\n\n");
	return result.length <= 3000 ? result : undefined;
}

const FIGURE_ID = String.raw`(?:\d+(?:\.\d+)*[a-z]?|[a-z](?!\p{L}))\)?`;
const FIGURE_PREFIX = String.raw`(?:h[ìi]nh(?:\s+minh\s*h[ọo]a)?|h\.|fig(?:ure)?\.?)`;
const FIGURE_LIST = `${FIGURE_ID}(?:(?:\\s*(?:,|;|\\/|-|–|—|và|va|&|and)\\s*|\\s+)(?:${FIGURE_PREFIX}\\s*)?${FIGURE_ID})*`;

const STANDALONE_FIGURE_LINE = new RegExp(
	`^\\s*(?:${FIGURE_PREFIX}\\s*(?:${FIGURE_LIST})?\\s*[:.\\-–—]?|${FIGURE_PREFIX}\\s*${FIGURE_LIST}(?:\\s*[:.\\-–—]\\s+.*|\\s+\\p{Lu}.*))$`,
	"iu"
);
const BARE_DIAGRAM_INDEX_LINE =
	/^\s*(?:\([a-z0-9]{1,2}\)|[1-9][a-z]?[.)]?|[a-z][.)]?)(?:(?:\s*,\s*|\s+)(?:\([a-z0-9]{1,2}\)|[1-9][a-z]?[.)]?|[a-z][.)]?))+\s*$/iu;
const EMERGENCY_NUMBER_LINE = /^\s*(?:000|112|113|114|115|911|999)\s*$/u;
const ORPHAN_SINGLE_LABEL_LINE = /^\s*(?:\([a-z]\)|[a-z][.)]?|(?:trang\s*)?\d{1,4})\s*$/iu;
const FIGURE_POSITION = String.raw`(?:(?:bên\s+)?(?:dưới|trên|trái|phải|cạnh)|bên|minh\s*h[ọo]a|below|above)`;
const FIGURE_REF_TARGET = `(?:${FIGURE_LIST}|${FIGURE_POSITION})`;
const INLINE_BRACKETED_FIGURE_BODY = `(?:(?:xem(?:\\s+thêm)?|(?:như\\s+)?(?:ở|tại|trong)|như|theo|minh\\s*h[ọo]a(?:\\s+(?:ở|tại|trong))?|see|shown\\s+in|in)\\s+)?${FIGURE_PREFIX}\\s*${FIGURE_REF_TARGET}`;
const INLINE_PAREN_FIGURE_REF = new RegExp(
	`\\s*(?:\\(\\s*${INLINE_BRACKETED_FIGURE_BODY}\\s*\\)|\\[\\s*${INLINE_BRACKETED_FIGURE_BODY}\\s*\\])`,
	"giu"
);
const INLINE_PHRASE_FIGURE_REF = new RegExp(
	`(?:[,;]\\s*|\\s+)(?:xem(?:\\s+thêm)?|(?:như\\s+)?(?:ở|tại|trong)|như|theo|minh\\s*h[ọo]a(?:\\s+(?:ở|tại|trong))?)\\s+${FIGURE_PREFIX}\\s*${FIGURE_REF_TARGET}(?=$|[\\s.,;:!?])`,
	"giu"
);
const TRAILING_FIGURE_REF = new RegExp(
	`(?:(?<=[.!?])\\s+|\\s*[,;–—-]\\s*)${FIGURE_PREFIX}\\s*${FIGURE_LIST}\\s*\\.?(?=$|\\s*[.;!?]?\\s*$)`,
	"giu"
);
const PDF_BROKEN_BULLET_AFTER_MARKER =
	/((?:^|\n)\s*(?:[-•*]|\d+[.)])\s*)[\u0080-\u009F\uE000-\uF8FF\uFFFD■▪▫●○◆◇➢➣➤►▸]+\s*/gu;
const PDF_BROKEN_BULLET_LINE_START = /(^|\n)\s*[\u0080-\u009F\uE000-\uF8FF\uFFFD■▪▫➢➣➤►▸]+\s*/gu;
const PDF_STRAY_GLYPHS = /[\u0080-\u009F\uE000-\uF8FF\uFFFD]+/gu;
const WARNING_SECTION_LINE =
	/([^\n])\n((?:Lưu ý|Cảnh báo|Không nên|Tuyệt đối không|TUYỆT ĐỐI KHÔNG|CẢNH BÁO|Warning|Note|Do not)\s*[:!])/gu;

/**
 * Removes non-actionable PDF visual artifacts (broken PUA bullet boxes, standalone/multi-figure
 * labels like "Hình 1 2 3 / Hình a b / [Hình 1]", OCR figure captions, inline figure references,
 * bare diagram index rows, and bare page numbers while preserving emergency numbers and ratios)
 * without altering any survival instructions, safety conditions, or quantities.
 */
export function stripPdfFigureArtifacts(raw: string): string {
	const text = raw
		.replace(/\r\n?/gu, "\n")
		.replace(PDF_BROKEN_BULLET_AFTER_MARKER, "$1")
		.replace(PDF_BROKEN_BULLET_LINE_START, "$1• ")
		.replace(PDF_STRAY_GLYPHS, "");

	const keptLines: string[] = [];
	for (const rawLine of text.split("\n")) {
		const trimmed = rawLine.trim();
		if (
			trimmed &&
			!EMERGENCY_NUMBER_LINE.test(trimmed) &&
			(STANDALONE_FIGURE_LINE.test(trimmed) ||
				BARE_DIAGRAM_INDEX_LINE.test(trimmed) ||
				ORPHAN_SINGLE_LABEL_LINE.test(trimmed))
		) {
			continue;
		}
		const cleanedLine = rawLine
			.replace(INLINE_PAREN_FIGURE_REF, "")
			.replace(INLINE_PHRASE_FIGURE_REF, "")
			.replace(TRAILING_FIGURE_REF, "")
			.replace(/[ \t]+([.,;:!?])/gu, "$1")
			.replace(/([,;])\s*([.,;!?])/gu, "$2")
			.replace(/[ \t]{2,}/gu, " ")
			.trimEnd();
		if (trimmed && !cleanedLine.trim()) continue;
		keptLines.push(cleanedLine);
	}

	return keptLines
		.join("\n")
		.replace(/\n{3,}/gu, "\n\n")
		.trim();
}

/**
 * Cleans non-actionable PDF figure artifacts ("Hình 1", "Hình a, b", "(xem hình 1, 2, 3)",
 * bare diagram index rows) and normalizes plain-text list/section formatting for mobile reading
 * without removing any safety instructions, conditions, or quantities.
 */
export function formatDisplayAnswer(answer: string): string {
	let result = stripPdfFigureArtifacts(answer)
		.replace(/^#{1,6}\s+/gmu, "")
		.replace(/\*\*([^*\n]+)\*\*/gu, "$1")
		.replace(/__([^_\n]+)__/gu, "$1")
		.replace(/`([^`\n]+)`/gu, "$1")
		.replace(/^(\s*)[-•*]\s+([a-z][.)]\s+)/gimu, "$1$2")
		.replace(/^(\s*)[-*]\s+•\s+/gmu, "$1• ");

	// Split inline numbered steps ("... 1) ... 2) ..." or "1. ... 2. ...") onto separate lines.
	if (/(?:^|\s)1\)\s+/u.test(result) && /(?:^|\s)2\)\s+/u.test(result)) {
		result = result.replace(/(?:^|\s)(\d+)\)\s+/gu, (_match, num: string, offset: number) =>
			offset === 0 ? `${num}. ` : `\n${num}. `
		);
	} else if (
		/(?:^|\n|(?<=[:.!?;])[ \t]+)1\.[ \t]+/u.test(result) &&
		/(?<=[:.!?;])[ \t]+2\.[ \t]+/u.test(result)
	) {
		result = result.replace(/(?<=[:.!?;])[ \t]+(?=\d+\.[ \t]+)/gu, "\n");
	}

	// Split inline lettered items ("... a) ... b) ..." or "... a. ... b. ...") onto separate lines.
	if (/(?:^|\s)a\)\s+/iu.test(result) && /(?:^|\s)b\)\s+/iu.test(result)) {
		result = result.replace(/(?:^|\s)[a-f]\)\s+/giu, (_match, offset: number) =>
			offset === 0 ? "• " : "\n• "
		);
	} else if (
		/(?:^|\n|(?<=[:.!?;])[ \t]+)a\.[ \t]+/iu.test(result) &&
		/(?<=[:.!?;])[ \t]+b\.[ \t]+/iu.test(result)
	) {
		result = result.replace(/(?<=[:.!?;])[ \t]+(?=[a-f]\.[ \t]+)/giu, "\n");
	}

	// Split inline bullet chains ("... • ... • ...") onto separate lines.
	if (/\S[ \t]+•\s+/u.test(result)) {
		result = result.replace(/[ \t]+•\s+/gu, "\n• ");
	}

	// Separate critical warning headers with a blank line for readability.
	result = result
		.replace(WARNING_SECTION_LINE, "$1\n\n$2")
		.replace(/\n{3,}/gu, "\n\n")
		.trim();

	return result;
}
