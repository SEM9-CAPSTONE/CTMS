import { parse } from "tldts";

const HTTPS_REFERENCE = /\bhttps:\/\/[^\s<>"'()[\]{}]+/giu;

function publisherDomain(value: string) {
	const url = URL.canParse(value) ? new URL(value) : null;
	if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return null;
	const { domain, isIcann, isPrivate } = parse(url.hostname, { allowPrivateDomains: true });
	return isIcann && !isPrivate ? domain : null;
}

/** Publisher references are removed only from the model's text view. Nothing follows these URLs. */
export function publisherEvidenceText(text: string, publisherUrl: string | undefined): string {
	if (!publisherUrl) return text;
	const publisher = publisherDomain(publisherUrl);
	if (!publisher) return text;
	return text.replace(HTTPS_REFERENCE, (reference) => {
		const raw = reference.replace(/[.,;:!?]+$/u, "");
		if (!URL.canParse(raw)) return reference;
		const url = new URL(raw);
		if (
			url.search ||
			url.hash ||
			/[:\\%]/u.test(url.pathname) ||
			publisherDomain(raw) !== publisher
		)
			return reference;
		return " ".repeat(raw.length) + reference.slice(raw.length);
	});
}
