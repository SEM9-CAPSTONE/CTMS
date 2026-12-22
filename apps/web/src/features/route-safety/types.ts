import type {
	GeoJsonLineString,
	GeoJsonPoint,
	GeoJsonPolygon,
	Position,
} from "../trekking-routes/types";

export type SafetySeverity = "LOW" | "MEDIUM" | "HIGH" | "VERY_HIGH" | "UNKNOWN";
export type SafetySourceType =
	| "OFFICIAL_CURRENT"
	| "BASE_HISTORICAL"
	| "HOST_DEFINED"
	| "ADMIN_VERIFIED"
	| "FIELD_OBSERVATION"
	| "RESOURCE";
export type SafetyLifecycle =
	| "ACTIVE"
	| "STALE"
	| "EXPIRED"
	| "RESOLVED"
	| "HISTORICAL"
	| "SCHEDULED"
	| "UNKNOWN";
export interface SafetyFeature {
	type: "Feature";
	id: string;
	geometry:
		| GeoJsonPoint
		| GeoJsonLineString
		| GeoJsonPolygon
		| { type: "MultiPolygon"; coordinates: Position[][][] };
	properties: {
		sourceType: SafetySourceType;
		source: string;
		sourceReference: string;
		routeName?: string | null;
		labelPoint?: GeoJsonPoint | null;
		hazardType: string;
		severity: SafetySeverity;
		geometryRole: string;
		description: string;
		observedAt: string | null;
		issuedAt: string | null;
		fetchedAt: string | null;
		validFrom: string | null;
		validUntil: string | null;
		updatedAt: string;
		lifecycleStatus: SafetyLifecycle;
		verificationStatus: "SOURCE_PROVIDED" | "UNVERIFIED" | "VERIFIED";
		accuracyMeters: number | null;
		distanceMeters: number;
		intersects: boolean;
		radiusMeters: number | null;
	};
}
export interface SafetyCollection {
	type: "FeatureCollection";
	features: SafetyFeature[];
}

export interface MapSafetyBounds {
	west: number;
	south: number;
	east: number;
	north: number;
}
export interface VerifiedZoneCollection extends SafetyCollection {
	generatedAt: string;
	truncated: boolean;
}
export type IncidentGeometry =
	| GeoJsonPoint
	| GeoJsonLineString
	| GeoJsonPolygon
	| { type: "MultiPoint"; coordinates: Position[] }
	| { type: "MultiLineString"; coordinates: Position[][] }
	| { type: "MultiPolygon"; coordinates: Position[][][] };
export type SpatialIncident = {
	id: string;
	incidentId?: string;
	evidenceId?: string;
	precision:
		| "VERIFIED_POINT"
		| "ESTIMATED_POINT"
		| "VERIFIED_SEGMENT"
		| "APPROXIMATE_SEGMENT"
		| "VERIFIED_AREA"
		| "APPROXIMATE_AREA"
		| "UNRESOLVED";
	applicability:
		| "CONFIRMED_INTERSECTION"
		| "POTENTIAL_APPLICABILITY"
		| "UNRESOLVED_SCOPE"
		| "NO_INTERSECTION";
	category: "PHYSICAL" | "PEDESTRIAN" | "COMMERCIAL" | "INFORMATION";
	effect: string;
	geometry?: IncidentGeometry | null;
	uncertaintyGeometry?: IncidentGeometry | null;
	geometryRole?: "INCIDENT_LOCATION" | "REFERENCE_COVERAGE" | "GEOGRAPHIC_ADVISORY";
	accuracyKind?: string;
	blockedGeometry?: IncidentGeometry | null;
	sourceUrl: string;
	referenceUrl?: string;
	referenceUrls?: string[];
	eventDate?: string | null;
	firstRecordedDate?: string | null;
	title?: string | null;
	locationLabel?: string | null;
	severity?: "MEDIUM" | "HIGH" | "VERY_HIGH";
	temporalStatus?: string;
	verificationStatus?: string;
	reportedStatus?: string | null;
	reason: string;
};
export interface RouteSafetyResult {
	spatialIncidents?: SpatialIncident[];
	eligibility?: {
		evidence?: Array<{ kind: string; first: number; last: number; ref: string }>;
		terrain?: {
			minimumMinutes: number;
			ascentMeters: number;
			descentMeters: number;
			maxSlopePercent: number;
		};
		findings: {
			dimension: string;
			message: string;
			code: string;
			first?: number;
			last?: number;
			status: string;
			ref?: string;
		}[];
	};
	incident?: { status: string; candidates: { sourceUrl: string }[] };
	accessDecisions?: Array<{ revision: string; effect: string; reason: string }>;
	sources?: LiveSafetySource[];
	liveSource?: {
		source: "NCHMF";
		status: "LIVE" | "EMPTY" | "PARTIAL" | "UNAVAILABLE" | "DISABLED";
		checkedAt: string;
		dataTime: string | null;
		validUntil: string | null;
	};
	riskLevel: SafetySeverity;
	summary: {
		activeWarnings: number;
		nearbyIncidents: number;
		hostDefinedDangerZones: number;
		historicalFeatures: number;
	};
	features: SafetyCollection;
	analyzedAt: string;
	dataVersion: string;
	truncated: boolean;
	coverage: "PARTIAL";
	proximityMeters: number;
}

export type SafetyProvider = "NCHMF" | "VNDMS" | "OSM";
export interface LiveSafetySource {
	source: SafetyProvider;
	status: "LOADING" | "LIVE" | "EMPTY" | "PARTIAL" | "UNAVAILABLE" | "DISABLED";
	checkedAt: string;
	dataTime: string | null;
	validUntil: string | null;
}
