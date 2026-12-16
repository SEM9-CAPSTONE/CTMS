import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { RouteSafetyResult } from "../types";
import { EligibilityPanel } from "./EligibilityPanel";
it("shows affected edges and no permit row unless applicable", () => {
	const data = {
		eligibility: {
			findings: [
				{
					status: "UNVERIFIED",
					dimension: "authenticity",
					first: 2,
					last: 4,
					code: "NO_TRACE",
					message: "Cần khảo sát",
				},
			],
		},
	} as RouteSafetyResult;
	const { rerender } = render(<EligibilityPanel data={data} />);
	expect(screen.getByText(/Đoạn 2–4/)).toBeTruthy();
	expect(screen.queryByText("Giấy phép")).toBeNull();
	rerender(<EligibilityPanel />);
	expect(screen.queryByText("Cần khảo sát")).toBeNull();
});
