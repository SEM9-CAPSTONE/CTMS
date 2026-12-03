/** Literal page-one excerpt from the NPS Trip Planning Guide (December 2022).
 * Retrieval-only evidence: it never grants eligibility to a runtime document.
 */
export const TRIP_PLANNING_CHECKLIST = [
	"- Learn about the park at NPS.gov",
	"- Find out what activities you can do at the park",
	"- Know your limits - Assess your skills, fitness, and experience",
	"- Pick the right activity for YOU",
	"- Look for regulations, permits, and reservations needed for your activity",
	"- Create a backup plan",
	"- Pack the 10 essentials",
	"- Share your Trip Plan with Trusted Contact",
	"- Create an Emergency Plan",
].join("\n");

// Complete synthetic passages for provenance/selection tests; not clinical guidance.
export const MAP_READING_PASSAGES = [
	"Đọc phần chú giải để nhận biết các ký hiệu trên bản đồ.",
	"Đối chiếu các mốc địa hình để kiểm tra vị trí trên bản đồ.",
] as const;

export const MAP_READING_QUESTION =
	"Cần đọc phần chú giải trên bản đồ như thế nào trước khi chọn đường đi?";

export const NATURAL_PREPARATION_QUESTIONS = [
	"tôi sắp đi trekking, tôi cần chuẩn bị cái gì",
	"Cuối tuần này mình đi trekking lần đầu, cần chuẩn bị những gì?",
	"Trekking lần đầu thì cần mang theo những gì?",
	"Đi rừng lần đầu cần chuẩn bị những gì?",
];
