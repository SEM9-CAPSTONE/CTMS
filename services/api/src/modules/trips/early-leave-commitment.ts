/**
 * BR-501: what a Camper commits to before leaving the group. The wording is copied into each request,
 * so change the version whenever the wording changes.
 */
export const EARLY_LEAVE_COMMITMENT = {
	version: "2026-12",
	items: [
		{
			code: "voluntary",
			text: "Tôi tự nguyện rời đoàn, không do chủ chuyến hay Porter yêu cầu.",
		},
		{ code: "able_to_return", text: "Tôi đủ sức khỏe và đã biết đường về." },
		{
			code: "own_responsibility",
			text: "Tôi tự chịu trách nhiệm về quyết định và an toàn của mình sau khi rời đoàn.",
		},
		{ code: "no_automatic_refund", text: "Tôi hiểu việc rời đoàn không tự động được hoàn tiền." },
	],
};
