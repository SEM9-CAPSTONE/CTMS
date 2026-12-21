/** Full road identifiers only: formatting differences are not fuzzy place matches. */
const fold = (value: string) =>
	value
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/đ/g, "d")
		.trim()
		.replace(/\s+/g, " ");

export const roadReferenceTags = ["name", "official_name", "name:vi", "name:en", "alt_name", "ref"];

export function roadReferenceKey(value: string): string {
	const name = fold(value);
	const numbered = /^(?:duong )?(ql|quoc lo|dt|tl|tinh lo|duong tinh)\s*(\d{1,4}[a-z]?)$/.exec(
		name
	);
	if (numbered) return `${/^(ql|quoc lo)$/.test(numbered[1]) ? "ql" : "dt"}${numbered[2]}`;
	return name.replace(/^duong\s+/, "");
}

export function roadReferenceMatches(tags: Record<string, string>, road: string): boolean {
	const key = roadReferenceKey(road);
	return (
		!!key &&
		roadReferenceTags.some(
			(tag) =>
				typeof tags[tag] === "string" &&
				tags[tag].split(";").some((name) => roadReferenceKey(name) === key)
		)
	);
}

// POSIX-compatible anchored Overpass regex; no arbitrary substring or user regex.
const letters: Record<string, string> = {
	a: "aàáảãạăằắẳẵặâầấẩẫậ",
	e: "eèéẻẽẹêềếểễệ",
	i: "iìíỉĩị",
	o: "oòóỏõọôồốổỗộơờớởỡợ",
	u: "uùúủũụưừứửữự",
	y: "yỳýỷỹỵ",
	d: "dđ",
};
const literal = (value: string) =>
	Array.from(value)
		.map((char) => {
			const chars = letters[char];
			if (chars) return `[${chars}${chars.toUpperCase()}]`;
			if (char === " ") return "[[:space:]]+";
			return /[\\.^$|?*+()[\]{}]/.test(char) ? `\\${char}` : char;
		})
		.join("");

export function roadReferencePattern(road: string): string {
	const key = roadReferenceKey(road);
	const numbered = /^(ql|dt)(\d{1,4}[a-z]?)$/.exec(key);
	const name = numbered
		? `(${(numbered[1] === "ql" ? ["ql", "quoc lo"] : ["dt", "tl", "tinh lo", "duong tinh"]).map(literal).join("|")})[[:space:]]*${literal(numbered[2])}`
		: literal(key);
	return `(^|;)[[:space:]]*(${literal("duong")}[[:space:]]+)?${name}[[:space:]]*(;|$)`;
}
