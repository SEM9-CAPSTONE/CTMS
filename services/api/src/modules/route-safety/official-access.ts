import { verify } from "node:crypto";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { IsString, MaxLength } from "class-validator";
import type { DataSource } from "typeorm";
import { providerUrl, readProviderJson } from "./nchmf-http";
import type { SafetyGeometry } from "./route-safety.types";
import { isSafetyGeometry } from "./safety-input";

export class SignedNotice {
	@IsString() @MaxLength(32000) payload!: string;
	@IsString() @MaxLength(128) signature!: string;
}

export interface NoticePolicy {
	authority: string;
	origin: string;
	publicKey?: string;
	feedUrl?: string;
	allowedClaims?: string[];
	permission: string;
	scopeName: string;
	boundary: SafetyGeometry;
	freshnessHours: number;
}
export interface OfficialNotice {
	authority: string;
	notice: string;
	restrictionKey: string;
	scopeName: string;
	url: string;
	issuedAt: string;
	validFrom: string;
	validUntil?: string;
	mode: "FOOT" | "ALL" | "VEHICLE";
	claim: "CLOSURE" | "PERMIT" | "GUIDE" | "REOPEN" | "FORECAST" | "INCIDENT" | "REPAIR";
	precision: "AREA" | "EXACT" | "UNRESOLVED";
	geometry?: SafetyGeometry | null;
	reasonVi: string;
	supersedesNotice?: string;
}
export async function collectNotices(db: DataSource, p: NoticePolicy) {
	if (!p.feedUrl || !p.permission || !p.allowedClaims?.length) return;
	const url = providerUrl(p.feedUrl);
	if (url.origin !== p.origin) throw invalid();
	const rows = await readProviderJson(url, { signal: AbortSignal.timeout(6000) });
	if (!Array.isArray(rows) || rows.length > 100) throw invalid();
	for (const row of rows) {
		const input = p.publicKey ? row : { payload: JSON.stringify(row), signature: "HTTPS" };
		await recordNotice(db, input, [p], trustedFeed);
	}
}
export interface OfficialNoticeAdapter {
	read(): Promise<SignedNotice[]>;
}
const invalid = () => new BadRequestException("Thông báo không hợp lệ hoặc không đúng phạm vi.");
const trustedFeed = Symbol("direct HTTPS feed");
export function normalizeNotice(
	input: SignedNotice,
	policies: NoticePolicy[],
	now = Date.now(),
	transport?: symbol
) {
	let n: OfficialNotice;
	try {
		n = JSON.parse(input.payload);
	} catch {
		throw invalid();
	}
	if (
		!n ||
		![n.authority, n.notice, n.restrictionKey, n.scopeName, n.url, n.reasonVi].every(
			(s) => typeof s === "string" && s.trim() && s.length <= 500
		)
	)
		throw invalid();
	const p = policies.find((x) => x.authority === n.authority && x.scopeName === n.scopeName);
	if (
		!p ||
		!p.permission?.trim() ||
		!Number.isFinite(p.freshnessHours) ||
		p.freshnessHours <= 0 ||
		!isSafetyGeometry(p.boundary) ||
		!["Polygon", "MultiPolygon"].includes(p.boundary.type)
	)
		throw new ForbiddenException("Nguồn chưa được cấp quyền.");
	let signed = false;
	try {
		signed =
			new URL(n.url).origin === p.origin &&
			n.url.startsWith("https://") &&
			(!p.allowedClaims || p.allowedClaims.includes(n.claim)) &&
			(p.publicKey
				? verify(
						null,
						Buffer.from(input.payload),
						p.publicKey,
						Buffer.from(input.signature, "base64")
					)
				: transport === trustedFeed && !!p.feedUrl && !!p.allowedClaims?.includes(n.claim));
	} catch {
		throw invalid();
	}
	if (!signed) throw new ForbiddenException("Không thể xác minh nguồn thông báo.");
	const timestamp = (s: string) =>
		typeof s === "string" &&
		/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(s) &&
		Number.isFinite(Date.parse(s));
	if (
		!timestamp(n.issuedAt) ||
		!timestamp(n.validFrom) ||
		Date.parse(n.issuedAt) > now ||
		(n.validUntil != null &&
			(!timestamp(n.validUntil) || Date.parse(n.validUntil) <= Date.parse(n.validFrom))) ||
		!["FOOT", "ALL", "VEHICLE"].includes(n.mode) ||
		!["CLOSURE", "PERMIT", "GUIDE", "REOPEN", "FORECAST", "INCIDENT", "REPAIR"].includes(n.claim) ||
		!["AREA", "EXACT", "UNRESOLVED"].includes(n.precision)
	)
		throw invalid();
	if (n.precision === "EXACT" && !isSafetyGeometry(n.geometry)) throw invalid();
	const stale = now - Date.parse(n.issuedAt) > p.freshnessHours * 3600000;
	const informational =
		n.mode === "VEHICLE" || ["FORECAST", "INCIDENT", "REPAIR"].includes(n.claim);
	if (
		n.claim === "REOPEN" &&
		!informational &&
		(n.precision === "UNRESOLVED" ||
			stale ||
			n.validUntil ||
			!n.supersedesNotice ||
			typeof n.supersedesNotice !== "string")
	)
		throw invalid();
	const action = informational
		? "WARN_ONLY"
		: n.claim === "REOPEN"
			? "REOPEN"
			: stale || n.precision === "UNRESOLVED"
				? "HOLD"
				: n.claim === "CLOSURE"
					? "BLOCKED"
					: "RESTRICTED";
	return {
		n,
		p,
		action,
		scope: action === "REOPEN" ? null : n.precision === "EXACT" ? n.geometry : p.boundary,
	};
}

