import {
	NATURAL_PREPARATION_QUESTIONS,
	TRIP_PLANNING_CHECKLIST,
} from "../../../test/support/trip-planning-retrieval-fixture";
import { crossLingualCorroboration } from "./rag-cross-lingual";

describe("Cross-language planning and safety corroboration", () => {
	it.each(NATURAL_PREPARATION_QUESTIONS)(
		"matches natural preparation intent against the source body: %s",
		(question) => {
			expect(crossLingualCorroboration(question, "vi")(TRIP_PLANNING_CHECKLIST, "en")).toBe(true);
		}
	);
	it.each([
		"Consider the following:",
		"Camping tent:",
		"START HERE",
		"Prepare for trekking",
		"Prepare the quarterly revenue report before the audit.",
		"Prepare the patient for the examination before treatment.",
	])("does not turn a form label or unrelated preparation into outdoor guidance: %s", (body) => {
		expect(crossLingualCorroboration(NATURAL_PREPARATION_QUESTIONS[0], "vi")(body, "en")).toBe(
			false
		);
	});
	it("preserves complete corroboration of specific safety topics despite general preparation wording", () => {
		const corroborates = crossLingualCorroboration(
			"Đi trekking cần chuẩn bị bản đồ và la bàn thế nào?",
			"vi"
		);
		expect(corroborates("Read the map and compass before leaving.", "en")).toBe(true);
		expect(corroborates("Carry a map on every hike.", "en")).toBe(false);
	});
	it("does not answer a specific lightning question with a generic trip checklist", () => {
		const corroborates = crossLingualCorroboration(
			"Cần chuẩn bị gì để tránh sét khi trekking?",
			"vi"
		);
		expect(corroborates(TRIP_PLANNING_CHECKLIST, "en")).toBe(false);
		expect(corroborates("Seek shelter during lightning.", "en")).toBe(true);
	});
	it("matches lost-route guidance for a question that describes being unable to find the way out", () => {
		const corroborates = crossLingualCorroboration(
			"Tôi tìm thấy một con suối nhưng chưa biết đường ra. Tôi có nên đi theo không?",
			"vi"
		);
		expect(
			corroborates("Use your knowledge to retrace your steps if it is safe to do so.", "en")
		).toBe(true);
		expect(corroborates("Are there currents or underwater hazards?", "en")).toBe(false);
	});
	it("requires weather evidence for a rainy-weather follow-up to trip planning", () => {
		const corroborates = crossLingualCorroboration(
			"Tôi cần chuẩn bị gì trước khi đi bộ đường dài?\nCòn nếu trời mưa thì sao?",
			"vi"
		);
		expect(corroborates("Check the weather forecast before heading out.", "en")).toBe(true);
		expect(corroborates("Wear hiking boots and pack a map and compass.", "en")).toBe(false);
	});
	it.each([
		"Trước khi đi mình nên báo cho người nhà những thông tin nào?",
		"Làm sao biết cung đường đó có quá sức với mình?",
	])("corroborates a natural planning topic in the literal checklist: %s", (question) => {
		expect(crossLingualCorroboration(question, "vi")(TRIP_PLANNING_CHECKLIST, "en")).toBe(true);
	});
	it("does not confuse a self-check or an experience recap with contact and fitness guidance", () => {
		expect(
			crossLingualCorroboration("Trước khi đi cần báo cho người nhà những gì?", "vi")(
				"Check in with yourself: Should you continue?",
				"en"
			)
		).toBe(false);
		const fitness = crossLingualCorroboration("Cung đường này có quá sức với mình không?", "vi");
		expect(fitness("Skill:", "en")).toBe(false);
		expect(fitness("Think about lessons learned and share your experience.", "en")).toBe(false);
		expect(crossLingualCorroboration("Thời tiết ra sao?", "vi")("Weather:", "en")).toBe(false);
	});
	it("handles decomposed Vietnamese without changing the source language", () => {
		expect(
			crossLingualCorroboration(NATURAL_PREPARATION_QUESTIONS[0].normalize("NFD"), "vi")(
				TRIP_PLANNING_CHECKLIST,
				"en"
			)
		).toBe(true);
	});
	it.each([
		[
			"vi",
			"Gặp người bị thương trên đường trek thì việc đầu tiên mình nên làm là gì",
			"en",
			"Before helping a casualty, assess the situation and make the area safe.",
			"Before the hike, check the weather, the route and your equipment.",
		],
		[
			"vi",
			"Neu phat hien mot nguoi bi chan thuong thi minh lam gi truoc?",
			"en",
			"Before helping a casualty, make the area safe.",
			"The visitor center stocks first aid supplies.",
		],
		[
			"vi",
			"Nếu gặp người gặp nạn trên đường thì sao?",
			"en",
			"Before helping a casualty, assess the situation and make the area safe.",
			"On your way to the campsite, tell someone about your plans.",
		],
		[
			"vi",
			"Có người gặp nạn\ntôi cần làm gì",
			"en",
			"Before helping a casualty, assess the situation and make the area safe.",
			"On your way to the campsite, tell someone about your plans.",
		],
		[
			"vi",
			"Trước khi sơ cứu, cần kiểm tra những gì ở hiện trường?",
			"en",
			"Assess the situation before approaching the casualty.",
			"First aid instruction is available at the visitor center.",
		],
		[
			"vi",
			"Làm gì trước khi tiếp cận nạn nhân để sơ cứu?",
			"en",
			"Before helping a casualty, assess the situation and make the area safe.",
			"Assess the situation before updating the campsite booking.",
		],
		[
			"en",
			"How should a first aider assess scene safety?",
			"vi",
			"Khi sơ cứu, hãy đánh giá tình huống và bảo đảm an toàn hiện trường.",
			"Đánh giá tình huống rồi cập nhật kế hoạch vận hành.",
		],
		[
			"vi",
			"Cẩm nang sơ cứu có thay thế việc đào tạo sơ cứu không?",
			"en",
			"Written first aid guidance is not a substitute for effective training.",
			"Our first aid training timetable includes three practical classes.",
		],
		[
			"en",
			"Can a first aid leaflet replace first aid training?",
			"vi",
			"Tài liệu sơ cứu không thay thế việc đào tạo thực hành.",
			"Khóa đào tạo sơ cứu sẽ mở vào tuần sau.",
		],
	])(
		"requires topic and first-aid context in the passage for %s: %s",
		(questionLocale, question, passageLocale, relevant, unrelated) => {
			const corroborates = crossLingualCorroboration(question, questionLocale);
			expect(corroborates(relevant, passageLocale)).toBe(true);
			expect(corroborates(unrelated, passageLocale)).toBe(false);
		}
	);
	it("keeps unknown intents and unsupported language pairs ineligible", () => {
		expect(
			crossLingualCorroboration("Mua cổ phiếu nào?", "vi")(TRIP_PLANNING_CHECKLIST, "en")
		).toBe(false);
		expect(
			crossLingualCorroboration(NATURAL_PREPARATION_QUESTIONS[0], "vi")(
				TRIP_PLANNING_CHECKLIST,
				"fr"
			)
		).toBe(false);
		expect(
			crossLingualCorroboration("Préparer un voyage", "fr")(TRIP_PLANNING_CHECKLIST, "en")
		).toBe(false);
	});
});
