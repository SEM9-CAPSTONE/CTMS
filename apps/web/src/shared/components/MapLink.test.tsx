import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DirectionsLink, MapLink } from "./MapLink";

const point = { latitude: 16.1044, longitude: 108.2863 };

describe("MapLink", () => {
	it("opens the exact position in a new tab", () => {
		render(<MapLink point={point} />);
		const link = screen.getByRole("link", { name: "Xem bản đồ" });
		expect(link).toHaveAttribute("href", "https://www.google.com/maps?q=16.1044,108.2863");
		expect(link).toHaveAttribute("target", "_blank");
	});

	it("starts directions to the position", () => {
		render(<DirectionsLink point={point} />);
		expect(screen.getByRole("link", { name: "Chỉ đường" })).toHaveAttribute(
			"href",
			"https://www.google.com/maps/dir/?api=1&destination=16.1044,108.2863"
		);
	});
});