export async function recordNotice(
	db: DataSource,
	input: SignedNotice,
	policies: NoticePolicy[],
	transport?: symbol
) {
	const { n, p, action, scope } = normalizeNotice(input, policies, Date.now(), transport);
	return db.transaction(async (manager) => {
		const params = [n.authority, n.notice, n.restrictionKey, n.mode];
		await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
			JSON.stringify([n.authority, n.restrictionKey, n.mode]),
		]);
		const old = await manager.query(
			"SELECT revision,payload FROM route_access_decisions WHERE authority=$1 AND notice=$2 AND restriction_key=$3 AND mode=$4",
			params
		);
		if (old.length) {
			if (old[0].payload !== input.payload) throw invalid();
			return { revision: old[0].revision, unchanged: true };
		}
		let target = null;
		if (action === "REOPEN") {
			const [prior] = await manager.query(
				"SELECT revision FROM route_access_decisions WHERE authority=$1 AND notice=$2 AND restriction_key=$3 AND mode=$4 AND scope_name=$5 AND issued_at<$6 AND valid_from<=$7 AND ST_CoveredBy(scope::geometry,ST_SetSRID(ST_GeomFromGeoJSON($8::text),4326)) AND ST_CoveredBy(ST_SetSRID(ST_GeomFromGeoJSON($8::text),4326),ST_SetSRID(ST_GeomFromGeoJSON($9::text),4326)) AND action IN ('BLOCKED','RESTRICTED','HOLD') AND NOT EXISTS(SELECT 1 FROM route_access_decisions x WHERE x.supersedes=route_access_decisions.revision)",
				[
					n.authority,
					n.supersedesNotice,
					n.restrictionKey,
					n.mode,
					n.scopeName,
					n.issuedAt,
					n.validFrom,
					JSON.stringify(n.precision === "EXACT" ? n.geometry : p.boundary),
					JSON.stringify(p.boundary),
				]
			);
			if (!prior) throw invalid();
			target = prior.revision;
		}
		const [saved] = await manager.query(
			`INSERT INTO route_access_decisions(authority,notice,restriction_key,mode,evidence_url,permission_ref,reason_vi,action,scope,scope_name,issued_at,valid_from,valid_until,supersedes,payload,signature)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,g::geography,$10,$11,$12,$13,$14,$15,$16 FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($9::text),4326) g) x
 WHERE g IS NULL OR ST_CoveredBy(g,ST_SetSRID(ST_GeomFromGeoJSON($17::text),4326)) RETURNING revision`,
			[
				...params,
				n.url,
				p.permission,
				n.reasonVi,
				action,
				scope ? JSON.stringify(scope) : null,
				n.scopeName,
				n.issuedAt,
				n.validFrom,
				n.validUntil ?? null,
				target,
				input.payload,
				input.signature,
				JSON.stringify(p.boundary),
			]
		);
		if (!saved) throw invalid();
		return { revision: saved.revision, action };
	});
}
