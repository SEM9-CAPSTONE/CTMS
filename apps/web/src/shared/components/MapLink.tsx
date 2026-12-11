import { ExternalLink, MapPin, Navigation } from "lucide-react";

interface Point {
	latitude: number;
	longitude: number;
}

const linkClass = "inline-flex items-center gap-1 font-bold text-[#164027] hover:underline";

/** Opens a position in Google Maps in a new tab, so rescuers can get there quickly. */
export function MapLink({
	point,
	label = "Xem bản đồ",
	className = "text-xs",
}: {
	point: Point;
	label?: string;
	className?: string;
}) {
	return (
		<a
			href={`https://www.google.com/maps?q=${point.latitude},${point.longitude}`}
			target="_blank"
			rel="noreferrer"
			className={`${linkClass} ${className}`}
		>
			<MapPin aria-hidden="true" className="size-3.5 text-rose-600" />
			<span>{label}</span>
			<ExternalLink aria-hidden="true" className="size-3" />
		</a>
	);
}

/** Starts turn-by-turn directions from wherever the link is opened. */
export function DirectionsLink({
	point,
	className = "text-xs",
}: { point: Point; className?: string }) {
	return (
		<a
			href={`https://www.google.com/maps/dir/?api=1&destination=${point.latitude},${point.longitude}`}
			target="_blank"
			rel="noreferrer"
			className={`${linkClass} ${className}`}
		>
			<Navigation aria-hidden="true" className="size-3.5 text-rose-600" />
			<span>Chỉ đường</span>
		</a>
	);
}
