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
		/^(?:(?:hay |vui long |ban co the |co the )?(?:dua|cho|liet ke|trinh bay|viet|tach|chia|chuyen|sap xep|huong dan|tra loi)(?: lai| ra)?(?: cho toi| cho minh| toi| minh)?(?: (?:cau tra loi|noi dung|phan huong dan)(?: tren| truoc| vua roi)| no)?(?: thanh| theo| duoi dang)? )?(?:cac buoc|tung buoc|danh sach cac buoc)(?: cu the| ro rang)?(?: tu cau tra loi (?:tren|truoc)| nhu tren| o tren)?(?: di| nhe| voi| duoc khong)?$/u.test(
			text
		) ||
		/^(?:please )?(?:(?:can you )?(?:give|show|list)(?: me)? (?:the )?steps|(?:break (?:that|it) down|rewrite (?:that|it)) (?:into|as) (?:numbered )?steps)(?: please)?$/u.test(
			text
		)
	);
}

/** Lossless display transform: retain every sentence, condition, warning and number in order. */
export function numberedAnswer(answer: string, locale: string): string | undefined {
	const text = answer.trim();
	if (!text || !/^(vi|en)(-|$)/u.test(locale)) return;
	// Existing lists already provide the requested presentation. Do not renumber embedded quantities.
	if (/^\d+[.)]\s+/u.test(text)) return text;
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
